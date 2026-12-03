import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import * as z from "zod/v4";
import { createSandbox, creemClient, type CreemMode, type Sandbox } from "../clients/creem.js";
import type { CreemGateway } from "../clients/creem-gateway.js";
import { KeenableError, type KeenableClient } from "../clients/keenable.js";
import { DealValidationError, proposeTerms, repaymentState, riskFromWhyNow, type RiskLevel } from "../domain/deal.js";
import type { Thesis } from "../domain/thesis.js";
import { FARES, ticketValue } from "../domain/ticket.js";
import { Dealmaker } from "../agents/dealmaker.js";
import type { LaunchPlan } from "../agents/launcher.js";
import type { Llm } from "../agents/llm.js";
import { codename, Matchmaker } from "../agents/matchmaker.js";
import type { Killer, Twin, WhyNowVerdict } from "../agents/scout.js";
import { MissingResearchError } from "../agents/research.js";
import { Watcher } from "../agents/watcher.js";
import type { KillerWatch } from "../agents/monitors.js";
import { CREDITS_PER_PACK, InsufficientCreditsError, UnauthorizedError, type AgentDesk } from "../agents/agent-desk.js";
import { verifyCreemSignature } from "../clients/creem.js";
import { fundDealsQuery, type KeenableSelect } from "../clients/keenable-select.js";
import type { AppEvent, Startup, Store } from "../store.js";
import { JobRunner } from "../jobs.js";
import { HttpError, requireResearch, requireSelect, requireStartup } from "./helpers.js";
import { registerResearchRoutes } from "./routes/research.js";
import { claudeConductorFromEnv, registerVoiceRoutes } from "./routes/voice.js";
import { ActorError, actorFor, actorMiddleware, anonymousStartup, canSeeStartup, eventFor, eventsFor } from "./auth.js";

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
  /** Enable once the UI sends X-Actor. Defaults to REQUIRE_ACTOR=true in the environment. */
  requireActor?: boolean;
}

export function createApp(deps: AppDeps) {
  const { store, creem, keenable, llm } = deps;
  const matchmaker = new Matchmaker(store);
  const dealmaker = new Dealmaker(store, creem);
  const watcher = new Watcher(store, creem, matchmaker, dealmaker);
  const newSandbox = deps.newSandbox ?? (() => createSandbox());
  const jobs = new JobRunner(store);

  const app = new Hono();
  app.use("/api/*", cors());
  app.use("/api/*", actorMiddleware(store, deps.requireActor ?? (process.env.REQUIRE_ACTOR === "true"), jobs));

  app.onError((err, c) => {
    if (err instanceof ActorError) return c.json({ error: err.message }, err.status);
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    if (err instanceof MissingResearchError) return c.json({ error: err.message }, 409);
    if (err instanceof z.ZodError) return c.json({ error: "Invalid request", issues: err.issues }, 400);
    if (err instanceof DealValidationError) return c.json({ error: err.message }, 400);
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

  app.get("/api/startups", (c) => c.json(store.listStartups().map((startup) => {
    const summary = publicStartup(startup);
    return canSeeStartup(store, actorFor(c), startup.id) ? summary : anonymousStartup(summary);
  })));

  app.get("/api/startups/:id", (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const detail = {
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
        curves: store.getResearch(startup.id, "curves"),
      },
      deals: store.listDeals(startup.id).map((d) => dealmaker.summary(d)),
      matches: store.listMatchesForStartup(startup.id).map((m) => ({ ...m, investorName: store.getInvestor(m.investorId)?.name })),
      tickets: store.listTicketsForStartup(startup.id).map((t) => ({ ...t, value: ticketValue(t.stamps) })),
    };
    const actor = actorFor(c);
    if (!actor || (actor.role === "founder" && actor.id === startup.id)) return c.json(detail);
    const visible = canSeeStartup(store, actor, startup.id);
    return c.json({
      ...(visible ? detail : anonymousStartup(detail)),
      // Research, pricing descriptions and checkout URLs can identify the startup.
      research: visible ? detail.research : Object.fromEntries(Object.keys(detail.research).map((key) => [key, null])),
      matches: actor.role === "investor" ? detail.matches.filter((m) => m.investorId === actor.id).map(({ investorName: _name, ...m }) => m) : [],
      tickets: actor.role === "investor" ? detail.tickets.filter((t) => t.investorId === actor.id) : [],
      deals: visible && actor.role === "investor" ? detail.deals.filter((d) => d.recipients.some((r) => r.investorId === actor.id))
        .map((d) => ({ ...d, recipients: d.recipients.filter((r) => r.investorId === actor.id) })) : [],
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

  registerResearchRoutes(app, { store, keenable, llm, select: deps.select, creemMode: deps.creemMode, jobs, riskOf: riskFromWhyNow });
  registerVoiceRoutes(app, { store, keenable, model: () => (llm ? claudeConductorFromEnv() : null) });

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
    // Marks the event processed only once the credits are granted; a failure answers 500 so CREEM retries.
    await desk.handle(raw, (JSON.parse(raw) as { id?: string }).id ?? "");
    return c.json({ ok: true });
  });

  // ---------- CREEM webhooks & live events ----------

  app.post("/api/webhooks/creem/:startupId", async (c) => {
    const startup = requireStartup(store, c.req.param("startupId"));
    const raw = await c.req.text();
    const ok = await watcher.handleDelivery(startup, raw, c.req.header("creem-signature"));
    return ok ? c.json({ ok: true }) : c.json({ error: "Bad signature" }, 401);
  });

  app.get("/api/events", (c) => c.json(eventsFor(store, actorFor(c), eventCursor(c.req.query("after")))));

  app.get("/api/events/stream", (c) => {
    const after = eventCursor(c.req.header("last-event-id") ?? c.req.query("after"));
    return streamSSE(c, async (stream) => {
      const actor = actorFor(c);
      const send = async (e: AppEvent) => {
        const projected = eventFor(store, actor, e);
        if (projected) await stream.writeSSE({ id: String(e.id), event: e.type, data: JSON.stringify(projected) });
      };
      // Replays history after ?after= (first connect) or Last-Event-ID (reconnect).
      let replaying = true;
      const pending: AppEvent[] = [];
      const listener = (e: AppEvent) => {
        if (replaying) pending.push(e);
        else void send(e).catch(() => { /* Connection closed while writing. */ });
      };
      store.feed.on("event", listener);
      stream.onAbort(() => {
        store.feed.off("event", listener);
      });
      try {
        // Subscribe first so a sale during replay is queued, never lost.
        // The snapshot is synchronous; events queued while it is written are
        // strictly newer. Include every page, even when some events are private.
        for (const e of eventsFor(store, actor, after, Number.MAX_SAFE_INTEGER)) {
          if (stream.aborted) return;
          await send(e);
        }
        for (const e of pending) {
          if (stream.aborted) return;
          await send(e);
        }
        replaying = false;
        while (!stream.aborted) {
          await stream.write(": heartbeat\n\n");
          await stream.sleep(15000);
        }
      } finally {
        store.feed.off("event", listener);
      }
    });
  });

  return { app, watcher, matchmaker, dealmaker, jobs };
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

const InvestorInput = z.object({ name: z.string().min(1), thesis: ThesisInput, creemStoreId: z.string().optional() });

const DealInput = z.object({
  terms: z.object({ amount: z.number().int().positive(), sharePct: z.number().positive().max(50), capMultiple: z.number().min(1).max(3) }),
  participants: z.array(z.object({ investorId: z.string(), weight: z.number().positive().max(1) })).min(1).max(9),
  platform: z.object({ storeId: z.string(), sharePct: z.number().min(1).max(5) }).optional(),
  requireMatch: z.boolean().default(true),
});

// ---------- helpers ----------

function eventCursor(value: string | undefined): number {
  if (value === undefined) return 0;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new HttpError(400, "Invalid event cursor");
  return Number(value);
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

function requireWatch(watch: KillerWatch | null | undefined): KillerWatch {
  if (!watch) throw new HttpError(503, "Killer watch needs KEENABLE_API_KEY");
  return watch;
}

/** Never send API keys or webhook secrets to the browser. */
function publicStartup(s: Startup) {
  return { id: s.id, name: s.name, codename: codename(s.id), oneLiner: s.oneLiner, sector: s.sector, country: s.country, creemStoreId: s.creemStoreId };
}
