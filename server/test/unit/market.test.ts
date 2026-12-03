import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Keenable, MonitorResult, MonitorRun } from "keenable";
import { KillerWatch } from "../../src/agents/monitors.js";
import { rankTwinInvestors, sectorMatches, sourceUrl } from "../../src/agents/market.js";
import type { Twin } from "../../src/agents/scout.js";
import { KeenableClient } from "../../src/clients/keenable.js";
import type { KeenableSelect } from "../../src/clients/keenable-select.js";
import { openDb, type Db } from "../../src/db.js";
import { createApp } from "../../src/http/app.js";
import { Store, type InvestorRecord, type Startup } from "../../src/store.js";
import { FakeCreem } from "./fakes.js";

const secretBytes = Buffer.from("monitor-test-secret");
const secret = `whsec_${secretBytes.toString("base64")}`;
function signed(payload: unknown, delivery = "delivery_1") {
  const raw = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", secretBytes).update(`${delivery}.${timestamp}.${raw}`).digest("base64");
  return { raw, headers: new Headers({ "webhook-id": delivery, "webhook-timestamp": timestamp, "webhook-signature": `v1,${signature}` }) };
}
const result = (n: number): MonitorResult => ({ id: `result_${n}`, url: `https://news.example/${n}`, title: `Article ${n}`, summary: `New information ${n}`, importance: 4, publishedAt: "2026-12-03" } as MonitorResult);
const indicator = (twin = "Ghost") => ({ twin, category: "competition", indicator: `competition news for ${twin}` });
const deal = (company = "Example", sector = "digital health", announced = "2026-09") => ({ company, sector, round: "seed", announced, source: `https://news.example/${company}` });

function fakeMonitors() {
  let next = 0;
  const results = new Map<string, MonitorResult[]>();
  const runs = new Map<string, MonitorRun[]>();
  const page = <T>(all: T[], opts: { cursor?: string; limit?: number } = {}) => {
    const offset = Number(opts.cursor ?? 0), end = offset + (opts.limit ?? 50);
    return { data: all.slice(offset, end), hasMore: end < all.length, nextCursor: end < all.length ? String(end) : null };
  };
  const monitors = {
    create: vi.fn(async (_input: unknown) => ({ id: `mon_${++next}`, webhook: { secret } })),
    update: vi.fn(async (_id: string, _input: unknown) => ({})),
    delete: vi.fn(async (_id: string) => ({})), trigger: vi.fn(async (_id: string) => ({})),
    results: vi.fn(async (id: string, opts?: { cursor?: string; limit?: number }) => page(results.get(id) ?? [], opts)),
    runs: vi.fn(async (id: string, opts?: { cursor?: string; limit?: number }) => page(runs.get(id) ?? [], opts)),
  };
  return { monitors, results, runs, sdk: { monitors } as unknown as Pick<Keenable, "monitors"> };
}

describe("Matteo market intelligence", () => {
  let db: Db, store: Store, startup: Startup, other: Startup, investor: InvestorRecord;
  let sdk: ReturnType<typeof fakeMonitors>, watch: KillerWatch, api: ReturnType<typeof createApp>;
  let query: ReturnType<typeof vi.fn<(sql: string, maxRows?: number) => Promise<{ rows: Record<string, string>[]; text: string }>>>;
  const founder = () => `founder:${startup.id}`;
  const viewer = () => `investor:${investor.id}`;
  const call = (path: string, actor = founder(), method = "GET", body?: unknown) => api.app.request(`/api${path}`, {
    method, headers: { "X-Actor": actor, "Content-Type": "application/json" },
    body: method === "GET" ? undefined : body === undefined ? undefined : JSON.stringify(body),
  });
  const rebuild = (key = true) => createApp({ store, creem: new FakeCreem(), keenable: new KeenableClient(), llm: null,
    select: key ? { query } as unknown as KeenableSelect : null, killerWatch: key ? watch : null, creemMode: "test", requireActor: true });

  beforeEach(() => {
    db = openDb(":memory:"); store = new Store(db);
    const add = (name: string) => store.addStartup({ name, oneLiner: `${name} private idea`, sector: "Digital health", country: "FI", creemApiKey: "test", creemStoreId: `sto_${name}` });
    startup = add("Hidden"); other = add("Other");
    investor = store.addInvestor({ name: "Example Ventures", thesis: { sectors: ["Digital health"] }, creemStoreId: "sto_fund" });
    sdk = fakeMonitors(); watch = new KillerWatch("test", store, undefined, sdk.sdk);
    query = vi.fn(async () => ({ text: "", rows: [deal()] }));
    api = rebuild();
  });
  afterEach(async () => { await api.market.whenIdle(); db.close(); });

  it("GET deal boards is instant/cache-only even without a key", async () => {
    api = rebuild(false);
    const response = await call(`/investors/${investor.id}/real-deals`);
    expect(await response.json()).toMatchObject({ fund: investor.name, deals: [], refreshedAt: null, status: "idle", focus: { stated: ["Digital health"], actual: [], lastDealAt: null } });
    expect(query).not.toHaveBeenCalled();
  });

  it("returns 202 during a deferred SELECT, coalesces refreshes and emits completion", async () => {
    let finish!: (data: { text: string; rows: Record<string, string>[] }) => void;
    query.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    for (let i = 0; i < 2; i++) expect((await call(`/investors/${investor.id}/real-deals/refresh`, viewer(), "POST")).status).toBe(202);
    expect(query).toHaveBeenCalledTimes(1);
    expect((await (await call(`/investors/${investor.id}/real-deals`)).json()).status).toBe("refreshing");
    finish({ text: "", rows: [deal("A"), deal("B", "fintech", "2026-08")] });
    await api.market.whenIdle();
    const cached = await (await call(`/investors/${investor.id}/real-deals`)).json();
    expect(cached).toMatchObject({ status: "ready", focus: { lastDealAt: "2026-09" } });
    expect(cached.focus.drift).toContain("1 of 2");
    expect(store.listEvents().filter((e) => e.type === "real_deals_ready")).toHaveLength(1);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("retains good cached data on failure and permits an explicit retry", async () => {
    api.market.refresh(investor.id); await api.market.whenIdle();
    const first = api.market.cached(investor.id);
    query.mockRejectedValueOnce(new Error("private provider credential should not leak"));
    api.market.refresh(investor.id); await api.market.whenIdle();
    expect(api.market.cached(investor.id)).toMatchObject({ deals: first.deals, refreshedAt: first.refreshedAt, status: "failed" });
    expect(JSON.stringify(api.market.cached(investor.id))).not.toContain("credential");
    api.market.refresh(investor.id); await api.market.whenIdle();
    expect(api.market.cached(investor.id).status).toBe("ready");
  });

  it("shares a fund cache while comparing each investor's own thesis", async () => {
    const second = store.addInvestor({ name: investor.name, thesis: { sectors: ["Fintech"] }, creemStoreId: "sto_second" });
    api.market.refresh(investor.id); api.market.refresh(second.id); await api.market.whenIdle();
    expect(query).toHaveBeenCalledTimes(1);
    expect(api.market.cached(investor.id).focus.drift).toContain("1 of 1");
    expect(api.market.cached(second.id).focus.drift).toContain("0 of 1");
    expect(store.listEvents().filter((e) => e.type === "real_deals_ready").map((e) => e.investorId).sort()).toEqual([investor.id, second.id].sort());
  });

  it("cleans sources/deduplicates companies and does not infer a sector from a substring", async () => {
    query.mockResolvedValueOnce({ text: "", rows: [deal("A", "retail"), deal("A Inc.", "retail", "2026-08"), { ...deal("Unsafe"), source: "javascript:alert(1)" }] });
    api.market.refresh(investor.id); await api.market.whenIdle();
    expect(api.market.cached(investor.id).deals).toHaveLength(1);
    expect(sectorMatches("AI", "paid retail")).toBe(false);
    expect(sourceUrl("https://user:password@example.com")).toBeNull();
    expect((await call(`/investors/${investor.id}/real-deals/refresh`, founder(), "POST")).status).toBe(403);
    expect((await call(`/investors/${investor.id}/real-deals/refresh`, viewer(), "POST", { fund: "" })).status).toBe(400);
  });

  it("ranks surviving twins first, merges legal aliases and keeps ambiguous platform links null", async () => {
    const twin = (name: string, status: Twin["status"]): Twin => ({ name, status, url: null, startYear: 2020, endYear: null, similarity: "example", evidence: [] });
    store.saveResearch(startup.id, "twins", [twin("Nile", "alive"), twin("Fallen", "dead")]);
    store.saveResearch(startup.id, "twin_investors", [
      { ...deal("Nile"), investor: investor.name, rounds: "seed", first_seen: "2021-01" },
      { ...deal("Nile Inc."), investor: `${investor.name} LLC`, rounds: "series A", first_seen: "2022-01" },
      { ...deal("Fallen"), investor: "Dead-only Fund", rounds: "seed" },
      { ...deal("Nile unrelated"), twin: "Nile", investor: "Wrong namesake" },
      { ...deal("Nile"), investor: "Unsafe Fund", source: "javascript:bad" },
    ]);
    const ranked = rankTwinInvestors(store, startup.id);
    expect(ranked.map((r) => r.investor)).toEqual([investor.name, "Dead-only Fund"]);
    expect(ranked[0]).toMatchObject({ survivorsBacked: 1, twinsBacked: 1, platformInvestorId: investor.id });
    expect(ranked[0]!.twins[0]!.rounds).toContain("series A");
    store.addInvestor({ name: `${investor.name} Ltd`, creemStoreId: "sto_ambiguous", thesis: {} });
    expect(rankTwinInvestors(store, startup.id)[0]!.platformInvestorId).toBeNull();
    expect((await call(`/startups/${startup.id}/twin-investors`, viewer())).status).toBe(403);
    expect((await call(`/startups/${startup.id}/twin-investors`)).status).toBe(200);
    expect(query).not.toHaveBeenCalled();
  });

  it("starts manual killer indicators, caches reads, updates queries and strips secrets", async () => {
    const path = `/startups/${startup.id}/watch`;
    expect((await call(path, founder(), "POST", { indicators: [indicator()] })).status).toBe(200);
    await call(path, founder(), "POST", { indicators: [indicator()] });
    expect(sdk.monitors.create).toHaveBeenCalledTimes(1);
    await call(path, founder(), "POST", { indicators: [{ ...indicator(), indicator: "updated indicator" }] });
    expect(sdk.monitors.update).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(await (await call(path)).json())).not.toContain(secret);
    expect((await call(path, viewer())).status).toBe(403);
    expect((await call(path, viewer(), "POST", { indicators: [indicator()] })).status).toBe(403);
    expect((await call(path, founder(), "POST", { indicators: [{ ...indicator(), indicator: "" }] })).status).toBe(400);
    expect((await (await call(`${path}/trigger`, founder(), "POST")).json()).triggered).toBe(1);
    expect((await (await call(`${path}/trigger`, founder(), "POST")).json()).triggered).toBe(0);
  });

  it("checkpoints partial monitor creation, serializes parallel creates and uses a fresh generation after deletion", async () => {
    sdk.monitors.create.mockImplementationOnce(async () => ({ id: "mon_saved", webhook: { secret } })).mockRejectedValueOnce(new Error("temporary"));
    await expect(watch.watch(startup.id, [indicator("A"), indicator("B")])).rejects.toThrow("temporary");
    expect(watch.snapshot(startup.id).monitors).toHaveLength(1);
    await Promise.all([watch.watch(startup.id, [indicator("A"), indicator("B")]), watch.watch(startup.id, [indicator("A"), indicator("B")])]);
    expect(sdk.monitors.create).toHaveBeenCalledTimes(3);
    const oldKey = (sdk.monitors.create.mock.calls[0]![0] as { idempotencyKey: string }).idempotencyKey;
    await watch.unwatch(startup.id);
    await watch.watch(startup.id, [indicator("A")]);
    expect((sdk.monitors.create.mock.calls.at(-1)![0] as { idempotencyKey: string }).idempotencyKey).not.toBe(oldKey);
  });

  it("paginates killer results, persists deduplication through restart and records poll errors", async () => {
    const [monitor] = await watch.watch(startup.id, [indicator()]);
    sdk.results.set(monitor!.monitorId, Array.from({ length: 60 }, (_, i) => result(60 - i)));
    expect(await watch.pollOnce()).toBe(60);
    expect(watch.snapshot(startup.id).signals).toHaveLength(60);
    const restarted = new KillerWatch("test", store, undefined, sdk.sdk);
    expect(await restarted.pollOnce()).toBe(0);
    sdk.monitors.results.mockRejectedValueOnce(new Error("temporary"));
    expect(await restarted.pollOnce()).toBe(0);
    expect(restarted.snapshot(startup.id).error).toBeTruthy();
    await restarted.pollOnce();
    expect(restarted.snapshot(startup.id).error).toBeNull();
  });

  it("retains successful triggers when a later monitor fails, and serializes the monitor limit", async () => {
    await watch.watch(startup.id, [indicator("A"), indicator("B")]);
    sdk.monitors.trigger.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("temporary"));
    await expect(watch.triggerAll(startup.id)).rejects.toThrow("temporary");
    expect(await watch.triggerAll(startup.id)).toBe(1);
    expect(sdk.monitors.trigger).toHaveBeenCalledTimes(3);
    await expect(watch.watch(startup.id, Array.from({ length: 13 }, (_, i) => indicator(`Ghost ${i}`)))).rejects.toThrow("At most 12");
    expect(sdk.monitors.create).toHaveBeenCalledTimes(2);
  });

  it("continues polling healthy monitors without clearing an earlier monitor's error", async () => {
    const monitors = await watch.watch(startup.id, [indicator("A"), indicator("B")]);
    sdk.monitors.results.mockRejectedValueOnce(new Error("temporary"));
    sdk.results.set(monitors[1]!.monitorId, [result(2)]);
    expect(await watch.pollOnce()).toBe(1);
    expect(watch.snapshot(startup.id).error).toBeTruthy();
  });

  it("verifies webhooks and deduplicates replayed deliveries and polling of the same article", async () => {
    const [monitor] = await watch.watch(startup.id, [indicator()]);
    const r = result(1);
    const event = { type: "monitor.result.found", data: { monitor_id: monitor!.monitorId, result: { url: r.url, title: r.title, summary: r.summary, importance: 4 } } };
    const first = signed(event), retry = signed(event, "different_delivery");
    expect(await watch.handleDelivery(startup.id, first.raw, new Headers())).toBe(false);
    expect(await watch.handleDelivery(startup.id, first.raw, first.headers)).toBe(true);
    expect(await watch.handleDelivery(startup.id, retry.raw, retry.headers)).toBe(true);
    sdk.results.set(monitor!.monitorId, [r]);
    expect(await watch.pollOnce()).toBe(0);
    expect(watch.snapshot(startup.id).signals).toHaveLength(1);
    const lifecycle = signed({ type: "monitor.created", data: { monitor_id: monitor!.monitorId } });
    await watch.handleDelivery(startup.id, lifecycle.raw, lifecycle.headers);
    expect(watch.snapshot(startup.id).signals).toHaveLength(1);
  });

  function fundRun(monitorId: string, id = "run_1", name = "Nordic Fund II"): MonitorRun {
    const quote = `${name} launches a new digital health seed fund`;
    return { id, monitorId, status: "completed", output: { structured: { funds: [{ fund: name, focus: "Digital health", size: "40M EUR", url: "https://news.example/fund", quote }] }, error: null },
      results: [{ url: "https://news.example/fund", title: quote, summary: quote, text: quote }],
    } as MonitorRun;
  }

  it("extracts sourced new funds from completed runs, deduplicates globally and survives restart", async () => {
    const [monitor] = await watch.funds.watch(startup.id);
    expect((sdk.monitors.create.mock.calls[0]![0] as { search: { contentText: boolean } }).search.contentText).toBe(true);
    expect(watch.funds.ingest(startup.id, monitor!.monitorId, fundRun(monitor!.monitorId))).toBe(1);
    expect(watch.funds.ingest(startup.id, monitor!.monitorId, fundRun(monitor!.monitorId))).toBe(0);
    const [second] = await watch.funds.watch(other.id);
    expect(watch.funds.ingest(other.id, second!.monitorId, fundRun(second!.monitorId, "run_2"))).toBe(0);
    expect(new KillerWatch("test", store, undefined, sdk.sdk).funds.list()).toHaveLength(1);
    const saved = watch.funds.list()[0]!;
    expect(saved).toMatchObject({ fund: "Nordic Fund II", matchedStartupIds: expect.arrayContaining([startup.id, other.id]) });
    expect(saved.evidence[0]!.quote).toContain("launches");
    expect(store.listEvents().filter((e) => e.type === "new_fund")).toHaveLength(1);
  });

  it.each(["invented_quote", "unretrieved_source", "unsafe_url", "unrelated_sector", "wrong_monitor"])("rejects %s fund extraction", async (kind) => {
    const [monitor] = await watch.funds.watch(startup.id);
    const run = fundRun(monitor!.monitorId);
    const row = (run.output!.structured as { funds: Record<string, string>[] }).funds[0]!;
    if (kind === "invented_quote") row.quote = "An invented claim not in any retrieved page";
    if (kind === "unretrieved_source") row.url = "https://unretrieved.example/fund";
    if (kind === "unsafe_url") row.url = "javascript:bad";
    if (kind === "unrelated_sector") row.focus = "Fintech";
    if (kind === "wrong_monitor") run.monitorId = "someone_else";
    expect(watch.funds.ingest(startup.id, monitor!.monitorId, run)).toBe(0);
    expect(watch.funds.list()).toEqual([]);
  });

  it("does not skip an older queued fund run that completes later", async () => {
    const [monitor] = await watch.funds.watch(startup.id);
    const old = fundRun(monitor!.monitorId, "old_run", "Nordic Fund II");
    sdk.runs.set(monitor!.monitorId, [fundRun(monitor!.monitorId, "new_run", "Nordic Fund III"), { ...old, status: "queued" }]);
    expect(await watch.funds.pollOnce()).toBe(1);
    sdk.runs.get(monitor!.monitorId)![1] = old;
    expect(await watch.funds.pollOnce()).toBe(1);
    expect(await watch.funds.pollOnce()).toBe(0);
    expect(watch.funds.list()).toHaveLength(2);
  });

  it("verifies signed fund runs and deduplicates push and pull delivery", async () => {
    const [monitor] = await watch.funds.watch(startup.id);
    const run = fundRun(monitor!.monitorId);
    const payload = { type: "monitor.run.completed", data: { monitor_id: monitor!.monitorId, run: { id: run.id, monitor_id: run.monitorId, status: run.status, output: run.output, results: run.results } } };
    const event = signed(payload);
    expect(await watch.funds.handleDelivery(startup.id, event.raw, new Headers())).toBe(false);
    expect(await watch.funds.handleDelivery(startup.id, event.raw, event.headers)).toBe(true);
    expect(watch.funds.list()).toHaveLength(1);
    sdk.runs.set(monitor!.monitorId, [run]);
    expect(await watch.funds.pollOnce()).toBe(0);
    expect(store.listEvents().filter((e) => e.type === "new_fund")).toHaveLength(1);
    expect(watch.funds.list()[0]!.size).toBeNull(); // amount absent from the source
  });

  it("delivers new funds over SSE with private startup associations removed", async () => {
    const [monitor] = await watch.funds.watch(startup.id);
    const response = await api.app.request(`/api/events/stream?actor=${encodeURIComponent(viewer())}`);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    try {
      expect(decoder.decode((await reader.read()).value)).toContain(": heartbeat");
      watch.funds.ingest(startup.id, monitor!.monitorId, fundRun(monitor!.monitorId));
      const event = decoder.decode((await reader.read()).value);
      expect(event).toContain("event: new_fund");
      expect(event).toContain("Nordic Fund II");
      expect(event).not.toContain(startup.id);
      expect(event).not.toContain(other.id);
    } finally { await reader.cancel(); }
  });

  it("exposes cached new funds and global events without leaking hidden startup associations", async () => {
    const [monitor] = await watch.funds.watch(startup.id);
    watch.funds.ingest(startup.id, monitor!.monitorId, fundRun(monitor!.monitorId));
    const own = await (await call("/funds/new")).json();
    expect(own[0].matchedStartupIds).toEqual([startup.id]);
    expect((await (await call("/funds/new", viewer())).json())[0].matchedStartupIds).toEqual([]);
    const events = await (await call("/events", viewer())).json();
    expect(events.find((e: { type: string }) => e.type === "new_fund").payload.matchedStartupIds).toEqual([]);
    api = rebuild(false); // a configured key is not needed to read the cache
    expect((await (await call("/funds/new")).json())).toHaveLength(1);
    expect((await call(`/startups/${startup.id}/funds/watch`, viewer(), "POST")).status).toBe(403);
  });

  it("preserves privacy after the teammate's research/launch route extraction", async () => {
    for (const suffix of ["curves", "compare"]) expect((await call(`/startups/${startup.id}/${suffix}`, viewer())).status).toBe(403);
    const job = api.jobs.start("research", startup.id, [], async () => undefined);
    await api.jobs.wait(job.id);
    expect((await call(`/jobs/${job.id}`, viewer())).status).toBe(403);
    expect((await call(`/jobs/${job.id}`, `founder:${other.id}`)).status).toBe(403);
    expect((await call(`/jobs/${job.id}`)).status).toBe(200);
    expect((await call("/backtests", viewer(), "POST", {})).status).toBe(403);
    expect((await call(`/startups/${startup.id}/research/run`, viewer(), "POST", {})).status).toBe(403);
    expect((await call(`/startups/${startup.id}/launch/plan`, founder(), "POST", { positioning: "Edited", tiers: [{ name: "Starter", price: 900, billing: "monthly", description: "Demo" }] })).status).toBe(200);
  });
});
