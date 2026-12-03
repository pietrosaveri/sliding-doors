import { describe, expect, it } from "vitest";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { DealValidationError, splitRecipients, type Participation } from "../../src/domain/deal.js";
import { createApp } from "../../src/http/app.js";
import { Store } from "../../src/store.js";
import { FakeCreem } from "./fakes.js";

/**
 * B05: the investors' split always adds up to the agreed share, in the whole
 * percentages CREEM accepts; anything that can't be done is refused, not changed.
 */

const investor = (n: number) => ({ id: `i${n}`, name: `Angel ${n}`, storeId: `sto_${n}` });
const syndicate = (...weights: number[]): Participation[] => weights.map((weight, i) => ({ investor: investor(i + 1), weight }));
const terms = (sharePct: number) => ({ amount: 100000, sharePct, capMultiple: 1.2 });
const shares = (sharePct: number, p: Participation[], platform?: { storeId: string; sharePct: number }) => splitRecipients(terms(sharePct), p, platform).map((r) => r.amount);
const investorTotal = (sharePct: number, p: Participation[]) => shares(sharePct, p).reduce((s, a) => s + a, 0);

describe("splitting the agreed share", () => {
  it("refuses a 6% deal across nine investors instead of inflating it to 9%", () => {
    const nine = syndicate(...Array(9).fill(1 / 9));
    expect(() => shares(6, nine)).toThrow(DealValidationError);
    expect(() => shares(6, nine)).toThrow(/at least 9%/);
    expect(shares(9, nine)).toEqual(Array(9).fill(1));
  });

  it("keeps the investors' total exact when shares don't divide evenly", () => {
    expect(shares(8, syndicate(1 / 3, 1 / 3, 1 / 3))).toEqual([3, 3, 2]);
    expect(shares(8, syndicate(0.5, 0.3, 0.2))).toEqual([4, 2, 2]); // 4, 2.4, 1.6
    expect(shares(10, syndicate(0.45, 0.35, 0.2))).toEqual([5, 3, 2]); // 4.5, 3.5, 2: the bigger stake wins the tie
    for (const [s, w] of [[7, [0.6, 0.4]], [13, [0.25, 0.25, 0.5]], [50, [0.11, 0.29, 0.6]], [9, Array(9).fill(1 / 9)]] as const) {
      expect(investorTotal(s, syndicate(...w))).toBe(s);
    }
  });

  it("names the investor whose stake is too small for 1%, and says what weight would work", () => {
    expect(() => shares(8, syndicate(0.9, 0.05, 0.05))).toThrow(/Angel \d would get 0.4% of sales.*weight of at least 0.125/);
  });

  it("keeps the platform cut separate, on top of the investors' share", () => {
    const r = splitRecipients(terms(8), syndicate(0.5, 0.5), { storeId: "sto_platform", sharePct: 1 });
    expect(r).toEqual([
      { storeId: "sto_1", amount: 4 },
      { storeId: "sto_2", amount: 4 },
      { storeId: "sto_platform", amount: 1 },
    ]);
  });

  it("refuses fractional percentages, which CREEM rejects", () => {
    expect(() => shares(8.5, syndicate(1))).toThrow(/whole percentages.*8% or 9%/);
    expect(() => shares(8, syndicate(1), { storeId: "sto_platform", sharePct: 1.5 })).toThrow(/platform cut a whole number/);
  });

  it("refuses the same store twice, as an investor or as the platform", () => {
    const twice: Participation[] = [{ investor: investor(1), weight: 0.5 }, { investor: { ...investor(2), storeId: "sto_1" }, weight: 0.5 }];
    expect(() => shares(8, twice)).toThrow(/sto_1 appears twice/);
    expect(() => shares(8, syndicate(1), { storeId: "sto_1", sharePct: 1 })).toThrow(/sto_1 appears twice/);
  });

  it("refuses more recipients than CREEM allows, counting the platform cut", () => {
    expect(() => shares(20, syndicate(...Array(10).fill(0.1)), { storeId: "sto_platform", sharePct: 1 })).toThrow(/at most 10 recipients/);
    expect(investorTotal(20, syndicate(...Array(10).fill(0.1)))).toBe(20);
  });

  it("refuses weights that don't add up and shares over 100%", () => {
    expect(() => shares(8, syndicate(0.6))).toThrow(/add up to 1 \(they add up to 0.6\)/);
    expect(() => shares(99, syndicate(1), { storeId: "sto_platform", sharePct: 2 })).toThrow(/101%/);
  });
});

describe("POST /startups/:id/deals", () => {
  it("answers 400 with the reason, and creates no split, when the agreed share can't be kept", async () => {
    const creem = new FakeCreem();
    const store = new Store(openDb(":memory:"));
    let n = 0;
    const { app } = createApp({
      store,
      creem,
      keenable: new KeenableClient(undefined, (() => Promise.reject(new Error("offline"))) as typeof fetch),
      llm: null,
      creemMode: "test",
      newSandbox: async () => ({ apiKey: `key_${++n}`, storeId: `sto_${n}`, claimToken: "", claimUrl: "", expiresAt: "" }),
    });
    const post = async (path: string, body: unknown) => {
      const res = await app.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: res.status, json: (await res.json()) as any };
    };
    const startup = (await post("/api/startups", { name: "X", oneLiner: "x", sector: "SaaS", country: "FI" })).json;
    const angels = [];
    for (let i = 0; i < 9; i++) angels.push((await post("/api/investors", { name: `Angel ${i}`, thesis: {} })).json);

    const res = await post(`/api/startups/${startup.id}/deals`, {
      terms: { amount: 9000, sharePct: 6, capMultiple: 1.2 },
      participants: angels.map((a) => ({ investorId: a.id, weight: 1 / 9 })),
      requireMatch: false,
    });
    expect(res.status).toBe(400);
    expect(res.json.error).toMatch(/at least 9%/);
    expect(creem.splits.size).toBe(0);
    expect(store.listDeals(startup.id)).toEqual([]);
  });
});
