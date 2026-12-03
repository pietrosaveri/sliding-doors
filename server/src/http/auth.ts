import type { Context, MiddlewareHandler } from "hono";
import { codename } from "../agents/matchmaker.js";
import type { AppEvent, Store } from "../store.js";

/** Demo identity selected by the UI. This is not a signed login credential. */
export type Actor = { role: "founder" | "investor"; id: string };

export class ActorError extends Error {
  constructor(readonly status: 400 | 401 | 403, message: string) {
    super(message);
  }
}

/** null means the temporary, explicitly documented legacy mode. */
export function actorFor(c: Context): Actor | null {
  return (c.get("actor") as Actor | null | undefined) ?? null;
}

export function requireFounder(c: Context, startupId: string): void {
  const actor = actorFor(c);
  if (actor && (actor.role !== "founder" || actor.id !== startupId)) {
    throw new ActorError(403, "Only this startup's founder can perform this action");
  }
}

export function requireInvestor(c: Context, investorId: string): void {
  const actor = actorFor(c);
  if (actor && (actor.role !== "investor" || actor.id !== investorId)) {
    throw new ActorError(403, "Only this investor can access this resource");
  }
}

/** Register before routes; future startup mutations inherit the founder check. */
export function actorMiddleware(store: Store, required: boolean, jobs?: { get(id: string): { startupId: string | null } | null }): MiddlewareHandler {
  return async (c, next) => {
    c.set("actor", null);
    c.header("Cache-Control", "no-store");
    c.header("Vary", "X-Actor", { append: true });
    const path = c.req.path;
    // Providers use webhook signatures, agents use bearer tokens. Creation is
    // onboarding: its new ID cannot be supplied in X-Actor before it exists.
    if (path === "/api/health" || path.startsWith("/api/webhooks/") || path.startsWith("/api/agent/") ||
        (c.req.method === "POST" && (path === "/api/startups" || path === "/api/investors"))) {
      await next();
      return;
    }

    const header = c.req.header("X-Actor");
    const queryActors = c.req.queries("actor") ?? [];
    if (queryActors.length && path !== "/api/events/stream") {
      throw new ActorError(400, "The actor query parameter is only supported for SSE; send X-Actor");
    }
    if (queryActors.length > 1 || (header !== undefined && queryActors.length && header !== queryActors[0])) {
      throw new ActorError(400, "Conflicting actor identities");
    }
    const raw = header ?? queryActors[0];
    if (raw === undefined) {
      if (required) throw new ActorError(401, "Send X-Actor: founder:<startupId> or investor:<investorId>");
      await next();
      return;
    }

    const parsed = /^(founder|investor):([^\s:/?#,]+)$/.exec(raw);
    if (!parsed) throw new ActorError(401, "Invalid X-Actor identity");
    const actor: Actor = { role: parsed[1] as Actor["role"], id: parsed[2]! };
    const exists = actor.role === "founder" ? store.getStartup(actor.id) : store.getInvestor(actor.id);
    if (!exists) throw new ActorError(401, "Unknown actor");
    c.set("actor", actor);

    const jobId = /^\/api\/jobs\/([^/]+)$/.exec(path)?.[1];
    if (jobId && jobs) {
      const job = jobs.get(decodeURIComponent(jobId));
      if (job?.startupId) requireFounder(c, job.startupId);
      else if (job && actor.role !== "founder") throw new ActorError(403, "Only founders can inspect backtest jobs");
    }
    if (path === "/api/backtests" && c.req.method !== "GET" && c.req.method !== "HEAD" && actor.role !== "founder") {
      throw new ActorError(403, "Only founders can start paid backtests");
    }

    const resource = /^\/api\/(startups|investors)\/([^/]+)(?:\/|$)/.exec(path);
    if (resource) {
      let id: string;
      try { id = decodeURIComponent(resource[2]!); }
      catch { throw new ActorError(400, "Invalid resource ID"); }
      if (resource[1] === "startups" && !["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
        requireFounder(c, id);
      }
      if (resource[1] === "startups" && ["GET", "HEAD"].includes(c.req.method) && /\/(?:curves|compare|projection|watch|twin-investors)$/.test(path) && !canSeeStartup(store, actor, id)) {
        throw new ActorError(403, "This startup's research is private until a match");
      }
      // Fund market intelligence is public to either role; wallets, tickets,
      // introductions, tokens and personal deal flow belong to one investor.
      if (resource[1] === "investors" && !(c.req.method === "GET" && path.endsWith("/real-deals"))) {
        requireInvestor(c, id);
      }
    }
    await next();
  };
}

export function canSeeStartup(store: Store, actor: Actor | null, startupId: string): boolean {
  if (!actor) return true;
  return actor.role === "founder"
    ? actor.id === startupId
    : store.getMatch(actor.id, startupId)?.status === "matched";
}

export function canSeeStartupName(store: Store, actor: Actor | null, startupId: string): boolean {
  return canSeeStartup(store, actor, startupId) || (actor?.role === "investor" && store.hasInvited(actor.id, startupId));
}

/** Anonymous event payloads are allowlisted: unknown/new fields never leak. */
function anonymousPayload(event: AppEvent): Record<string, unknown> {
  const payload = (event.payload && typeof event.payload === "object" ? event.payload : {}) as Record<string, unknown>;
  const fields: Record<string, string[]> = {
    startup_joined: ["sector"],
    sale: ["amount", "currency", "eventType"],
    traction_updated: ["currency", "mrr", "activeSubscriptions", "customers", "totalRevenue", "growthPct", "churnPct", "series"],
    threshold_crossed: ["codename", "sector", "mrr", "reasons"],
    churn: ["eventType"],
    twins_found: ["count"],
    killers_found: ["count"],
    intro_requested: ["ticketId", "credits"],
    intro_declined: ["refundedCredits", "direction"],
    invite_sent: ["ticketId", "startupName"],
    invite_declined: ["direction"],
    ticket_returned: ["ticketId", "direction", "paidWith"],
    demo_reset: ["deletedSplits"],
  };
  return Object.fromEntries((fields[event.type] ?? []).filter((key) => key in payload).map((key) => [key, payload[key]]));
}

/** Apply at delivery time, including replay: another investor's match grants nothing. */
export function eventFor(store: Store, actor: Actor | null, event: AppEvent): AppEvent | null {
  if (!actor) return event;
  if (["backtest_step", "backtest_done"].includes(event.type) && !event.startupId && !event.investorId) {
    const payload = event.payload as Record<string, unknown>;
    return { ...event, payload: Object.fromEntries(["jobId", "step", "status"].filter((key) => key in payload).map((key) => [key, payload[key]])) };
  }
  if (event.type === "new_fund" && !event.startupId && !event.investorId) {
    const payload = event.payload as { matchedStartupIds?: string[] } & Record<string, unknown>;
    const safe = Object.fromEntries(["fund", "size", "focus", "url", "foundAt", "evidence", "sectors"].filter((key) => key in payload).map((key) => [key, payload[key]]));
    return { ...event, payload: { ...safe, matchedStartupIds: (payload.matchedStartupIds ?? []).filter((id) => canSeeStartup(store, actor, id)) } };
  }
  const ownsStartup = actor.role === "founder" && event.startupId === actor.id;
  if (event.investorId && !ownsStartup && !(actor.role === "investor" && event.investorId === actor.id)) return null;
  if (!event.startupId) {
    // Investor-only events (wallet and paid agent usage) are private. Global
    // events require an explicit projection when their feature is implemented.
    return event.investorId ? event : null;
  }
  if (ownsStartup) return event;
  if (["credits_granted", "plan_changed", "tickets_earned"].includes(event.type)) return null;
  if (actor?.role === "investor" && event.type === "tranche_unlocked") {
    // Like deal_opened: only the deal's own investors see its tranches.
    const dealId = (event.payload as { dealId?: string }).dealId;
    const deal = store.listDeals(event.startupId).find((d) => d.id === dealId);
    return deal?.recipients.some((r) => r.investorId === actor.id) ? event : null;
  }
  if (!canSeeStartup(store, actor, event.startupId)) return { ...event, payload: anonymousPayload(event) };

  if (actor.role === "investor" && ["deal_opened", "split_payout"].includes(event.type)) {
    const payload = event.payload as Record<string, unknown>;
    const field = event.type === "deal_opened" ? "recipients" : "payouts";
    const own = (Array.isArray(payload[field]) ? payload[field] : []).filter((r: { investorId?: string }) => r.investorId === actor.id);
    if (!own.length) return null;
    return { ...event, payload: { ...payload, [field]: own } };
  }
  return event;
}

/** Fill a visible page even if the first 200 stored events belong to others. */
export function eventsFor(store: Store, actor: Actor | null, after = 0, limit = 200): AppEvent[] {
  const visible: AppEvent[] = [];
  let cursor = after;
  while (visible.length < limit) {
    const batch = store.listEvents(cursor, 200);
    for (const event of batch) {
      cursor = event.id;
      const projected = eventFor(store, actor, event);
      if (projected) visible.push(projected);
      if (visible.length === limit) return visible;
    }
    if (batch.length < 200) break;
  }
  return visible;
}

export function anonymousStartup<T extends { id: string; name: string }>(startup: T, revealName = false) {
  return { ...startup, name: revealName ? startup.name : null, oneLiner: null, creemStoreId: null, codename: codename(startup.id) };
}
