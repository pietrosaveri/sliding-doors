import { describe, expect, it } from "vitest";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { proposeTerms, riskFromWhyNow, type RiskVerdict } from "../../src/domain/deal.js";
import { computeTraction } from "../../src/domain/traction.js";
import { createApp } from "../../src/http/app.js";
import { Store } from "../../src/store.js";
import { FakeCreem } from "./fakes.js";

/** B04: risk we can't back with sources is never priced as low. */

const v = (verdict: RiskVerdict["verdict"], insufficientEvidence = verdict === "unclear"): RiskVerdict => ({ verdict, insufficientEvidence });

describe("risk from Why-now verdicts", () => {
  it("prices no verdicts, or only inconclusive ones, as high", () => {
    expect(riskFromWhyNow(null)).toBe("high");
    expect(riskFromWhyNow([])).toBe("high");
    expect(riskFromWhyNow([v("unclear"), v("unclear"), v("unclear")])).toBe("high");
  });

  it("gives low only when every killer is verifiably gone", () => {
    expect(riskFromWhyNow([v("gone"), v("gone")])).toBe("low");
    expect(riskFromWhyNow([v("gone"), v("weaker")])).toBe("medium");
  });

  it("counts unsupported verdicts against the startup, like a killer still alive", () => {
    expect(riskFromWhyNow([v("unclear"), v("gone"), v("gone")])).toBe("medium");
    expect(riskFromWhyNow([v("unclear"), v("unclear"), v("gone")])).toBe("high");
    expect(riskFromWhyNow([v("still_alive"), v("gone"), v("gone")])).toBe("medium");
    expect(riskFromWhyNow([v("still_alive"), v("gone")])).toBe("high");
  });

  it("never trusts a conclusion flagged as lacking evidence, nor treats it as supported", () => {
    // Malformed or legacy data: a "gone" without grounded quotes on both sides.
    expect(riskFromWhyNow([v("gone", true)])).toBe("high");
    expect(riskFromWhyNow([v("gone", true), v("gone"), v("gone")])).toBe("medium");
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
    store.saveTraction(id, computeTraction({ currency: "EUR", monthlyRecurringRevenue: 10000, netMonthlyRecurringRevenue: 10000, activeSubscriptions: 10, totalCustomers: 10, totalRevenue: 30000, periods: [] }));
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
    store.saveTraction(id, computeTraction({ currency: "EUR", monthlyRecurringRevenue: 10000, netMonthlyRecurringRevenue: 10000, activeSubscriptions: 10, totalCustomers: 10, totalRevenue: 30000, periods: [] }));
    const offer = async (verdicts: RiskVerdict[]) => {
      store.saveResearch(id, "why_now", verdicts);
      return (await (await app.request(`/api/startups/${id}/offer`, { method: "POST" })).json()) as { risk: string; terms: unknown };
    };
    return { offer };
  };

  it("proposes the high-risk terms when every verdict is inconclusive", async () => {
    const { offer } = await setup();
    expect(await offer([v("unclear"), v("unclear")])).toMatchObject({ risk: "high", terms: proposeTerms(10000, "high") });
  });

  it("proposes the low-risk terms only when every killer is gone", async () => {
    const { offer } = await setup();
    expect(await offer([v("gone"), v("gone")])).toMatchObject({ risk: "low", terms: proposeTerms(10000, "low") });
    expect(await offer([v("gone"), v("unclear")])).toMatchObject({ risk: "high", terms: proposeTerms(10000, "high") });
  });
});
