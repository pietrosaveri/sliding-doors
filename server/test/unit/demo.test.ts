import { beforeEach, describe, expect, it } from "vitest";
import type { LaunchedTier } from "../../src/agents/launcher.js";
import { KeenableClient } from "../../src/clients/keenable.js";
import { BrowserMissingError, type Buyer } from "../../src/clients/test-card.js";
import { openDb } from "../../src/db.js";
import { createApp } from "../../src/http/app.js";
import { Store } from "../../src/store.js";
import { FakeCreem, paidEvent } from "./fakes.js";

/** X6: the demo endpoints the UI needs, and conflicts answered with 409 instead of 500. */

const tier = (name: string, price: number, productId: string): LaunchedTier => ({ name, price, billing: "monthly", description: "", rationale: "", evidence: [], productId, checkoutUrl: "" });
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("demo endpoints", () => {
  let creem: FakeCreem;
  let store: Store;
  let api: ReturnType<typeof createApp>;
  let purchases: { url: string; buyer?: Buyer }[];
  let purchaseResult: () => Promise<void>;
  let sandboxes = 0;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await api.app.request(path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  const events = (type: string) => store.listEvents().filter((e) => e.type === type);
  const newStartup = async (name = "Seizury Diary") => (await call("POST", "/api/startups", { name, oneLiner: "x", sector: "Digital health", country: "FI" })).json as { id: string; codename: string };
  const newInvestor = async (name: string, thesis = {}) => (await call("POST", "/api/investors", { name, thesis })).json as { id: string };
  const sell = async (startupId: string, tx: string, amount: number) => {
    const apiKey = store.getStartup(startupId)!.creemApiKey;
    creem.sell(apiKey, amount);
    creem.queued.set(apiKey, [{ id: `evt_${tx}`, body: paidEvent(`evt_${tx}`, tx, amount) }]);
    await api.watcher.pollOnce();
  };

  beforeEach(() => {
    creem = new FakeCreem();
    store = new Store(openDb(":memory:"));
    purchases = [];
    purchaseResult = async () => {};
    sandboxes = 0;
    api = createApp({
      store,
      creem,
      keenable: new KeenableClient(undefined, (() => Promise.reject(new Error("offline"))) as typeof fetch),
      llm: null,
      creemMode: "test",
      newSandbox: async () => ({ apiKey: `key_${++sandboxes}`, storeId: `sto_${sandboxes}`, claimToken: "", claimUrl: "", expiresAt: "" }),
      purchase: async (url, buyer) => {
        purchases.push({ url, buyer });
        return purchaseResult();
      },
    });
  });

  describe("POST /startups/:id/demo-sale", () => {
    it("needs launched products", async () => {
      const s = await newStartup();
      const res = await call("POST", `/api/startups/${s.id}/demo-sale`);
      expect(res.status).toBe(409);
      expect(res.json.error).toMatch(/Launch the store first/);
    });

    it("pays the cheapest tier in the background and answers 202 at once", async () => {
      const s = await newStartup();
      store.saveResearch(s.id, "launched", [tier("Family", 1900, "prod_family"), tier("Plus", 900, "prod_plus")]);
      const res = await call("POST", `/api/startups/${s.id}/demo-sale`);
      expect(res.status).toBe(202);
      expect(res.json).toMatchObject({ ok: true, productId: "prod_plus", tier: "Plus", price: 900 });
      await flush();
      expect(purchases).toHaveLength(1);
      expect(purchases[0]!.url).toBe(res.json.checkoutUrl);
      expect(purchases[0]!.buyer?.email).toMatch(/@example\.com$/);
    });

    it("pays the tier asked for, and refuses a product the startup doesn't sell", async () => {
      const s = await newStartup();
      store.saveResearch(s.id, "launched", [tier("Family", 1900, "prod_family"), tier("Plus", 900, "prod_plus")]);
      expect((await call("POST", `/api/startups/${s.id}/demo-sale`, { productId: "prod_family" })).json.productId).toBe("prod_family");
      expect((await call("POST", `/api/startups/${s.id}/demo-sale`, { productId: "prod_other" })).status).toBe(404);
    });

    it("refuses a second sale while one is being paid, then allows the next", async () => {
      const s = await newStartup();
      store.saveResearch(s.id, "launched", [tier("Plus", 900, "prod_plus")]);
      let finish!: () => void;
      purchaseResult = () => new Promise<void>((r) => (finish = r));
      expect((await call("POST", `/api/startups/${s.id}/demo-sale`)).status).toBe(202);
      expect((await call("POST", `/api/startups/${s.id}/demo-sale`)).status).toBe(409);
      finish();
      await flush();
      purchaseResult = async () => {};
      expect((await call("POST", `/api/startups/${s.id}/demo-sale`)).status).toBe(202);
    });

    it("reports a failed payment as a demo_sale_failed event, flagging a missing browser", async () => {
      const s = await newStartup();
      store.saveResearch(s.id, "launched", [tier("Plus", 900, "prod_plus")]);
      purchaseResult = () => Promise.reject(new BrowserMissingError());
      await call("POST", `/api/startups/${s.id}/demo-sale`);
      await flush();
      const [failed] = events("demo_sale_failed");
      expect(failed?.startupId).toBe(s.id);
      expect(failed?.payload).toMatchObject({ productId: "prod_plus", browserMissing: true });
      expect((failed?.payload as { error: string }).error).toMatch(/npx playwright install chromium/);
    });
  });

  describe("GET /investors/:id/deals", () => {
    it("lists the investor's positions, anonymous until matched", async () => {
      const s = await newStartup();
      const a = await newInvestor("Angel A");
      const b = await newInvestor("Angel B");
      await call("POST", `/api/startups/${s.id}/deals`, {
        terms: { amount: 1000, sharePct: 8, capMultiple: 1.2 },
        participants: [{ investorId: a.id, weight: 0.75 }, { investorId: b.id, weight: 0.25 }],
        requireMatch: false,
      });
      await sell(s.id, "tran_1", 10000);

      const [position] = (await call("GET", `/api/investors/${a.id}/deals`)).json;
      expect(position).toMatchObject({ startupId: s.id, codename: s.codename, sharePct: 6, invested: 750, cap: 900, status: "active" });
      expect(position.received).toBe(588); // 10000 × 0.98 × 6%
      expect(position.progress).toBeCloseTo(588 / 900);
      expect(position).not.toHaveProperty("name");

      store.saveMatch({ ...store.getMatch(a.id, s.id)!, status: "matched" });
      expect((await call("GET", `/api/investors/${a.id}/deals`)).json[0].name).toBe("Seizury Diary");
      expect((await call("GET", `/api/investors/${b.id}/deals`)).json[0]).toMatchObject({ sharePct: 2, invested: 250 });
      expect((await call("GET", "/api/investors/nobody/deals")).status).toBe(404);
    });
  });

  describe("POST /demo/reset", () => {
    it("removes every startup's splits and deals and keeps investors, products and research", async () => {
      const startups = [await newStartup("A"), await newStartup("B"), await newStartup("C")];
      const angel = await newInvestor("Angel");
      for (const s of startups.slice(0, 2)) {
        store.saveResearch(s.id, "launched", [tier("Plus", 900, `prod_${s.id}`)]);
        await call("POST", `/api/startups/${s.id}/deals`, { terms: { amount: 1000, sharePct: 8, capMultiple: 1.2 }, participants: [{ investorId: angel.id, weight: 1 }], requireMatch: false });
      }
      expect(creem.splits.size).toBe(2);

      const res = await call("POST", "/api/demo/reset");
      expect(res.json).toEqual({ deletedSplits: 2, startups: 3 });
      expect(creem.splits.size).toBe(0);
      for (const s of startups) expect(store.listDeals(s.id)).toEqual([]);
      expect(store.listTicketsForInvestor(angel.id)).toEqual([]);
      expect(store.listInvestors()).toHaveLength(1);
      expect(store.getResearch(startups[0]!.id, "launched")).not.toBeNull();
      expect(events("demo_reset")).toHaveLength(3);
    });
  });

  describe("split health check", () => {
    it("flags a split the startup deleted, and keeps checking others when CREEM fails for one", async () => {
      const a = await newStartup("A");
      const b = await newStartup("B");
      const angel = await newInvestor("Angel");
      const open = async (id: string) =>
        (await call("POST", `/api/startups/${id}/deals`, { terms: { amount: 1000, sharePct: 8, capMultiple: 1.2 }, participants: [{ investorId: angel.id, weight: 1 }], requireMatch: false })).json;
      await open(a.id);
      const dealB = await open(b.id);
      creem.splits.delete(dealB.splitId);

      creem.failNext("splitExists"); // A's check fails this minute
      expect(await api.dealmaker.verifyAllSplits()).toBe(1);
      expect(store.listDeals(b.id)[0]!.status).toBe("split_missing");
      expect(store.listDeals(a.id)[0]!.status).toBe("active");
      expect(events("split_missing")).toHaveLength(1);
    });
  });

  describe("who may call them (B02 roles)", () => {
    it("lets only the startup's founder fire its demo sale, and only the investor read their positions", async () => {
      const s = await newStartup();
      const other = await newStartup("Other");
      const a = await newInvestor("Angel A");
      const b = await newInvestor("Angel B");
      store.saveResearch(s.id, "launched", [tier("Plus", 900, "prod_plus")]);
      const as = (actor: string, method: string, path: string) => api.app.request(path, { method, headers: { "X-Actor": actor } });

      expect((await as(`investor:${a.id}`, "POST", `/api/startups/${s.id}/demo-sale`)).status).toBe(403);
      expect((await as(`founder:${other.id}`, "POST", `/api/startups/${s.id}/demo-sale`)).status).toBe(403);
      expect((await as(`founder:${s.id}`, "POST", `/api/startups/${s.id}/demo-sale`)).status).toBe(202);

      expect((await as(`investor:${b.id}`, "GET", `/api/investors/${a.id}/deals`)).status).toBe(403);
      expect((await as(`investor:${a.id}`, "GET", `/api/investors/${a.id}/deals`)).status).toBe(200);
    });
  });

  describe("conflicts answer 409", () => {
    it("for an intro to a startup outside the thesis, or with no traction yet", async () => {
      const s = await newStartup();
      const picky = await newInvestor("Picky", { minMrr: 1_000_000 });
      expect((await call("POST", `/api/investors/${picky.id}/intro`, { startupId: s.id })).status).toBe(409); // no traction yet
      await sell(s.id, "tran_1", 900);
      const res = await call("POST", `/api/investors/${picky.id}/intro`, { startupId: s.id });
      expect(res.status).toBe(409);
      expect(res.json.error).toMatch(/doesn't match the investor's thesis/);
    });

    it("for an answer with no pending intro, and for a second active deal", async () => {
      const s = await newStartup();
      const angel = await newInvestor("Angel");
      await sell(s.id, "tran_1", 900);
      expect((await call("POST", `/api/startups/${s.id}/intro/respond`, { investorId: angel.id, accept: true })).status).toBe(409);
      const deal = { terms: { amount: 1000, sharePct: 8, capMultiple: 1.2 }, participants: [{ investorId: angel.id, weight: 1 }], requireMatch: false };
      expect((await call("POST", `/api/startups/${s.id}/deals`, deal)).status).toBe(201);
      const second = await call("POST", `/api/startups/${s.id}/deals`, deal);
      expect(second.status).toBe(409);
      expect(second.json.error).toMatch(/already has an active deal/);
    });
  });
});
