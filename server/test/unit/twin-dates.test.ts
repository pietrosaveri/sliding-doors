import { describe, expect, it } from "vitest";
import { compareWithTwins } from "../../src/agents/curves.js";
import type { TwinRevenueHistory } from "../../src/agents/revenue-history.js";
import type { Twin, TwinSnapshot } from "../../src/agents/scout.js";
import { fillTwinDates } from "../../src/agents/twin-dates.js";
import type { TrustMrrProfile } from "../../src/clients/trustmrr.js";
import { computeTraction } from "../../src/domain/traction.js";

const twin = (name: string, extra: Partial<Twin> = {}): Twin => ({ name, url: null, status: "alive", startYear: null, endYear: null, similarity: "x", evidence: [], ...extra });
const snapshot = (asOf: string): TwinSnapshot => ({ url: "https://x.example", asOf, tagline: null, priceTiers: [], teamSize: null, openJobs: null, sources: [], evidence: [] });
const profile = (foundedDate: string, website: string) => ({ foundedDate, website }) as TrustMrrProfile;
const history = (months: { month: string; trust: "verified" | "reported" | "estimated" }[]): TwinRevenueHistory =>
  ({ twin: "x", status: "alive", currency: "USD", start: months[0]!.month, end: months.at(-1)!.month, months: months.map((m) => ({ ...m, revenue: 100, basis: "interpolated", source: null })), checkpoints: [], figures: [], coverage: { verified: 0, reported: 0, estimated: 0 }, notes: [] }) as TwinRevenueHistory;

describe("filling twins' dates and websites from stored research", () => {
  it("takes the earliest start among TrustMRR founding, first site capture and first real revenue month", () => {
    const { twins, filled } = fillTwinDates([twin("A"), twin("B"), twin("C")], {
      profiles: { A: profile("2023-02-16", "https://a.example/") },
      history: { A: [snapshot("2024-01-10T00:00:00Z")], B: [snapshot("2023-09-01T00:00:00Z"), snapshot("2025-01-01T00:00:00Z")] },
      killers: [],
      revenueHistory: { B: history([{ month: "2024-02", trust: "reported" }]), C: history([{ month: "2021-01", trust: "estimated" }, { month: "2022-05", trust: "reported" }]) },
    });
    expect(twins.map((t) => t.startYear)).toEqual([2023, 2023, 2022]);
    expect(twins[0]!.filledFrom).toEqual({ startYear: "TrustMRR founding date", url: "TrustMRR profile" });
    expect(twins[0]!.url).toBe("https://a.example/");
    expect(twins[1]!.filledFrom!.startYear).toBe("first Time Machine capture of its site");
    // An estimated month is not evidence of a start.
    expect(twins[2]!.filledFrom!.startYear).toBe("first revenue figure");
    expect(filled).toHaveLength(4);
  });

  it("gives a closed twin an end year: its stated failure date, else the last capture of its site", () => {
    const { twins } = fillTwinDates([twin("D", { status: "dead" }), twin("E", { status: "dead" }), twin("F", { status: "alive" })], {
      profiles: {},
      history: { E: [snapshot("2023-01-01T00:00:00Z"), snapshot("2024-11-20T00:00:00Z")], F: [snapshot("2024-11-20T00:00:00Z")] },
      killers: [{ twin: "D", category: "price", explanation: "x", diedAround: "2025-03-04", evidence: [] }],
      revenueHistory: {},
    });
    expect(twins.map((t) => t.endYear)).toEqual([2025, 2024, null]);
    expect(twins[0]!.filledFrom!.endYear).toBe("stated failure date");
    expect(twins[1]!.filledFrom!.endYear).toBe("last Time Machine capture of its site");
  });

  it("never overwrites what the twins step found, and leaves nothing behind when there's nothing to fill", () => {
    const found = twin("G", { startYear: 2019, endYear: 2021, status: "dead", url: "https://g.example" });
    const { twins, filled } = fillTwinDates([found], { profiles: { G: profile("2015-01-01", "https://other.example") }, history: {}, killers: [], revenueHistory: {} });
    expect(twins[0]).toEqual(found);
    expect(filled).toEqual([]);
  });
});

describe("compare: their revenue at our age", () => {
  it("falls back to the revenue history, with its trust, when TrustMRR has no month", () => {
    const now = new Date("2026-03-15T00:00:00Z");
    const traction = computeTraction({ currency: "EUR", monthlyRecurringRevenue: 0, netMonthlyRecurringRevenue: 0, activeSubscriptions: 0, totalCustomers: 0, totalRevenue: 0, periods: [{ timestamp: Date.parse("2026-01-01"), grossRevenue: 10000, netRevenue: 10000 }, { timestamp: Date.parse("2026-02-01"), grossRevenue: 20000, netRevenue: 20000 }] });
    const curves = { twins: [{ twin: "H", status: "alive" as const, month0: "2023-01-01", points: [], endMonth: null, endTrust: null, verifiedRevenue: null }] };
    const h = { start: "2023-01", currency: "USD", months: [{ month: "2023-01", revenue: 500, trust: "estimated" as const, source: null }, { month: "2023-02", revenue: 900, trust: "reported" as const, source: "https://h.example" }] };
    const cmp = compareWithTwins(traction, curves as never, [], now, { H: h })!;
    // We are in month 2; our last completed month is 1: theirs in their month 1.
    expect(cmp.rows[0]!.theirRevenueAtSameMonth).toEqual({ month: 1, revenue: 900, currency: "USD", source: "https://h.example", trust: "reported" });
  });
});
