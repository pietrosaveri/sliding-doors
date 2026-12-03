import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Keenable, MonitorResult, MonitorRun } from "keenable";
import { KillerWatch } from "../../src/agents/monitors.js";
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
  afterEach(async () => { db.close(); });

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
