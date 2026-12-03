import { mkdtempSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { EARLY_STAGE_TRANCHES, payoutFor, type DealTerms } from "../../src/domain/deal.js";
import { createApp } from "../../src/http/app.js";
import { Store, type Startup } from "../../src/store.js";
import { FakeCreem, paidEvent } from "./fakes.js";

/**
 * A milestone cheque's investors are paid from sales only once money is unlocked:
 * no CREEM split before the first tranche, and sales before the split never count.
 */
describe("milestone cheque split", () => {
  let creem: FakeCreem;
  let store: Store;
  let api: ReturnType<typeof createApp>;
  let startup: Startup;
  let investor: { id: string; name: string; storeId: string };
  let sales = 0;

  const cheque = (): DealTerms => ({ amount: 0, sharePct: 8, capMultiple: 1.25, tranches: EARLY_STAGE_TRANCHES.map((t) => ({ ...t, unlockedAt: null })) });
  const open = () => api.dealmaker.open(startup, cheque(), [{ investor, weight: 1 }]);
  const deal = () => store.listDeals(startup.id)[0]!;
  const events = (type: string) => store.listEvents().filter((e) => e.type === type);
  /** One more paying customer (the fake counts one customer per sale). */
  const sell = async (amount = 1200) => {
    sales++;
    creem.sell(startup.creemApiKey, amount);
    creem.queued.set(startup.creemApiKey, [{ id: `evt_${sales}`, body: paidEvent(`evt_${sales}`, `tran_${sales}`, amount) }]);
    await api.watcher.pollOnce();
  };

  beforeEach(async () => {
    creem = new FakeCreem();
    store = new Store(openDb(":memory:"));
    sales = 0;
    let n = 0;
    api = createApp({
      store,
      creem,
      keenable: new KeenableClient(undefined, (() => Promise.reject(new Error("offline"))) as typeof fetch),
      llm: null,
      creemMode: "test",
      newSandbox: async () => ({ apiKey: `key_${++n}`, storeId: `sto_${n}`, claimToken: "", claimUrl: "", expiresAt: "" }),
    });
    const post = async (path: string, body: unknown) => (await api.app.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<{ id: string; name: string; creemStoreId: string }>;
    startup = store.getStartup((await post("/api/startups", { name: "Studiolo", oneLiner: "x", sector: "AI", country: "IT" })).id)!;
    const inv = await post("/api/investors", { name: "Angel", thesis: {} });
    investor = { id: inv.id, name: inv.name, storeId: inv.creemStoreId };
  });

  it("opens without a split and pays nobody until the first tranche unlocks", async () => {
    await open();
    expect(deal()).toMatchObject({ splitId: null, splitStartedAt: null, status: "active" });
    expect(creem.splits.size).toBe(0);

    await sell();
    await sell();
    expect(events("split_payout")).toHaveLength(0);
    expect(deal().recipients[0]!.received).toBe(0);
    expect(deal().status).toBe("active");

    // The third paying customer unlocks €5,000: the split starts now. That sale itself was made before it.
    await sell();
    expect(creem.splits.size).toBe(1);
    expect(deal().splitId).not.toBeNull();
    expect(events("tranche_unlocked")).toHaveLength(1);
    expect(events("split_started")).toHaveLength(1);
    expect(events("split_payout")).toHaveLength(0);

    // From the next sale on, the investor is paid, against a cap on the unlocked €5,000 only.
    await sell(10000);
    expect(events("split_payout")).toHaveLength(1);
    expect(deal().recipients[0]!.received).toBe(payoutFor({ amountPaid: 10000, taxAmount: 0 }, 8));
    expect(api.dealmaker.summary(deal()).repayment).toMatchObject({ cap: 625000, capReached: false });
  });

  it("starts the split at once when a milestone is already reached", async () => {
    for (let i = 0; i < 3; i++) await sell();
    await open();
    expect(deal().splitId).not.toBeNull();
    expect(deal().splitStartedAt).not.toBeNull();
    expect(events("deal_opened").at(-1)!.payload).toMatchObject({ splitId: deal().splitId });
    expect(events("tranche_unlocked")).toHaveLength(1);
    await sell(10000);
    expect(events("split_payout")).toHaveLength(1);
  });

  it("retries creating the split when CREEM fails at the unlock", async () => {
    await open();
    await sell();
    await sell();
    creem.failNext("createSplit");
    await sell();
    expect(deal().splitId).toBeNull();
    expect(creem.queued.get(startup.creemApiKey)).toHaveLength(1); // not acknowledged: CREEM sends it again

    await api.watcher.pollOnce();
    expect(deal().splitId).not.toBeNull();
    expect(creem.splits.size).toBe(1);
    expect(events("split_started")).toHaveLength(1);
    expect(events("split_payout")).toHaveLength(0);
  });

  it("refuses an unsplittable cheque before anything is created", async () => {
    const terms = { ...cheque(), sharePct: 8.5 };
    await expect(api.dealmaker.open(startup, terms, [{ investor, weight: 1 }])).rejects.toThrow(/whole percentages/);
    expect(store.listDeals(startup.id)).toEqual([]);
  });
});

describe("databases from before milestone cheques", () => {
  it("gain the split start time: every deal with a split started paying when it opened", () => {
    const path = join(mkdtempSync(join(tmpdir(), "sd-")), "app.db");
    const old = new DatabaseSync(path);
    old.exec(`
      CREATE TABLE startups (id TEXT PRIMARY KEY, name TEXT NOT NULL, one_liner TEXT NOT NULL, sector TEXT NOT NULL, country TEXT NOT NULL, creem_store_id TEXT NOT NULL, creem_api_key TEXT NOT NULL, webhook_id TEXT, webhook_secret TEXT, created_at INTEGER NOT NULL);
      CREATE TABLE deals (id TEXT PRIMARY KEY, startup_id TEXT NOT NULL REFERENCES startups(id), terms TEXT NOT NULL, split_id TEXT, status TEXT NOT NULL, created_at INTEGER NOT NULL);
      INSERT INTO startups VALUES ('s1', 'X', 'x', 'AI', 'IT', 'sto', 'key', NULL, NULL, 1);
      INSERT INTO deals VALUES ('d1', 's1', '{"amount":1000,"sharePct":8,"capMultiple":1.2}', 'split_1', 'active', 1700000000000);
    `);
    old.close();
    const store = new Store(openDb(path));
    expect(store.listDeals("s1")[0]).toMatchObject({ splitId: "split_1", splitStartedAt: 1700000000000 });
  });
});
