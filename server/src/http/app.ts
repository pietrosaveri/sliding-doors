import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import * as z from "zod/v4";
import { createSandbox, creemClient, type CreemMode, type Sandbox } from "../clients/creem.js";
import type { CreemGateway } from "../clients/creem-gateway.js";
import { KeenableError, type KeenableClient } from "../clients/keenable.js";
import { proposeTerms, repaymentState, type RiskLevel } from "../domain/deal.js";
import type { Thesis } from "../domain/thesis.js";
import { FARES, ticketValue } from "../domain/ticket.js";
import { Dealmaker } from "../agents/dealmaker.js";
import { Launcher, type LaunchPlan } from "../agents/launcher.js";
import type { Llm } from "../agents/llm.js";
import { codename, Matchmaker } from "../agents/matchmaker.js";
import { Scout, type Killer, type Twin, type WhyNowVerdict } from "../agents/scout.js";
import { Watcher } from "../agents/watcher.js";
import type { KillerWatch } from "../agents/monitors.js";
import { CREDITS_PER_PACK, InsufficientCreditsError, UnauthorizedError, type AgentDesk } from "../agents/agent-desk.js";
import { verifyCreemSignature } from "../clients/creem.js";
import { fundDealsQuery, twinInvestorsQuery, type KeenableSelect } from "../clients/keenable-select.js";
import type { AppEvent, Startup, Store } from "../store.js";

export interface AppDeps {
  store: Store;
  creem: CreemGateway;
  keenable: KeenableClient;
  /** Null when no Claude credentials are configured; research endpoints then answer 503. */
  llm: Llm | null;
  creemMode: CreemMode;
  /** When set, CREEM delivers webhooks to `${publicUrl}/api/webhooks/creem/:startupId`; otherwise we poll. */
  publicUrl?: string;
  /** Keenable SELECT (needs a key). */
  select?: KeenableSelect | null;
  /** Keenable Monitors for killer watch (needs a key; pushes to a webhook with a public URL, else polled). */
  killerWatch?: KillerWatch | null;
  /** Paid API for investors' agents (CREEM Customer Credits on the platform store). */
  agentDesk?: AgentDesk | null;
  platformWebhookSecret?: string | null;
  newSandbox?: () => Promise<Sandbox>;
}

export function createApp(deps: AppDeps) {
  const { store, creem, keenable, llm } = deps;
  const matchmaker = new Matchmaker(store);
  const dealmaker = new Dealmaker(store, creem);
  const watcher = new Watcher(store, creem, matchmaker, dealmaker);
  const newSandbox = deps.newSandbox ?? (() => createSandbox());

  const app = new Hono();
  app.use("/api/*", cors());

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    if (err instanceof z.ZodError) return c.json({ error: "Invalid request", issues: err.issues }, 400);
    if (err instanceof UnauthorizedError) return c.json({ error: err.message }, 401);
    if (err instanceof InsufficientCreditsError) return c.json({ error: err.message }, 402);
    if (err instanceof KeenableError && err.isUnavailable) return c.json({ error: err.message, needs: "keenable" }, 503);
    console.error(err);
    return c.json({ error: err.message }, 500);
  });

  app.get("/api/health", (c) =>
    c.json({
      creemMode: deps.creemMode,
      webhookDelivery: deps.publicUrl ? "http" : "poll",
      keenable: keenable.hasKey ? "api_key" : "keyless",
      claude: llm ? "configured" : "missing",
    }),
  );

  // ---------- startups ----------

  app.post("/api/startups", async (c) => {
    const body = StartupInput.parse(await c.req.json());
    const store_ = body.creemApiKey && body.creemStoreId ? { apiKey: body.creemApiKey, storeId: body.creemStoreId } : await newSandbox();
    const startup = store.addStartup({ name: body.name, oneLiner: body.oneLiner, sector: body.sector, country: body.country, creemStoreId: store_.storeId, creemApiKey: store_.apiKey });
    const hook = await creem.createWebhook(startup.creemApiKey, deps.publicUrl ? { url: `${deps.publicUrl}/api/webhooks/creem/${startup.id}` } : { cli: true });
    store.setWebhook(startup.id, hook.id, hook.secret);
    store.emit("startup_joined", { name: startup.name, sector: startup.sector }, { startupId: startup.id });
    return c.json(publicStartup(store.getStartup(startup.id)!), 201);
  });

  app.get("/api/startups", (c) => c.json(store.listStartups().map(publicStartup)));

  app.get("/api/startups/:id", (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    return c.json({
      ...publicStartup(startup),
      traction: store.getTraction(startup.id),
      research: {
        twins: store.getResearch<Twin[]>(startup.id, "twins"),
        killers: store.getResearch<Killer[]>(startup.id, "killers"),
        whyNow: store.getResearch<WhyNowVerdict[]>(startup.id, "why_now"),
        history: store.getResearch(startup.id, "history"),
        launchPlan: store.getResearch<LaunchPlan>(startup.id, "launch_plan"),
        launched: store.getResearch(startup.id, "launched"),
        twinInvestors: store.getResearch(startup.id, "twin_investors"),
      },
      deals: store.listDeals(startup.id).map((d) => dealmaker.summary(d)),
      matches: store.listMatchesForStartup(startup.id).map((m) => ({ ...m, investorName: store.getInvestor(m.investorId)?.name })),
      tickets: store.listTicketsForStartup(startup.id).map((t) => ({ ...t, value: ticketValue(t.stamps) })),
    });
  });

  app.post("/api/startups/:id/refresh", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    return c.json(await watcher.refreshTraction(startup));
  });

  /** Creates a checkout link for one of the startup's products (used for the live test sale). */
  app.post("/api/startups/:id/checkout", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const { productId } = z.object({ productId: z.string() }).parse(await c.req.json());
    const checkout = await creemClient(startup.creemApiKey, deps.creemMode).checkouts.create({ productId });
    return c.json({ checkoutUrl: checkout.checkoutUrl });
  });

  // ---------- research (Scout) ----------

  app.post("/api/startups/:id/research/twins", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const twins = await scout(llm, keenable).findTwins(brief(startup));
    store.saveResearch(startup.id, "twins", twins);
    store.emit("twins_found", { count: twins.length, names: twins.map((t) => t.name) }, { startupId: startup.id });
    return c.json(twins);
  });

  app.post("/api/startups/:id/research/killers", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const twins = requireResearch<Twin[]>(store, startup.id, "twins");
    const s = scout(llm, keenable);
    const fallen = twins.filter((t) => t.status === "dead" || t.status === "pivoted");
    const killers = (await Promise.all(fallen.map((t) => s.findKillers(t, brief(startup))))).flat();
    store.saveResearch(startup.id, "killers", killers);
    store.emit("killers_found", { count: killers.length }, { startupId: startup.id });
    return c.json(killers);
  });

  app.post("/api/startups/:id/research/why-now", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const killers = requireResearch<Killer[]>(store, startup.id, "killers");
    const twins = store.getResearch<Twin[]>(startup.id, "twins") ?? [];
    const s = scout(llm, keenable);
    const verdicts = await Promise.all(
      killers.map((k) => {
        const endYear = twins.find((t) => t.name === k.twin)?.endYear;
        return s.whyNow(k, brief(startup), `${endYear ?? new Date().getFullYear() - 3}-06-01`);
      }),
    );
    store.saveResearch(startup.id, "why_now", verdicts);
    store.emit("why_now_ready", { verdicts: verdicts.map((v) => ({ twin: v.twin, category: v.category, verdict: v.verdict })) }, { startupId: startup.id });
    return c.json(verdicts);
  });

  app.post("/api/startups/:id/research/history", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const twins = requireResearch<Twin[]>(store, startup.id, "twins");
    const s = scout(llm, keenable);
    const history: Record<string, unknown> = {};
    for (const twin of twins.filter((t) => t.url)) history[twin.name] = await s.twinHistory(twin);
    store.saveResearch(startup.id, "history", history);
    return c.json(history);
  });

  /** Who funded the twins (Keenable SELECT): the investors who already know this market. */
  app.post("/api/startups/:id/research/twin-investors", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const twins = requireResearch<Twin[]>(store, startup.id, "twins");
    const result = await requireSelect(deps.select).query(twinInvestorsQuery(twins.map((t) => ({ name: t.name, about: t.similarity }))));
    // SELECT names companies as the press does ("Pear Therapeutics, Inc.", "Epilepsy Action"): match either way round,
    // and drop rows that belong to no twin.
    const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const twinOf = (company: string) => twins.find((t) => key(company) && (key(company).includes(key(t.name)) || key(t.name).includes(key(company))));
    const rows = result.rows.flatMap((r) => {
      const twin = twinOf(r.company ?? "");
      return twin ? [{ ...r, twin: twin.name, twinStatus: twin.status }] : [];
    });
    store.saveResearch(startup.id, "twin_investors", rows);
    return c.json(rows);
  });

  // ---------- killer watch (Keenable Monitors) ----------

  app.post("/api/startups/:id/watch", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const verdicts = requireResearch<WhyNowVerdict[]>(store, startup.id, "why_now");
    const watched = await requireWatch(deps.killerWatch).watch(startup.id, verdicts);
    return c.json(watched.map(({ secret: _secret, ...w }) => w));
  });

  /** Stops watching: deletes the startup's monitors on Keenable. */
  app.delete("/api/startups/:id/watch", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    return c.json({ deleted: await requireWatch(deps.killerWatch).unwatch(startup.id) });
  });

  app.post("/api/startups/:id/watch/trigger", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    return c.json({ triggered: await requireWatch(deps.killerWatch).triggerAll(startup.id) });
  });

  app.post("/api/webhooks/keenable/:startupId", async (c) => {
    const startup = requireStartup(store, c.req.param("startupId"));
    const ok = await requireWatch(deps.killerWatch).handleDelivery(startup.id, await c.req.text(), c.req.raw.headers);
    return ok ? c.json({ ok: true }) : c.json({ error: "Bad signature" }, 401);
  });

  // ---------- launch (Launcher) ----------

  /** Proposes tiers with Claude, or saves the founder's own edited plan when one is sent. */
  app.post("/api/startups/:id/launch/plan", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const edited = LaunchPlanInput.optional().parse(await c.req.json().catch(() => undefined));
    const twins = store.getResearch<Twin[]>(startup.id, "twins") ?? [];
    const plan: LaunchPlan = edited ?? (await new Launcher(keenable, requireLlm(llm)).plan(brief(startup), twins));
    store.saveResearch(startup.id, "launch_plan", plan);
    return c.json(plan);
  });

  app.post("/api/startups/:id/launch", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const plan = requireResearch<LaunchPlan>(store, startup.id, "launch_plan");
    // Launching only calls CREEM; it needs no model.
    const launched = await new Launcher(keenable, llm ?? noLlm).launch(creemClient(startup.creemApiKey, deps.creemMode), plan);
    store.saveResearch(startup.id, "launched", launched);
    store.emit("store_launched", { tiers: launched.map((t) => ({ name: t.name, price: t.price })) }, { startupId: startup.id });
    return c.json(launched);
  });

  // ---------- investors & matchmaking ----------

  app.post("/api/investors", async (c) => {
    const body = InvestorInput.parse(await c.req.json());
    const storeId = body.creemStoreId ?? (await newSandbox()).storeId;
    const investor = store.addInvestor({ name: body.name, creemStoreId: storeId, thesis: body.thesis });
    for (const startup of store.listStartups()) {
      const traction = store.getTraction(startup.id);
      if (traction) matchmaker.evaluate(startup, traction);
    }
    return c.json(investor, 201);
  });

  app.get("/api/investors", (c) => c.json(store.listInvestors()));

  /** The investor's deal flow: anonymous profiles of matching startups. */
  app.get("/api/investors/:id/feed", (c) => {
    const investorId = c.req.param("id");
    if (!store.getInvestor(investorId)) throw new HttpError(404, "Unknown investor");
    return c.json(
      store
        .listMatchesForInvestor(investorId)
        .filter((m) => m.matches || m.status !== "none")
        .map((m) => {
          const ticket = store.getTicket(investorId, m.startupId);
          return { status: m.status, check: m.check, profile: matchmaker.profileFor(investorId, m.startupId), ticket: ticket && { ...ticket, value: ticketValue(ticket.stamps) } };
        }),
    );
  });

  /** What the fund actually invested in recently (Keenable SELECT), to compare with its stated thesis. */
  app.get("/api/investors/:id/real-deals", async (c) => {
    const investor = store.getInvestor(c.req.param("id"));
    if (!investor) throw new HttpError(404, "Unknown investor");
    const fund = c.req.query("fund") ?? investor.name;
    return c.json((await requireSelect(deps.select).query(fundDealsQuery(fund))).rows);
  });

  /**
   * Boarding a startup's train: a new intro request issues the investor's ticket
   * for it, paid with FARES.intro credits when the wallet is running (402 without enough).
   */
  app.post("/api/investors/:id/intro", async (c) => {
    const investorId = c.req.param("id");
    const { startupId } = z.object({ startupId: z.string() }).parse(await c.req.json());
    const desk = deps.agentDesk;
    if (!desk || !matchmaker.introIsNew(investorId, startupId)) return c.json(matchmaker.requestIntro(investorId, startupId));
    const ref = await desk.spend(investorId, FARES.intro, `intro:${startupId}`);
    return c.json(matchmaker.requestIntro(investorId, startupId, { credits: FARES.intro, ref }));
  });

  /** The founder's answer. A declined intro gives the investor their credits back. */
  app.post("/api/startups/:id/intro/respond", async (c) => {
    const startupId = c.req.param("id");
    const { investorId, accept } = z.object({ investorId: z.string(), accept: z.boolean() }).parse(await c.req.json());
    const refund = accept ? null : matchmaker.fareToRefund(investorId, startupId);
    if (refund?.ref && deps.agentDesk) await deps.agentDesk.giveBack(investorId, refund.credits, refund.ref, `intro_declined:${startupId}`);
    return c.json(matchmaker.respond(investorId, startupId, accept));
  });

  /** The investor's tickets: one per startup train, with what each is worth so far. */
  app.get("/api/investors/:id/tickets", (c) => {
    const investorId = c.req.param("id");
    if (!store.getInvestor(investorId)) throw new HttpError(404, "Unknown investor");
    return c.json(store.listTicketsForInvestor(investorId).map((t) => ({ ...t, codename: codename(t.startupId), value: ticketValue(t.stamps) })));
  });

  // ---------- deals (Dealmaker) ----------

  app.post("/api/startups/:id/offer", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const traction = store.getTraction(startup.id);
    if (!traction) throw new HttpError(409, "Refresh traction first");
    const { risk } = z.object({ risk: z.enum(["low", "medium", "high"]).optional() }).parse(await c.req.json().catch(() => ({})));
    const level: RiskLevel = risk ?? riskFromWhyNow(store.getResearch<WhyNowVerdict[]>(startup.id, "why_now"));
    const terms = proposeTerms(traction.mrr, level);
    return c.json({ risk: level, terms, repayment: repaymentState(terms, 0) });
  });

  app.post("/api/startups/:id/deals", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const body = DealInput.parse(await c.req.json());
    const participants = body.participants.map((p) => {
      const investor = store.getInvestor(p.investorId);
      if (!investor) throw new HttpError(404, `Unknown investor ${p.investorId}`);
      const match = store.getMatch(investor.id, startup.id);
      if (body.requireMatch && match?.status !== "matched") throw new HttpError(409, `${investor.name} hasn't matched with this startup`);
      return { investor: { id: investor.id, name: investor.name, storeId: investor.creemStoreId }, weight: p.weight };
    });
    const deal = await dealmaker.open(startup, body.terms, participants, body.platform);
    return c.json(dealmaker.summary(deal), 201);
  });

  /** For rehearsals: removes the startup's splits on CREEM and its deals, and puts matches back to "alerted". */
  app.post("/api/startups/:id/reset-deals", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    return c.json(await dealmaker.reset(startup));
  });

  app.post("/api/startups/:id/deals/verify", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    return c.json({ missing: (await dealmaker.verifySplits(startup)).map((d) => d.id) });
  });

  // ---------- wallet: investors buy CREEM credits for ticket fares and agent queries ----------

  app.post("/api/investors/:id/credits/checkout", async (c) => c.json({ checkoutUrl: await requireDesk(deps.agentDesk).checkoutFor(c.req.param("id")) }));

  /** The investor's credit wallet and what each action costs. */
  app.get("/api/investors/:id/wallet", async (c) => {
    if (!store.getInvestor(c.req.param("id"))) throw new HttpError(404, "Unknown investor");
    return c.json({ credits: await requireDesk(deps.agentDesk).credits(c.req.param("id")), fares: FARES, perPack: CREDITS_PER_PACK });
  });

  app.post("/api/investors/:id/agent-key", (c) => c.json({ token: requireDesk(deps.agentDesk).mintToken(c.req.param("id")) }, 201));

  app.get("/api/agent/balance", async (c) => c.json({ credits: await requireDesk(deps.agentDesk).balance(bearer(c)) }));

  /** For deal-sourcing agents: verified startups matching a thesis, one credit per call. */
  app.post("/api/agent/startups", async (c) => {
    const thesis = ThesisInput.parse(await c.req.json().catch(() => ({})));
    return c.json(await requireDesk(deps.agentDesk).findVerifiedStartups(bearer(c), thesis));
  });

  app.post("/api/webhooks/creem-platform", async (c) => {
    const desk = requireDesk(deps.agentDesk);
    const raw = await c.req.text();
    if (deps.platformWebhookSecret && !verifyCreemSignature(raw, c.req.header("creem-signature"), deps.platformWebhookSecret)) return c.json({ error: "Bad signature" }, 401);
    const id = (JSON.parse(raw) as { id?: string }).id ?? "";
    if (store.markProcessed(id)) await desk.handle(raw, id);
    return c.json({ ok: true });
  });

  // ---------- CREEM webhooks & live events ----------

  app.post("/api/webhooks/creem/:startupId", async (c) => {
    const startup = requireStartup(store, c.req.param("startupId"));
    const raw = await c.req.text();
    const ok = await watcher.handleDelivery(startup, raw, c.req.header("creem-signature"));
    return ok ? c.json({ ok: true }) : c.json({ error: "Bad signature" }, 401);
  });

  app.get("/api/events", (c) => c.json(store.listEvents(Number(c.req.query("after") ?? 0))));

  app.get("/api/events/stream", (c) =>
    streamSSE(c, async (stream) => {
      const send = (e: AppEvent) => stream.writeSSE({ id: String(e.id), event: e.type, data: JSON.stringify(e) });
      // Replays history after ?after= (first connect) or Last-Event-ID (reconnect).
      const after = Number(c.req.header("last-event-id") ?? c.req.query("after") ?? 0);
      for (const e of store.listEvents(after)) await send(e);
      const listener = (e: AppEvent) => void send(e);
      store.feed.on("event", listener);
      stream.onAbort(() => {
        store.feed.off("event", listener);
      });
      while (!stream.aborted) await stream.sleep(15000);
    }),
  );

  return { app, watcher, matchmaker, dealmaker };
}

// ---------- inputs ----------

const StartupInput = z.object({
  name: z.string().min(1),
  oneLiner: z.string().min(1),
  sector: z.string().min(1),
  country: z.string().min(2),
  creemApiKey: z.string().optional(),
  creemStoreId: z.string().optional(),
});

const ThesisInput: z.ZodType<Thesis> = z.object({
  sectors: z.array(z.string()).optional(),
  countries: z.array(z.string()).optional(),
  minMrr: z.number().int().nonnegative().optional(),
  minGrowthPct: z.number().optional(),
  maxChurnPct: z.number().optional(),
  minActiveSubscriptions: z.number().int().nonnegative().optional(),
});

const LaunchPlanInput = z.object({
  positioning: z.string(),
  tiers: z
    .array(
      z.object({
        name: z.string().min(1),
        price: z.number().int().nonnegative(),
        billing: z.enum(["monthly", "yearly", "one_time"]),
        description: z.string(),
        rationale: z.string().default(""),
        evidence: z.array(z.object({ url: z.string(), quote: z.string() })).default([]),
      }),
    )
    .min(1)
    .max(3),
});

const InvestorInput = z.object({ name: z.string().min(1), thesis: ThesisInput, creemStoreId: z.string().optional() });

const DealInput = z.object({
  terms: z.object({ amount: z.number().int().positive(), sharePct: z.number().positive().max(50), capMultiple: z.number().min(1).max(3) }),
  participants: z.array(z.object({ investorId: z.string(), weight: z.number().positive().max(1) })).min(1).max(9),
  platform: z.object({ storeId: z.string(), sharePct: z.number().min(1).max(5) }).optional(),
  requireMatch: z.boolean().default(true),
});

// ---------- helpers ----------

class HttpError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 503,
    message: string,
  ) {
    super(message);
  }
}

const noLlm: Llm = {
  json: () => Promise.reject(new HttpError(503, "Claude is not configured")),
};

function requireLlm(llm: Llm | null): Llm {
  if (!llm) throw new HttpError(503, "Claude is not configured (set ANTHROPIC_API_KEY)");
  return llm;
}

function requireDesk(desk: AgentDesk | null | undefined): AgentDesk {
  if (!desk) throw new HttpError(503, "The agent desk isn't set up");
  return desk;
}

function bearer(c: Context): string {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw new UnauthorizedError("Send Authorization: Bearer <token>");
  return token;
}

function requireSelect(select: KeenableSelect | null | undefined): KeenableSelect {
  if (!select) throw new HttpError(503, "Keenable SELECT needs KEENABLE_API_KEY");
  return select;
}

function requireWatch(watch: KillerWatch | null | undefined): KillerWatch {
  if (!watch) throw new HttpError(503, "Killer watch needs KEENABLE_API_KEY");
  return watch;
}

function scout(llm: Llm | null, keenable: KeenableClient): Scout {
  return new Scout(keenable, requireLlm(llm));
}

function requireStartup(store: Store, id: string): Startup {
  const startup = store.getStartup(id);
  if (!startup) throw new HttpError(404, "Unknown startup");
  return startup;
}

function requireResearch<T>(store: Store, startupId: string, kind: string): T {
  const data = store.getResearch<T>(startupId, kind);
  if (!data) throw new HttpError(409, `Run the ${kind.replace("_", " ")} step first`);
  return data;
}

function brief(s: Startup) {
  return { name: s.name, oneLiner: s.oneLiner, sector: s.sector, country: s.country };
}

/** Never send API keys or webhook secrets to the browser. */
function publicStartup(s: Startup) {
  return { id: s.id, name: s.name, codename: codename(s.id), oneLiner: s.oneLiner, sector: s.sector, country: s.country, creemStoreId: s.creemStoreId };
}

export function riskFromWhyNow(verdicts: WhyNowVerdict[] | null): RiskLevel {
  if (!verdicts || verdicts.length === 0) return "medium";
  const alive = verdicts.filter((v) => v.verdict === "still_alive").length;
  if (alive === 0) return "low";
  return alive / verdicts.length >= 0.5 ? "high" : "medium";
}
