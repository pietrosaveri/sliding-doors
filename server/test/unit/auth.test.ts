import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb, type Db } from "../../src/db.js";
import { createApp } from "../../src/http/app.js";
import { Store, type InvestorRecord, type Startup } from "../../src/store.js";
import { FakeCreem } from "./fakes.js";

describe("demo actors and privacy (B02)", () => {
  let db: Db;
  let store: Store;
  let api: ReturnType<typeof createApp>;
  let startup: Startup;
  let other: Startup;
  let investor: InvestorRecord;
  let rival: InvestorRecord;
  const founder = () => `founder:${startup.id}`;
  const viewer = () => `investor:${investor.id}`;
  const makeApp = (requireActor: boolean) => createApp({
    store, creem: new FakeCreem(), llm: null, requireActor, creemMode: "test",
    keenable: new KeenableClient(undefined, (() => Promise.reject(new Error("No network"))) as typeof fetch),
  });
  const request = (path: string, actor?: string, method = "GET", body?: unknown) => api.app.request(`/api${path}`, {
    method,
    headers: { ...(actor === undefined ? {} : { "X-Actor": actor }), "Content-Type": "application/json" },
    body: ["GET", "HEAD"].includes(method) ? undefined : JSON.stringify(body ?? {}),
  });
  const match = (id: string, status: "alerted" | "intro_requested" | "matched" | "declined") => {
    store.saveMatch({ investorId: id, startupId: startup.id, matches: true, check: { matches: true, reasons: [] }, status });
  };

  beforeEach(async () => {
    db = openDb(":memory:");
    store = new Store(db);
    const addStartup = (name: string) => store.addStartup({ name, oneLiner: `${name} secret idea`, sector: "SaaS", country: "FI", creemApiKey: `key_${name}`, creemStoreId: `sto_${name}` });
    startup = addStartup("HiddenStartup");
    other = addStartup("OtherStartup");
    investor = store.addInvestor({ name: "Viewer", creemStoreId: "sto_viewer", thesis: {} });
    rival = store.addInvestor({ name: "Rival", creemStoreId: "sto_rival", thesis: {} });
    api = makeApp(true);
    match(investor.id, "alerted");
    match(rival.id, "matched");
    store.saveTraction(startup.id, { currency: "EUR", mrr: 900, activeSubscriptions: 1, customers: 1, totalRevenue: 900, growthPct: null, churnPct: 0, series: [] });
    store.saveResearch(startup.id, "launch_plan", { positioning: startup.oneLiner, tiers: [] });
    store.saveResearch(startup.id, "launched", [{ name: startup.name, checkoutUrl: `https://checkout.test/${startup.creemStoreId}` }]);
    store.insertTicket({
      id: "ticket_rival", investorId: rival.id, startupId: startup.id, status: "boarded",
      direction: "investor_to_startup", paidWith: "credits", expiresAt: null,
      stamps: [{ action: "intro", by: "investor", credits: 10, amount: 0, ref: "private_debit", at: Date.now() }],
    });
    store.emit("startup_joined", { name: startup.name, sector: startup.sector }, { startupId: startup.id });
    store.emit("store_launched", { tiers: [{ name: startup.name, price: 900 }] }, { startupId: startup.id });
    store.emit("matched", { startupName: startup.name, investorName: rival.name }, { startupId: startup.id, investorId: rival.id });
    store.emit("credits_granted", { credits: 100 }, { investorId: rival.id });
  });

  afterEach(() => db.close());

  it("saves founder profile edits and keeps the alias and verified traction intact", async () => {
    const path = `/startups/${startup.id}`;
    const profile = { name: "New name", oneLiner: "A new description", sector: "SaaS", country: "SE" };
    const before = await (await request(path, founder())).json();
    expect((await request(path + "/profile", viewer(), "PUT", profile)).status).toBe(403);
    expect((await request(path + "/profile", founder(), "PUT", { ...profile, name: "  " })).status).toBe(400);
    expect((await request(path + "/profile", founder(), "PUT", profile)).status).toBe(200);
    expect(await (await request(path, founder())).json()).toMatchObject({ ...profile, codename: before.codename, traction: before.traction });
  });

  it("requires a known, well-formed actor and never falls back for invalid headers", async () => {
    expect((await request("/startups")).status).toBe(401);
    for (const actor of ["", "admin:123", "investor:missing", `founder:${investor.id}`, `${viewer()},${founder()}`]) {
      expect((await request("/startups", actor)).status).toBe(401);
    }
    api = makeApp(false);
    expect((await request("/startups", "invalid")).status).toBe(401);
    expect((await request("/startups", viewer())).headers.get("cache-control")).toBe("no-store");
  });

  it("keeps the documented no-header transition mode until the UI switches", async () => {
    api = makeApp(false);
    expect((await (await request("/startups")).json())[0].name).toBe(startup.name);
    expect((await (await request("/startups", viewer())).json())[0].name).toBeNull();
  });

  it("keeps health and onboarding available before an actor ID exists", async () => {
    expect((await request("/health")).status).toBe(200);
    const created = await request("/startups", undefined, "POST", { name: "New", oneLiner: "Example", sector: "SaaS", country: "FI", creemApiKey: "test_key", creemStoreId: "sto_new" });
    expect(created.status).toBe(201);
    expect(await created.json()).not.toHaveProperty("creemApiKey");
    expect((await request("/investors", undefined, "POST", { name: "New fund", thesis: {}, creemStoreId: "sto_new_fund" })).status).toBe(201);
  });

  it("allows CORS preflight without an actor", async () => {
    const res = await api.app.request("/api/startups", { method: "OPTIONS", headers: { Origin: "http://localhost:5173", "Access-Control-Request-Headers": "x-actor" } });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-headers")).toContain("x-actor");
  });

  it("does not replace agent bearer authentication or webhook signatures with actor identity", async () => {
    // Missing service configuration, rather than an actor 401, means these
    // routes retained their separate authentication path.
    expect((await request("/agent/balance")).status).toBe(503);
    store.setWebhook(startup.id, "wh_test", "signed_secret");
    expect((await request(`/webhooks/creem/${startup.id}`, undefined, "POST", { eventType: "ignored", object: {} })).status).toBe(401);
  });

  it("redacts the list and the entire anonymous detail, including indirect identifiers", async () => {
    const summary = (await (await request("/startups", viewer())).json())[0];
    expect(summary).toMatchObject({ name: null, oneLiner: null, creemStoreId: null, sector: "SaaS", country: "FI" });
    expect(summary.codename).toBeTruthy();
    const detail = await (await request(`/startups/${startup.id}`, viewer())).json();
    expect(detail.traction.mrr).toBe(900);
    expect(Object.values(detail.research).every((v) => v === null)).toBe(true);
    expect(detail.tickets).toEqual([]);
    expect(detail.deals).toEqual([]);
    expect(detail.matches.map((m: { investorId: string }) => m.investorId)).toEqual([investor.id]);
    const serialized = JSON.stringify(detail);
    for (const secret of [startup.name, startup.oneLiner, startup.creemStoreId, startup.creemApiKey, "private_debit", rival.name]) expect(serialized).not.toContain(secret);
  });

  it("reveals only this investor's accepted match, and removes visibility on decline", async () => {
    for (const status of ["alerted", "intro_requested", "declined"] as const) {
      match(investor.id, status);
      expect((await (await request(`/startups/${startup.id}`, viewer())).json()).name).toBeNull();
      expect((await (await request(`/investors/${investor.id}/feed`, viewer())).json())[0].profile.name).toBeUndefined();
    }
    match(investor.id, "matched");
    expect((await (await request("/startups", viewer())).json())[0].name).toBe(startup.name);
    const detail = await (await request(`/startups/${startup.id}`, viewer())).json();
    expect(detail.name).toBe(startup.name);
    expect(detail.research.launchPlan.positioning).toBe(startup.oneLiner);
    expect(detail.tickets).toEqual([]); // another investor's ledger stays private
    expect((await (await request(`/investors/${investor.id}/feed`, viewer())).json())[0].profile.name).toBe(startup.name);
    match(investor.id, "declined");
    expect((await (await request(`/startups/${startup.id}`, viewer())).json()).name).toBeNull();
  });

  it("always lets a founder see their own startup, but not another founder's identity", async () => {
    const detail = await (await request(`/startups/${startup.id}`, founder())).json();
    expect(detail.name).toBe(startup.name);
    expect(detail.research.launchPlan.positioning).toBe(startup.oneLiner);
    expect(detail.tickets).toHaveLength(1);
    expect((await (await request(`/startups/${other.id}`, founder())).json()).name).toBeNull();
  });

  it.each([
    ["POST", "intro/respond"], ["POST", "launch"], ["POST", "launch/plan"],
    ["POST", "research/twins"], ["POST", "research/killers"], ["POST", "research/why-now"], ["POST", "research/history"], ["POST", "research/twin-investors"],
    ["POST", "offer"], ["POST", "deals"], ["POST", "deals/verify"], ["POST", "reset-deals"],
    ["POST", "watch"], ["DELETE", "watch"], ["POST", "watch/trigger"], ["POST", "refresh"], ["POST", "checkout"],
  ])("rejects %s %s before performing founder-only work", async (method, action) => {
    for (const actor of [viewer(), `founder:${other.id}`]) {
      expect((await request(`/startups/${startup.id}/${action}`, actor, method)).status).toBe(403);
    }
    expect(store.getMatch(investor.id, startup.id)?.status).toBe("alerted");
  });

  it("allows only the actual founder to accept an intro", async () => {
    await request(`/investors/${investor.id}/intro`, viewer(), "POST", { startupId: startup.id });
    expect((await request(`/startups/${startup.id}/intro/respond`, viewer(), "POST", { investorId: investor.id, accept: true })).status).toBe(403);
    expect(store.getMatch(investor.id, startup.id)?.status).toBe("intro_requested");
    expect((await request(`/startups/${startup.id}/intro/respond`, founder(), "POST", { investorId: investor.id, accept: true })).status).toBe(200);
    expect((await (await request(`/startups/${startup.id}`, viewer())).json()).name).toBe(startup.name);
  });

  it.each([["GET", "feed"], ["GET", "tickets"], ["GET", "wallet"], ["POST", "agent-key"], ["POST", "credits/checkout"], ["POST", "intro"]])(
    "rejects %s %s for another investor or a founder", async (method, action) => {
      for (const actor of [viewer(), founder()]) expect((await request(`/investors/${rival.id}/${action}`, actor, method)).status).toBe(403);
    },
  );

  it("redacts event history, hides other wallets/intros and defaults unknown payloads to empty", async () => {
    store.emit("future_event", { nested: { startupName: startup.name }, url: startup.creemStoreId }, { startupId: startup.id });
    store.emit("intro_requested", { investorName: investor.name, ticketId: "own_ticket", credits: 10 }, { startupId: startup.id, investorId: investor.id });
    const events = await (await request("/events", viewer())).json();
    expect(events.some((e: { investorId: string }) => e.investorId === rival.id)).toBe(false);
    expect(events.find((e: { type: string }) => e.type === "future_event").payload).toEqual({});
    expect(events.find((e: { type: string }) => e.type === "intro_requested").payload).toEqual({ ticketId: "own_ticket", credits: 10 });
    for (const secret of [startup.name, startup.creemStoreId, investor.name, rival.name]) expect(JSON.stringify(events)).not.toContain(secret);
    const ownEvents = await (await request("/events", founder())).json();
    expect(ownEvents.find((e: { type: string }) => e.type === "startup_joined").payload.name).toBe(startup.name);
    expect(ownEvents.some((e: { type: string }) => e.type === "credits_granted")).toBe(false);
  });

  it("fills event pages past a full batch of somebody else's private events", async () => {
    const after = store.listEvents().at(-1)!.id;
    for (let i = 0; i < 205; i++) store.emit("credits_granted", { credits: 100 }, { investorId: rival.id });
    const mine = store.emit("credits_granted", { credits: 100 }, { investorId: investor.id });
    expect((await (await request(`/events?after=${after}`, viewer())).json()).map((e: { id: number }) => e.id)).toEqual([mine.id]);
  });

  it("keeps syndicate recipients private even after a match", async () => {
    match(investor.id, "matched");
    const own = { storeId: investor.creemStoreId, investorId: investor.id, sharePct: 3, received: 0 };
    const theirs = { storeId: rival.creemStoreId, investorId: rival.id, sharePct: 3, received: 0 };
    const deal = store.addDeal({ startupId: startup.id, terms: { amount: 1000, sharePct: 6, capMultiple: 1.2 }, splitId: "split_test", status: "active", recipients: [own, theirs] });
    store.emit("deal_opened", { dealId: deal.id, recipients: deal.recipients }, { startupId: startup.id });
    store.emit("split_payout", { dealId: deal.id, payouts: [own, theirs] }, { startupId: startup.id });
    const detail = await (await request(`/startups/${startup.id}`, viewer())).json();
    expect(detail.deals[0].recipients.map((r: { investorId: string }) => r.investorId)).toEqual([investor.id]);
    const events = await (await request("/events", viewer())).json();
    for (const type of ["deal_opened", "split_payout"]) {
      const event = events.find((e: { type: string }) => e.type === type);
      expect(JSON.stringify(event)).not.toContain(rival.creemStoreId);
      expect(JSON.stringify(event)).toContain(investor.creemStoreId);
    }
    const founderDetail = await (await request(`/startups/${startup.id}`, founder())).json();
    expect(founderDetail.deals[0].recipients).toHaveLength(2);
  });

  it("does not reveal a different investor's accepted match in replay", async () => {
    match(investor.id, "matched");
    const events = await (await request("/events", viewer())).json();
    expect(events.some((e: { type: string }) => e.type === "matched")).toBe(false);
    expect(JSON.stringify(events)).not.toContain(rival.name);
    expect(events.find((e: { type: string }) => e.type === "startup_joined").payload.name).toBe(startup.name);
  });

  it("rejects invalid event cursors and query identities outside SSE", async () => {
    for (const path of ["/events?after=NaN", "/events?after=-1", "/events/stream?after=no", `/startups?actor=${encodeURIComponent(viewer())}`]) {
      expect((await request(path, viewer())).status).toBe(400);
    }
    expect((await request(`/events/stream?actor=${encodeURIComponent(viewer())}`, founder())).status).toBe(400);
    expect((await request(`/events/stream?actor=${encodeURIComponent(viewer())}&actor=${encodeURIComponent(viewer())}`)).status).toBe(400);
  });

  it("applies the same rules to SSE replay, live delivery, match changes and reconnect", async () => {
    const res = await request(`/events/stream?actor=${encodeURIComponent(viewer())}`);
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const readUntil = async (needle: string) => {
      let output = "";
      while (!output.includes(needle)) {
        const { value, done } = await reader.read();
        if (done) throw new Error("SSE closed early");
        output += decoder.decode(value, { stream: true });
      }
      return output;
    };
    let lastId: number;
    try {
      const replay = await readUntil(": heartbeat");
      expect(replay).not.toContain(startup.name);
      expect(replay).not.toContain(rival.name);
      expect(replay).not.toContain('"type":"matched"');
      const hidden = store.emit("startup_joined", { name: startup.name }, { startupId: startup.id });
      expect(await readUntil(`id: ${hidden.id}\n`)).not.toContain(startup.name);
      match(investor.id, "matched");
      const accepted = store.emit("matched", { startupName: startup.name }, { startupId: startup.id, investorId: investor.id });
      expect(await readUntil(`"id":${accepted.id},`)).toContain(startup.name);
      match(investor.id, "declined");
      const revoked = store.emit("startup_joined", { name: startup.name }, { startupId: startup.id });
      expect(await readUntil(`"id":${revoked.id},`)).not.toContain(startup.name);
      lastId = revoked.id;
    } finally { await reader.cancel(); }
    expect(store.feed.listenerCount("event")).toBe(0);

    const newer = store.emit("startup_joined", { name: startup.name }, { startupId: startup.id });
    const reconnect = await api.app.request(`/api/events/stream?actor=${encodeURIComponent(viewer())}`, { headers: { "Last-Event-ID": String(lastId!) } });
    const reconnected = reconnect.body!.getReader();
    try {
      const first = decoder.decode((await reconnected.read()).value);
      expect(first).toContain(`id: ${newer.id}\n`);
      expect(first).not.toContain(startup.name);
      expect(first).not.toContain(`id: ${lastId!}\n`);
    } finally { await reconnected.cancel(); }
  });

  it("replays more than one SSE page and retains a live sale arriving during replay exactly once", async () => {
    const after = store.listEvents().at(-1)!.id;
    for (let i = 0; i < 205; i++) store.emit("sale", { amount: i, currency: "EUR" }, { startupId: startup.id });
    const response = await request(`/events/stream?after=${after}&actor=${encodeURIComponent(viewer())}`);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    try {
      let output = decoder.decode((await reader.read()).value);
      const duringReplay = store.emit("sale", { amount: 999, currency: "EUR" }, { startupId: startup.id });
      while (!output.includes(": heartbeat")) {
        const { value, done } = await reader.read();
        if (done) throw new Error("SSE closed early");
        output += decoder.decode(value, { stream: true });
      }
      expect(output.match(/event: sale\n/g)).toHaveLength(206);
      expect(output.split(`id: ${duringReplay.id}\n`).length - 1).toBe(1);
      expect(output).not.toContain(startup.name);
    } finally { await reader.cancel(); }
    expect(store.feed.listenerCount("event")).toBe(0);
  });
});
