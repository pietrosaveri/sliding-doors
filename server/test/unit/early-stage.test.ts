import { beforeEach, describe, expect, it } from "vitest";
import type { TwinCurves } from "../../src/agents/curves.js";
import { lessonsSummary, verifiedRevenueSummary } from "../../src/agents/launcher.js";
import { monthlyGrowth, project } from "../../src/agents/projection.js";
import { parseProfile } from "../../src/clients/trustmrr.js";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { EARLY_STAGE_MRR, fundedAmount, proposeTerms, repaymentState, unlockTranches } from "../../src/domain/deal.js";
import { eventFor } from "../../src/http/auth.js";
import { createApp } from "../../src/http/app.js";
import { Store } from "../../src/store.js";
import { FakeCreem, paidEvent } from "./fakes.js";
import { readFileSync } from "node:fs";

/** A startup at its beginning: a milestone cheque instead of a deal sized on revenue, and a projection against the twins. */
describe("the milestone cheque", () => {
  it("is offered below the early-stage MRR, with the milestones already reached unlocked", () => {
    const t = proposeTerms(30_000, "medium", { mrr: 30_000, customers: 3 }, 1_000);
    expect(t.amount).toBe(5_000_000);
    expect(t.tranches!.map((x) => [x.milestone.label, x.amount, x.unlockedAt])).toEqual([
      ["3 paying customers", 500_000, 1_000],
      ["€1,000 MRR", 1_500_000, null],
      ["€5,000 MRR", 3_000_000, null],
    ]);
    expect(fundedAmount(t)).toBe(500_000);
    expect(proposeTerms(EARLY_STAGE_MRR, "medium").tranches).toBeUndefined();
  });

  it("counts the cap on the money unlocked, and isn't repaid while nothing is unlocked", () => {
    const locked = proposeTerms(10_000, "medium", { mrr: 10_000, customers: 1 });
    expect(repaymentState(locked, 0)).toMatchObject({ cap: 0, capReached: false, progress: 0 });
    const { terms, unlocked } = unlockTranches(locked, { mrr: 120_000, customers: 3 }, 5);
    expect(unlocked.map((u) => u.milestone.label)).toEqual(["3 paying customers", "€1,000 MRR"]);
    expect(repaymentState(terms, 0).cap).toBe(Math.round(2_000_000 * 1.25));
    expect(unlockTranches(terms, { mrr: 120_000, customers: 3 }).unlocked).toEqual([]);
  });
});

describe("a milestone cheque on the platform", () => {
  let creem: FakeCreem;
  let store: Store;
  let api: ReturnType<typeof createApp>;
  let sandboxes = 0;
  const call = async (method: string, path: string, body?: unknown, actor?: string) => {
    const headers: Record<string, string> = { "Content-Type": "application/json", ...(actor ? { "X-Actor": actor } : {}) };
    const res = await api.app.request(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  const sell = async (startupId: string, tx: string, amount: number) => {
    const apiKey = store.getStartup(startupId)!.creemApiKey;
    creem.sell(apiKey, amount);
    creem.queued.set(apiKey, [{ id: `evt_${tx}`, body: paidEvent(`evt_${tx}`, tx, amount) }]);
    await api.watcher.pollOnce();
  };

  beforeEach(() => {
    creem = new FakeCreem();
    store = new Store(openDb(":memory:"));
    sandboxes = 0;
    api = createApp({
      store,
      creem,
      keenable: new KeenableClient(undefined, (() => Promise.reject(new Error("offline"))) as typeof fetch),
      llm: null,
      creemMode: "test",
      newSandbox: async () => ({ apiKey: `key_${++sandboxes}`, storeId: `sto_${sandboxes}`, claimToken: "", claimUrl: "", expiresAt: "" }),
    });
  });

  it("unlocks a tranche when a sale reaches its milestone, and only the deal's investors see it", async () => {
    const s = (await call("POST", "/api/startups", { name: "Studiolo", oneLiner: "x", sector: "AI", country: "IT" })).json;
    const angel = (await call("POST", "/api/investors", { name: "Navigli Angels", thesis: { minActiveSubscriptions: 1 } })).json;
    const other = (await call("POST", "/api/investors", { name: "Other", thesis: {} })).json;
    await sell(s.id, "tran_1", 9_900);
    const terms = proposeTerms(store.getTraction(s.id)!.mrr, "medium", store.getTraction(s.id)!);
    const deal = (await call("POST", `/api/startups/${s.id}/deals`, { terms, participants: [{ investorId: angel.id, weight: 1 }], requireMatch: false })).json;
    expect(deal.terms.tranches.every((t: { unlockedAt: number | null }) => t.unlockedAt === null)).toBe(true);
    expect(deal.repayment).toMatchObject({ cap: 0, capReached: false });

    // The paidEvent fake counts one customer per sale: the third sale is the milestone.
    await sell(s.id, "tran_2", 9_900);
    expect(store.listEvents().filter((e) => e.type === "tranche_unlocked")).toHaveLength(0);
    await sell(s.id, "tran_3", 9_900);
    const unlocked = store.listEvents().filter((e) => e.type === "tranche_unlocked");
    expect(unlocked.map((e) => (e.payload as { milestone: { label: string } }).milestone.label)).toEqual(["3 paying customers"]);
    const after = store.listDeals(s.id)[0]!;
    expect(fundedAmount(after.terms)).toBe(500_000);
    expect(repaymentState(after.terms, 0).cap).toBe(625_000);

    const event = unlocked[0]!;
    expect(eventFor(store, { role: "investor", id: angel.id }, event)).not.toBeNull();
    expect(eventFor(store, { role: "investor", id: other.id }, event)).toBeNull();
  });

  it("unlocks tranches only from verified traction, whatever the posted terms say", async () => {
    const s = (await call("POST", "/api/startups", { name: "Studiolo", oneLiner: "x", sector: "AI", country: "IT" })).json;
    const angel = (await call("POST", "/api/investors", { name: "Navigli Angels", thesis: { minCustomers: 1 } })).json;
    await sell(s.id, "tran_1", 9_900);
    const claimed = proposeTerms(9_900, "medium", { mrr: 999_999, customers: 99 }, 1);
    expect(claimed.tranches!.every((t) => t.unlockedAt === 1)).toBe(true);
    const deal = (await call("POST", `/api/startups/${s.id}/deals`, { terms: claimed, participants: [{ investorId: angel.id, weight: 1 }], requireMatch: false })).json;
    expect(fundedAmount(deal.terms)).toBe(0);
    expect(store.listEvents().filter((e) => e.type === "tranche_unlocked")).toHaveLength(0);
  });

  it("announces the milestones already reached when the deal opens", async () => {
    const s = (await call("POST", "/api/startups", { name: "Studiolo", oneLiner: "x", sector: "AI", country: "IT" })).json;
    const angel = (await call("POST", "/api/investors", { name: "Navigli Angels", thesis: { minCustomers: 1 } })).json;
    for (const tx of ["tran_1", "tran_2", "tran_3"]) await sell(s.id, tx, 9_900);
    const traction = store.getTraction(s.id)!;
    const deal = (await call("POST", `/api/startups/${s.id}/deals`, { terms: proposeTerms(traction.mrr, "medium", traction), participants: [{ investorId: angel.id, weight: 1 }], requireMatch: false })).json;
    expect(fundedAmount(deal.terms)).toBe(500_000);
    expect(store.listEvents().filter((e) => e.type === "tranche_unlocked").map((e) => (e.payload as { amount: number }).amount)).toEqual([500_000]);
  });
});

describe("the projection", () => {
  const curves: TwinCurves = {
    twins: [
      {
        twin: "Young",
        status: "alive",
        month0: "2026-09-01",
        endMonth: null,
        endTrust: null,
        verifiedRevenue: { source: "TrustMRR", url: "https://trustmrr.com/startup/young", provider: "Creem", allTime: 0, last30Days: 0, mrr: 0, syncedAt: null },
        points: [0, 1, 2, 3].map((m) => ({
          month: m,
          asOf: `2026-${String(9 + m).padStart(2, "0")}-01`,
          teamSize: null,
          openJobs: null,
          minPrice: null,
          currency: null,
          tagline: null,
          revenue: [10_000, 20_000, 40_000, 5_000][m]!,
          revenueCurrency: "USD",
          trust: "verified" as const,
          source: "https://trustmrr.com/startup/young",
        })),
      },
      { twin: "Gone", status: "dead", month0: "2024-01-01", endMonth: 7, endTrust: "estimated", verifiedRevenue: null, points: [] },
    ],
  };

  it("compares our first month with the twins at the same age, and carries our MRR at their growth", () => {
    const traction = { currency: "EUR", mrr: 29_700, activeSubscriptions: 3, customers: 3, totalRevenue: 29_700, growthPct: null, churnPct: 0, series: [{ timestamp: Date.UTC(2026, 11, 1), grossRevenue: 29_700, netRevenue: 29_700 }] };
    const p = project(traction, curves, new Date(Date.UTC(2026, 11, 3)));
    expect(p.ourMonth).toBe(0);
    expect(p.atOurAge).toEqual([{ twin: "Young", status: "alive", month: 0, revenue: 10_000, currency: "USD", provider: "Creem", source: "https://trustmrr.com/startup/young" }]);
    expect(p.following).toEqual({ twin: "Young", ratio: 2.97 });
    // Sep → Nov (December is partial): 10,000 → 40,000 in two months, +100% a month.
    expect(p.scenarios[0]).toMatchObject({ twin: "Young", monthlyGrowthPct: 100, basedOnMonths: 3, trust: "estimated" });
    expect(p.scenarios[0]!.mrrIn[0]).toEqual({ months: 3, mrr: 29_700 * 8 });
    expect(p.endings).toEqual([{ twin: "Gone", status: "dead", endMonth: 7 }]);
  });

  it("has no line to follow before the first sale", () => {
    const p = project(null, curves);
    expect(p).toMatchObject({ ourMonth: null, ourMrr: 0, following: null, atOurAge: [] });
  });

  it("needs three months of revenue for a growth rate", () => {
    expect(monthlyGrowth([0, 100, 200])).toBeNull();
    expect(monthlyGrowth([100, 50, 25])!.rate).toBeCloseTo(-0.5);
  });
});

describe("what the Launcher reads", () => {
  it("summarises verified revenue and lessons in plain lines", () => {
    const md = readFileSync(new URL("../fixtures/trustmrr/ai-suitup.md", import.meta.url), "utf8");
    const line = verifiedRevenueSummary({ "AI SuitUp": parseProfile("ai-suitup", md, "u"), Gone: null });
    expect(line).toContain("AI SuitUp (verified by Stripe; prices: Basic: $27, Professional: $37, Executive: $57): all time $649,455");
    expect(line).toContain("2026-01 $5,427");
    expect(line.split("\n")).toHaveLength(1);
    const lessons = lessonsSummary(
      [{ twin: "GenPic", category: "nobody_pays", explanation: "Nobody bought a portrait.", diedAround: null, evidence: [] }],
      [{ twin: "GenPic", category: "nobody_pays", indicator: "", then: { asOf: "", evidence: [] }, now: { evidence: [] }, verdict: "weaker", explanation: "Teams now pay for headshots.", insufficientEvidence: false }],
    );
    expect(lessons).toBe("- GenPic · nobody_pays: Nobody bought a portrait. (today: weaker; Teams now pay for headshots.)");
  });
});
