import { describe, expect, it } from "vitest";
import { capShares, forecast, HORIZON, quantile, type ForecastInput } from "../../src/agents/forecast.js";
import { addMonths, monthRange, type RevenueMonth, type TwinRevenueHistory } from "../../src/agents/revenue-history.js";
import type { Twin } from "../../src/agents/scout.js";
import type { Traction } from "../../src/domain/traction.js";

const twin = (name: string, status: Twin["status"]): Twin => ({ name, url: null, status, startYear: 2022, endYear: status === "dead" ? 2024 : null, similarity: "x", evidence: [] });

/** A history from `start`, one value per month (EUR cents unless said), all of one kind. */
function history(t: Twin, start: string, values: number[], basis: RevenueMonth["basis"] = "payment_provider", currency = "EUR"): TwinRevenueHistory {
  const trust: RevenueMonth["trust"] = basis === "payment_provider" ? "verified" : basis === "reported_figure" ? "reported" : "estimated";
  const months = values.map((revenue, i) => ({ month: addMonths(start, i), revenue, trust, basis, source: null }));
  return { twin: t.name, status: t.status, currency, start, end: months.at(-1)!.month, months, checkpoints: [], figures: [], coverage: { verified: 0, reported: 0, estimated: 0 }, notes: [] };
}

/** Our traction: revenue by month (EUR cents). */
function traction(byMonth: Record<string, number>): Traction {
  const series = Object.entries(byMonth).map(([m, v]) => ({ timestamp: Date.parse(`${m}-01T00:00:00Z`), grossRevenue: v, netRevenue: v }));
  return { currency: "EUR", mrr: 0, activeSubscriptions: 0, customers: 0, totalRevenue: 0, growthPct: null, churnPct: null, series };
}

// A survivor doubling every 6 months, from €1,000 a month; a twin that rose to €4,000 then closed.
const grower = twin("Grower", "alive");
const fallen = twin("Fallen", "dead");
const growerValues = monthRange("2022-01", "2024-12").map((_, i) => Math.round(100000 * 2 ** (i / 6)));
const fallenValues = [100000, 150000, 200000, 300000, 400000, 400000, 300000, 200000, 100000, 50000];
const NOW = new Date("2026-03-20T12:00:00Z");

function input(extra: Partial<ForecastInput> = {}): ForecastInput {
  return {
    traction: traction({ "2025-12": 100000, "2026-01": 100000, "2026-02": 100000 }),
    histories: { Grower: history(grower, "2022-01", growerValues), Fallen: history(fallen, "2023-01", fallenValues) },
    twins: [grower, fallen],
    whyNow: [],
    favorsNow: [],
    newFactors: [],
    now: NOW,
    ...extra,
  };
}

describe("weighted quantile", () => {
  it("returns the value where the cumulative weight reaches q", () => {
    const v = [
      { value: 10, weight: 0.2 },
      { value: 20, weight: 0.5 },
      { value: 30, weight: 0.3 },
    ];
    expect(quantile(v, 0.1)).toBe(10);
    expect(quantile(v, 0.5)).toBe(20);
    expect(quantile(v, 0.9)).toBe(30);
  });
});

describe("forecast by analogy", () => {
  it("starts from our verified level and gives one future per twin, matched by size", () => {
    const f = forecast(input());
    expect(f.ourLevel).toBe(100000);
    expect(f.ourLevelBasis).toMatch(/last 3 full months/);
    const g = f.analogs.find((a) => a.twin === "Grower")!;
    // Matched where it was about €1,000 a month (its start), on the way up.
    expect(g.matchedMonth).toBe("2022-01");
    // Doubling every 6 months: about 4x after 12 months.
    expect(g.path[HORIZON - 1]! / 100000).toBeCloseTo(4, 0);
    expect(f.analogs.reduce((s, a) => s + a.weight, 0)).toBeCloseTo(1, 2);
  });

  it("sends a twin that closed to zero, and counts it out of 'still selling'", () => {
    const f = forecast(input());
    const d = f.analogs.find((a) => a.twin === "Fallen")!;
    expect(d.matchedMonth).toBe("2023-01");
    expect(d.closesAfter).toBe(10);
    expect(d.path.slice(10)).toEqual([0, 0]);
    expect(f.stillSelling).toBeCloseTo(f.analogs.find((a) => a.twin === "Grower")!.weight, 2);
  });

  it("orders the band and puts it between the futures", () => {
    const f = forecast(input());
    expect(f.bands).toHaveLength(HORIZON);
    for (const b of f.bands) {
      expect(b.p10).toBeLessThanOrEqual(b.p50);
      expect(b.p50).toBeLessThanOrEqual(b.p90);
    }
    expect(f.bands[0]!.month).toBe("2026-04");
  });

  it("weighs a failure more when what killed it still holds, and a success less when what helped it is gone", () => {
    const neutral = forecast(input());
    const shifted = forecast(input({ whyNow: [{ twin: "Fallen", category: "nobody_pays", verdict: "still_alive" }], favorsNow: [{ twin: "Grower", category: "distribution_channel", verdict: "gone" }] }));
    const w = (f: typeof neutral, name: string) => f.analogs.find((a) => a.twin === name)!.weight;
    expect(w(shifted, "Fallen")).toBeGreaterThan(w(neutral, "Fallen"));
    expect(shifted.analogs.find((a) => a.twin === "Fallen")!.reasons.join(" ")).toMatch(/Nobody pays, which hurt it, still holds/);
    expect(shifted.analogs.find((a) => a.twin === "Grower")!.reasons.join(" ")).toMatch(/Distribution channel, which helped it, is gone/);
    expect(shifted.stillSelling!).toBeLessThan(neutral.stillSelling!);
  });

  it("lets new killers favor the failures and new favors the successes", () => {
    const base = forecast(input()).stillSelling!;
    expect(forecast(input({ newFactors: [{ kind: "killer", category: "competition" }, { kind: "killer", category: "price" }] })).stillSelling!).toBeLessThan(base);
    expect(forecast(input({ newFactors: [{ kind: "favor", category: "technology" }] })).stillSelling!).toBeGreaterThan(base);
  });

  it("trusts verified months more than flat averages", () => {
    const flat = history(grower, "2022-01", growerValues, "average_of_total");
    const f = forecast(input({ histories: { Grower: flat, Fallen: history(fallen, "2023-01", fallenValues) } }));
    expect(f.analogs.find((a) => a.twin === "Grower")!.dataQuality).toBeLessThan(0.2);
    expect(f.analogs.find((a) => a.twin === "Fallen")!.weight).toBeGreaterThan(0.5);
  });

  it("compares USD twins at the stated rate", () => {
    const usd = history(grower, "2022-01", growerValues.map((v) => Math.round(v * 1.08)), "payment_provider", "USD");
    const f = forecast(input({ histories: { Grower: usd, Fallen: history(fallen, "2023-01", fallenValues) } }));
    expect(f.fx.eurToUsd).toBe(1.08);
    // Converted back to EUR, it matches exactly where the same twin in EUR does.
    const inEur = forecast(input()).analogs.find((a) => a.twin === "Grower")!;
    expect(f.analogs.find((a) => a.twin === "Grower")!.matchedMonth).toBe(inEur.matchedMonth);
    expect(Math.abs(f.analogs.find((a) => a.twin === "Grower")!.matchedRevenue - inEur.matchedRevenue)).toBeLessThanOrEqual(1);
  });

  it("uses this month's run rate when we have no full month yet", () => {
    const f = forecast(input({ traction: traction({ "2026-03": 61000 }) }));
    // 20 March, 12:00: about 62% of the month gone.
    expect(f.ourLevelBasis).toMatch(/run rate/);
    expect(f.ourLevel).toBeGreaterThan(95000);
    expect(f.ourLevel).toBeLessThan(100000);
  });

  it("starts from verified MRR in our first month, when there are subscriptions", () => {
    const t = { ...traction({ "2026-03": 14900 }), mrr: 14900 };
    const f = forecast(input({ traction: t }));
    expect(f.ourLevel).toBe(14900);
    expect(f.ourLevelBasis).toMatch(/MRR/);
  });

  it("gives no forecast before the first sale", () => {
    const f = forecast(input({ traction: traction({ "2026-03": 0 }) }));
    expect(f.ourLevel).toBeNull();
    expect(f.bands).toEqual([]);
    expect(f.notes.join(" ")).toMatch(/first CREEM-verified sale/);
  });

  it("shifts every twin's curve so its matched month sits at offset 0, for the chart", () => {
    const f = forecast(input());
    const g = f.chart.twins.find((t) => t.twin === "Grower")!;
    expect(g.points.find((p) => p.offset === 0)!.month).toBe("2022-01");
    expect(g.points.find((p) => p.offset === 12)!.month).toBe("2023-01");
  });

  it("checks itself on the twins' own past, from real months only", () => {
    const third = twin("Steady", "alive");
    const steady = history(third, "2022-01", monthRange("2022-01", "2024-12").map((_, i) => Math.round(100000 * 2 ** (i / 8))));
    const f = forecast(input({ histories: { ...input().histories, Steady: steady }, twins: [grower, fallen, third] }));
    expect(f.validation.cases).toBeGreaterThan(0);
    expect(f.validation.coverage).not.toBeNull();
    expect(f.validation.detail.every((d) => d.p10 <= d.p50 && d.p50 <= d.p90)).toBe(true);
    // Estimated months never count as the "real" outcome.
    const estimated = history(third, "2022-01", steady.months.map((m) => m.revenue), "interpolated");
    const g = forecast(input({ histories: { Grower: history(grower, "2022-01", growerValues, "interpolated"), Fallen: history(fallen, "2023-01", fallenValues, "interpolated"), Steady: estimated }, twins: [grower, fallen, third] }));
    expect(g.validation.cases).toBe(0);
  });
});

describe("guards", () => {
  it("caps any one twin at 35% of the forecast, giving the rest to the others in proportion", () => {
    const shares = capShares([70, 10, 10, 5, 5], 0.35);
    expect(shares[0]).toBeCloseTo(0.35, 6);
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(shares[1]! / shares[3]!).toBeCloseTo(2, 6);
    // Two twins can't both stay under 35%: their weights are kept as they are.
    expect(capShares([9, 1], 0.35)).toEqual([0.9, 0.1]);
  });

  it("leaves out the current, partial month of a twin's history", () => {
    // A twin whose current month has only a few days of revenue: it must not read as a collapse.
    const months = monthRange("2025-01", "2026-03").map((_, i) => Math.round(100000 * 2 ** (i / 6)));
    months[months.length - 1] = 500;
    const partial = twin("Partial", "alive");
    const f = forecast(input({ histories: { ...input().histories, Partial: history(partial, "2025-01", months) }, twins: [grower, fallen, partial] }));
    const chart = f.chart.twins.find((t) => t.twin === "Partial");
    expect(chart?.points.some((p) => p.month === "2026-03") ?? false).toBe(false);
  });
});
