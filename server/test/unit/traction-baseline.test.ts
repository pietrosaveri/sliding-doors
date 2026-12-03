import { describe, expect, it } from "vitest";
import { computeTraction, linearYear, withBaseline } from "../../src/domain/traction.js";

const DEC_2026 = new Date(Date.UTC(2026, 11, 1));
const year = linearYear({ customers: 300, months: 12, yearlyPrice: 100_000, currency: "EUR", until: DEC_2026 });
const live = (mrr: number, customers: number, revenue: number) =>
  computeTraction({
    currency: "EUR",
    monthlyRecurringRevenue: mrr,
    netMonthlyRecurringRevenue: mrr,
    activeSubscriptions: customers,
    totalCustomers: customers,
    totalRevenue: revenue,
    periods: revenue ? [{ timestamp: DEC_2026.getTime(), grossRevenue: revenue, netRevenue: revenue }] : [],
  });

describe("a linear first year", () => {
  it("adds 25 customers a month from Dec 2025 to Nov 2026, each paying the year upfront", () => {
    expect(year.months).toHaveLength(12);
    expect(new Date(year.months[0]!.timestamp).toISOString().slice(0, 7)).toBe("2025-12");
    expect(new Date(year.months[11]!.timestamp).toISOString().slice(0, 7)).toBe("2026-11");
    expect(year.months.map((m) => m.customers)).toEqual([25, 50, 75, 100, 125, 150, 175, 200, 225, 250, 275, 300]);
    expect(year.months.every((m) => m.grossRevenue === 2_500_000)).toBe(true);
    expect(year.months[11]!.mrr).toBe(2_500_000); // 300 × €1,000 / 12
  });
});

describe("live CREEM traction on top of the baseline", () => {
  it("adds the live numbers and reports MRR growth over the last completed month", () => {
    const t = withBaseline(live(8333, 1, 100_000), year, ["active"]);
    expect(t).toMatchObject({ mrr: 2_508_333, customers: 301, activeSubscriptions: 301, totalRevenue: 30_100_000, churnPct: 0 });
    expect(t.growthPct).toBe(9.1); // 275 → 300 customers
    expect(t.series).toHaveLength(13);
    expect(t.series.at(-1)!.grossRevenue).toBe(100_000);
  });

  it("is the live traction unchanged without a baseline, and counts live cancellations as churn", () => {
    const l = live(8333, 1, 100_000);
    expect(withBaseline(l, null)).toBe(l);
    expect(withBaseline(l, year, ["canceled"]).churnPct).toBe(0.3); // 1 of 301
  });
});
