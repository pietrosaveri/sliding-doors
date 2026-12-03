import { describe, expect, it } from "vitest";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { assessRisk, isMarketCause, proposeTerms, riskFromWhyNow, type RiskVerdict } from "../../src/domain/deal.js";
import { computeTraction } from "../../src/domain/traction.js";
import { createApp } from "../../src/http/app.js";
import { Store } from "../../src/store.js";
import { FakeCreem } from "./fakes.js";

/** B04 and the balanced score: risk we can't back with sources is never priced as low. */

const v = (verdict: RiskVerdict["verdict"], insufficientEvidence = verdict === "unclear"): RiskVerdict => ({ verdict, insufficientEvidence });

describe("risk from the research (balanced score)", () => {
  const m = (verdict: RiskVerdict["verdict"], category = "nobody_pays", insufficientEvidence = verdict === "unclear"): RiskVerdict => ({ verdict, category, insufficientEvidence });

  it("prices no sourced signal as high (B04: unknown is never low)", () => {
    expect(riskFromWhyNow(null)).toBe("high");
    expect(riskFromWhyNow([])).toBe("high");
    expect(riskFromWhyNow([v("unclear"), v("unclear"), v("unclear")])).toBe("high");
    expect(assessRisk([v("unclear")]).reasons[0]).toMatch(/No sourced signal/);
  });

  it("weighs red (a market cause still alive) against green (gone, weaker, surviving twins)", () => {
    expect(riskFromWhyNow([v("gone"), v("gone")])).toBe("low");
    expect(riskFromWhyNow([v("gone"), v("weaker")])).toBe("low"); // +1.5
    expect(riskFromWhyNow([v("weaker")])).toBe("medium"); // +0.5
    expect(riskFromWhyNow([v("still_alive"), v("gone")])).toBe("medium"); // 0
    expect(riskFromWhyNow([v("still_alive"), v("still_alive"), v("weaker")])).toBe("high"); // −1.5
    expect(riskFromWhyNow([v("still_alive")], 2)).toBe("low"); // two survivors outweigh one live cause
    expect(riskFromWhyNow([], 1)).toBe("low");
    expect(assessRisk([], 5).score).toBe(2); // survivors count at most twice
  });

  it("scores market causes only: a twin's own team or money problems are lessons", () => {
    expect(riskFromWhyNow([m("still_alive", "team"), m("still_alive", "ran_out_of_money")])).toBe("high"); // no market signal → unknown
    expect(riskFromWhyNow([m("still_alive", "team"), m("gone", "regulation")])).toBe("low");
    expect(isMarketCause("technology")).toBe(true);
    expect(isMarketCause("team")).toBe(false);
  });

  it("never trusts a verdict flagged as lacking evidence", () => {
    expect(riskFromWhyNow([v("gone", true)])).toBe("high");
    expect(riskFromWhyNow([v("gone", true), v("still_alive")])).toBe("high");
    // Verdicts cached before B03 have no flag: a definite verdict counts as supported.
    expect(riskFromWhyNow([{ verdict: "gone" }, { verdict: "gone" }])).toBe("low");
  });
});

describe("GET /startups/:id risk", () => {
  it("is the same level /offer uses, for every mix of verdicts, and hidden from investors who can't see the research", async () => {
    const store = new Store(openDb(":memory:"));
    const { app } = createApp({
      store,
      creem: new FakeCreem(),
      keenable: new KeenableClient(undefined, (() => Promise.reject(new Error("offline"))) as typeof fetch),
      llm: null,
      creemMode: "test",
      newSandbox: async () => ({ apiKey: "key_1", storeId: "sto_1", claimToken: "", claimUrl: "", expiresAt: "" }),
    });
    const post = (path: string, body?: unknown) => app.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const { id } = (await (await post("/api/startups", { name: "X", oneLiner: "x", sector: "SaaS", country: "FI" })).json()) as { id: string };
    const investor = (await (await post("/api/investors", { name: "Angel", thesis: {} })).json()) as { id: string };
    store.saveTraction(id, computeTraction({ currency: "EUR", monthlyRecurringRevenue: 1_000_000, netMonthlyRecurringRevenue: 1_000_000, activeSubscriptions: 10, totalCustomers: 10, totalRevenue: 3_000_000, periods: [] }));
    const detail = async (actor?: string) => (await (await app.request(`/api/startups/${id}`, { headers: actor ? { "X-Actor": actor } : {} })).json()) as { risk: string | null };

    expect((await detail()).risk).toBe("high"); // no research yet
    for (const verdicts of [[v("gone"), v("gone")], [v("gone"), v("unclear"), v("unclear")], [v("gone"), v("weaker")], [v("unclear")]]) {
      store.saveResearch(id, "why_now", verdicts);
      const offer = (await (await post(`/api/startups/${id}/offer`)).json()) as { risk: string };
      expect((await detail(`founder:${id}`)).risk).toBe(offer.risk);
    }
    expect((await detail(`investor:${investor.id}`)).risk).toBeNull();
  });
});

describe("POST /startups/:id/offer", () => {
  const setup = async () => {
    const store = new Store(openDb(":memory:"));
    const { app } = createApp({
      store,
      creem: new FakeCreem(),
      keenable: new KeenableClient(undefined, (() => Promise.reject(new Error("offline"))) as typeof fetch),
      llm: null,
      creemMode: "test",
      newSandbox: async () => ({ apiKey: "key_1", storeId: "sto_1", claimToken: "", claimUrl: "", expiresAt: "" }),
    });
    const res = await app.request("/api/startups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "X", oneLiner: "x", sector: "SaaS", country: "FI" }) });
    const { id } = (await res.json()) as { id: string };
    store.saveTraction(id, computeTraction({ currency: "EUR", monthlyRecurringRevenue: 1_000_000, netMonthlyRecurringRevenue: 1_000_000, activeSubscriptions: 10, totalCustomers: 10, totalRevenue: 3_000_000, periods: [] }));
    const offer = async (verdicts: RiskVerdict[]) => {
      store.saveResearch(id, "why_now", verdicts);
      return (await (await app.request(`/api/startups/${id}/offer`, { method: "POST" })).json()) as { risk: string; terms: unknown };
    };
    return { offer };
  };

  it("proposes the high-risk terms when every verdict is inconclusive", async () => {
    const { offer } = await setup();
    expect(await offer([v("unclear"), v("unclear")])).toMatchObject({ risk: "high", terms: proposeTerms(1_000_000, "high") });
  });

  it("proposes terms from the balance of signals, and explains it", async () => {
    const { offer } = await setup();
    expect(await offer([v("gone"), v("gone")])).toMatchObject({ risk: "low", terms: proposeTerms(1_000_000, "low"), assessment: { score: 2, signals: 2 } });
    expect(await offer([v("gone"), v("unclear")])).toMatchObject({ risk: "low" }); // unclear adds nothing either way
    expect(await offer([v("still_alive"), v("weaker")])).toMatchObject({ risk: "medium", terms: proposeTerms(1_000_000, "medium") });
  });
});
