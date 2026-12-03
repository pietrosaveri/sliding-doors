import type { Hono, Context } from "hono";
import { z } from "zod/v4";
import { MarketIntelligence, rankTwinInvestors } from "../../agents/market.js";
import { KILLER_CATEGORIES, type WhyNowVerdict } from "../../agents/scout.js";
import { MonitorLimitError, type WatchedKiller } from "../../agents/monitors.js";
import { cachedFunds, type FundMonitor } from "../../agents/funds.js";
import type { AppDeps } from "../app.js";
import { actorFor, canSeeStartup } from "../auth.js";
import { HttpError, requireResearch, requireSelect, requireStartup } from "../helpers.js";

type Deps = Pick<AppDeps, "store" | "select" | "killerWatch">;
const FundName = z.string().trim().min(1).max(200);
const Indicators = z.object({ indicators: z.array(z.object({
  twin: z.string().trim().min(1).max(200), category: z.enum(KILLER_CATEGORIES), indicator: z.string().trim().min(3).max(1000),
})).min(1).max(12) }).strict();

/** Matteo's market routes: cached reads; paid work only on explicit POST. */
export function register(app: Hono, deps: Deps): MarketIntelligence {
  const { store } = deps;
  const market = new MarketIntelligence(store, deps.select ?? null);
  const watch = () => { if (!deps.killerWatch) throw new HttpError(503, "Keenable Monitors need KEENABLE_API_KEY"); return deps.killerWatch; };

  app.get("/api/startups/:id/watch", (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    assertVisible(c, startup.id, deps);
    if (deps.killerWatch) return c.json(deps.killerWatch.snapshot(startup.id));
    return c.json({ monitors: (store.getResearch<WatchedKiller[]>(startup.id, "monitors") ?? []).map(({ secret: _secret, ...m }) => m), signals: store.getResearch(startup.id, "killer_signals") ?? [], error: store.getResearch(startup.id, "killer_watch_error") });
  });

  app.post("/api/startups/:id/watch", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const body = await optionalJson(c);
    const empty = body === undefined || (body !== null && typeof body === "object" && !Array.isArray(body) && Object.keys(body).length === 0);
    const indicators = empty ? requireResearch<WhyNowVerdict[]>(store, startup.id, "why_now") : Indicators.parse(body).indicators;
    const existing = store.getResearch<WatchedKiller[]>(startup.id, "monitors") ?? [];
    if (new Set([...existing.map((m) => `${m.twin}:${m.category}`), ...indicators.map((m) => `${m.twin}:${m.category}`)]).size > 12) throw new HttpError(400, "At most 12 killer monitors per startup");
    try { return c.json((await watch().watch(startup.id, indicators)).map(({ secret: _secret, ...m }) => m)); }
    catch (error) { if (error instanceof MonitorLimitError) throw new HttpError(400, error.message); throw error; }
  });
  app.delete("/api/startups/:id/watch", async (c) => c.json({ deleted: await watch().unwatch(requireStartup(store, c.req.param("id")).id) }));
  app.post("/api/startups/:id/watch/trigger", async (c) => c.json({ triggered: await watch().triggerAll(requireStartup(store, c.req.param("id")).id) }));

  app.get("/api/investors/:id/real-deals", (c) => {
    requireInvestorRecord(c.req.param("id"), deps);
    return c.json(market.cached(c.req.param("id"), FundName.optional().parse(c.req.query("fund"))));
  });
  app.post("/api/investors/:id/real-deals/refresh", async (c) => {
    requireInvestorRecord(c.req.param("id"), deps);
    requireSelect(deps.select);
    const input = await optionalJson(c);
    const body = z.object({ fund: FundName.optional() }).strict().parse(input === undefined ? {} : input);
    market.refresh(c.req.param("id"), body.fund);
    return c.json({ ok: true }, 202);
  });

  app.get("/api/startups/:id/twin-investors", (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    assertVisible(c, startup.id, deps);
    return c.json(rankTwinInvestors(store, startup.id));
  });

  app.post("/api/startups/:id/funds/watch", async (c) => c.json({ monitors: await watch().funds.watch(requireStartup(store, c.req.param("id")).id) }));
  app.get("/api/startups/:id/funds/watch", (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    assertVisible(c, startup.id, deps);
    return c.json({ monitors: (store.getResearch<FundMonitor[]>(startup.id, "fund_monitors") ?? []).map(({ secret: _secret, ...m }) => m), error: store.getResearch(startup.id, "fund_watch_error") });
  });
  app.delete("/api/startups/:id/funds/watch", async (c) => c.json({ deleted: await watch().funds.unwatch(requireStartup(store, c.req.param("id")).id) }));
  app.post("/api/startups/:id/funds/watch/trigger", async (c) => c.json({ triggered: await watch().funds.trigger(requireStartup(store, c.req.param("id")).id) }));
  app.get("/api/funds/new", (c) => {
    const actor = actorFor(c);
    const funds = cachedFunds(store);
    return c.json(funds.map((fund) => ({ ...fund, matchedStartupIds: fund.matchedStartupIds.filter((id) => canSeeStartup(store, actor, id)) })));
  });
  app.post("/api/webhooks/keenable-funds/:startupId", async (c) => {
    const startup = requireStartup(store, c.req.param("startupId"));
    const ok = await watch().funds.handleDelivery(startup.id, await c.req.text(), c.req.raw.headers);
    return ok ? c.json({ ok: true }) : c.json({ error: "Bad signature" }, 401);
  });
  return market;
}

function assertVisible(c: Context, id: string, deps: Deps): void {
  if (!canSeeStartup(deps.store, actorFor(c), id)) throw new HttpError(403, "This startup's research is private until a match");
}
function requireInvestorRecord(id: string, deps: Deps): void {
  if (!deps.store.getInvestor(id)) throw new HttpError(404, "Unknown investor");
}
async function optionalJson(c: Context): Promise<unknown> {
  const raw = await c.req.text();
  if (!raw.trim()) return undefined;
  try { return JSON.parse(raw); } catch { throw new HttpError(400, "Invalid JSON body"); }
}
