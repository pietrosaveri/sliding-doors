import { describe, expect, it } from "vitest";
import { payoutFor, proposeTerms, repaymentState, splitRecipients, SPLIT_FEE } from "../../src/domain/deal.js";
import { groundEvidence } from "../../src/domain/evidence.js";
import { checkThesis, crossedThreshold } from "../../src/domain/thesis.js";
import { churnPct, computeTraction, growthPct } from "../../src/domain/traction.js";

const month = (i: number) => Date.UTC(2026, i, 1);

describe("traction", () => {
  it("measures growth between the last two months with revenue, ignoring empty months before", () => {
    const periods = [
      { timestamp: month(0), grossRevenue: 0, netRevenue: 0 },
      { timestamp: month(1), grossRevenue: 1000, netRevenue: 800 },
      { timestamp: month(2), grossRevenue: 1500, netRevenue: 1200 },
    ];
    expect(growthPct(periods)).toBe(50);
    expect(growthPct(periods.slice(0, 2))).toBeNull();
  });

  it("counts canceled and expired subscriptions as churn", () => {
    expect(churnPct(["active", "active", "canceled", "expired"])).toBe(50);
    expect(churnPct([])).toBeNull();
  });

  it("builds a traction snapshot from CREEM stats", () => {
    const t = computeTraction(
      { currency: "EUR", monthlyRecurringRevenue: 900, netMonthlyRecurringRevenue: 800, activeSubscriptions: 1, totalCustomers: 1, totalRevenue: 900, periods: [] },
      ["active"],
    );
    expect(t).toMatchObject({ mrr: 900, activeSubscriptions: 1, churnPct: 0, growthPct: null });
  });
});

describe("thesis", () => {
  const traction = computeTraction({ currency: "EUR", monthlyRecurringRevenue: 6000, netMonthlyRecurringRevenue: 5000, activeSubscriptions: 12, totalCustomers: 12, totalRevenue: 20000, periods: [] }, ["active"]);
  const startup = { sector: "Digital health", country: "FI", traction };

  it("matches when every set rule holds and explains each rule", () => {
    const check = checkThesis({ sectors: ["digital health"], minMrr: 5000, maxChurnPct: 5 }, startup);
    expect(check.matches).toBe(true);
    expect(check.reasons.map((r) => r.rule)).toEqual(["sector", "mrr", "churn"]);
  });

  it("enters at a milestone of paying customers", () => {
    expect(checkThesis({ minCustomers: 12 }, startup)).toMatchObject({ matches: true, reasons: [{ rule: "customers", ok: true, detail: "12 ≥ 12" }] });
    expect(checkThesis({ minCustomers: 13 }, startup).matches).toBe(false);
  });

  it("fails a growth rule when growth is unknown", () => {
    expect(checkThesis({ minGrowthPct: 10 }, startup).matches).toBe(false);
  });

  it("alerts only on the transition to matching", () => {
    const below = checkThesis({ minMrr: 10000 }, startup);
    const above = checkThesis({ minMrr: 5000 }, startup);
    expect(crossedThreshold(null, above)).toBe(true);
    expect(crossedThreshold(below, above)).toBe(true);
    expect(crossedThreshold(above, above)).toBe(false);
    expect(crossedThreshold(null, below)).toBe(false);
  });
});

describe("deals", () => {
  const investor = (n: number) => ({ id: `i${n}`, name: `Angel ${n}`, storeId: `sto_${n}` });

  it("sizes offers from annualised revenue, with higher share and cap for higher risk", () => {
    const low = proposeTerms(1_000_000, "low");
    const high = proposeTerms(1_000_000, "high");
    expect(low.amount).toBe(6_000_000);
    expect(high.amount).toBeLessThan(low.amount);
    expect(high.sharePct).toBeGreaterThan(low.sharePct);
    expect(high.capMultiple).toBeGreaterThan(low.capMultiple);
  });

  it("spreads the share across a syndicate and adds the platform cut", () => {
    const terms = { amount: 30000, sharePct: 8, capMultiple: 1.2 };
    const recipients = splitRecipients(terms, [{ investor: investor(1), weight: 0.5 }, { investor: investor(2), weight: 0.25 }, { investor: investor(3), weight: 0.25 }], { storeId: "sto_platform", sharePct: 1 });
    expect(recipients).toEqual([
      { storeId: "sto_1", amount: 4 },
      { storeId: "sto_2", amount: 2 },
      { storeId: "sto_3", amount: 2 },
      { storeId: "sto_platform", amount: 1 },
    ]);
  });

  it("rejects weights that don't add up and more than 10 recipients", () => {
    const terms = { amount: 1000, sharePct: 20, capMultiple: 1.2 };
    expect(() => splitRecipients(terms, [{ investor: investor(1), weight: 0.6 }])).toThrow(/add up/);
    const eleven = Array.from({ length: 11 }, (_, i) => ({ investor: investor(i), weight: 1 / 11 }));
    expect(() => splitRecipients(terms, eleven)).toThrow(/at most 10/);
  });

  it("pays out the share of the split net (minus tax and the 2% split fee)", () => {
    // The real €9.00 test sale: €1.83 VAT included.
    expect(payoutFor({ amountPaid: 900, taxAmount: 183 }, 8)).toBe(Math.round((900 - 183) * (1 - SPLIT_FEE) * 0.08));
  });

  it("tracks repayment against the cap", () => {
    const terms = { amount: 1000, sharePct: 8, capMultiple: 1.2 };
    expect(repaymentState(terms, 600)).toMatchObject({ cap: 1200, remaining: 600, capReached: false, progress: 0.5 });
    expect(repaymentState(terms, 1500)).toMatchObject({ repaid: 1200, capReached: true });
  });
});

describe("evidence grounding", () => {
  const docs = [{ url: "https://www.forbes.com/pear-bankruptcy/", text: "Pear Therapeutics files for bankruptcy as CEO blames shortfalls on insurers", capturedAt: "2023-04-08T00:00:00Z" }];

  it("keeps quotes found in a retrieved page, matching URLs loosely", () => {
    const kept = groundEvidence([{ url: "https://forbes.com/pear-bankruptcy", quote: "CEO  blames shortfalls on insurers" }], docs);
    expect(kept).toHaveLength(1);
    expect(kept[0]!.capturedAt).toBe("2023-04-08T00:00:00Z");
  });

  it("drops invented quotes, unknown URLs and quotes too short to mean anything", () => {
    expect(groundEvidence([{ url: docs[0]!.url, quote: "Pear was profitable in 2022" }], docs)).toHaveLength(0);
    expect(groundEvidence([{ url: "https://example.com", quote: "files for bankruptcy" }], docs)).toHaveLength(0);
    expect(groundEvidence([{ url: docs[0]!.url, quote: "Pear" }], docs)).toHaveLength(0);
  });
});
