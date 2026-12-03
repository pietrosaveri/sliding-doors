import type { Traction } from "../domain/traction.js";
import { monthsBetween, type TwinCurves } from "./curves.js";

/**
 * Where the startup could go, read against its twins (pure, no API calls).
 *
 * Twins on TrustMRR show their verified revenue month by month (their last 12
 * months only). From that we take:
 * - `atOurAge`: the twins that had a verified month at our age, and the one
 *   closest to our revenue then: the line we are following.
 * - `scenarios`: our MRR carried 12 months ahead at each twin's own monthly
 *   growth over its verified window. These are estimates, not forecasts.
 * Dead twins add the month they closed, as markers on the same timeline.
 */
export interface Projection {
  /** Months since our first month with revenue; null before the first sale. */
  ourMonth: number | null;
  ourMrr: number;
  currency: string;
  /** Our gross revenue by month of life. */
  ours: { month: number; revenue: number }[];
  atOurAge: {
    twin: string;
    status: string;
    month: number;
    revenue: number;
    currency: string;
    provider: string | null;
    source: string | null;
  }[];
  /** The twin at our age with revenue closest to ours (by ratio); null when no twin has a month at our age. */
  following: { twin: string; ratio: number } | null;
  scenarios: {
    twin: string;
    status: string;
    provider: string | null;
    /** Their average monthly growth over the verified window, in percent. */
    monthlyGrowthPct: number;
    /** Months of verified revenue it is computed from. */
    basedOnMonths: number;
    /** Our MRR in 3, 6 and 12 months at that growth (our currency, minor units). */
    mrrIn: { months: number; mrr: number }[];
    source: string | null;
    trust: "estimated";
  }[];
  /** Twins that closed, and at which month of their life. */
  endings: { twin: string; status: string; endMonth: number }[];
}

/** Monthly growth is clamped to this range so one odd month can't explode a line. */
const MAX_MONTHLY_GROWTH = 1;
const MIN_MONTHLY_GROWTH = -0.5;

export function project(traction: Traction | null, curves: TwinCurves, now = new Date()): Projection {
  const currency = traction?.currency ?? "EUR";
  const ourMrr = traction?.mrr ?? 0;
  const firstSale = traction?.series.find((p) => p.grossRevenue > 0);
  const month0 = firstSale ? `${new Date(firstSale.timestamp).toISOString().slice(0, 7)}-01` : null;
  const ourMonth = month0 ? Math.max(0, monthsBetween(month0, now.toISOString())) : null;
  const ours = month0
    ? (traction?.series ?? []).map((p) => ({ month: monthsBetween(month0, new Date(p.timestamp).toISOString()), revenue: p.grossRevenue })).filter((p) => p.month >= 0)
    : [];
  const ourRevenueNow = ours.find((p) => p.month === ourMonth)?.revenue ?? 0;

  const atOurAge: Projection["atOurAge"] = [];
  const scenarios: Projection["scenarios"] = [];
  const endings: Projection["endings"] = [];
  for (const c of curves.twins) {
    if (c.endMonth !== null) endings.push({ twin: c.twin, status: c.status, endMonth: c.endMonth });
    const paid = c.points.filter((p) => p.revenue !== null);
    if (ourMonth !== null) {
      const same = paid.find((p) => p.month === ourMonth);
      if (same) atOurAge.push({ twin: c.twin, status: c.status, month: same.month, revenue: same.revenue!, currency: same.revenueCurrency ?? "USD", provider: c.verifiedRevenue?.provider ?? null, source: same.source });
    }
    // The current month is partial: leave it out of the growth rate.
    const full = paid.filter((p) => p.asOf.slice(0, 7) < now.toISOString().slice(0, 7));
    const g = monthlyGrowth(full.map((p) => p.revenue!));
    if (g !== null) {
      scenarios.push({
        twin: c.twin,
        status: c.status,
        provider: c.verifiedRevenue?.provider ?? null,
        monthlyGrowthPct: Math.round(g.rate * 1000) / 10,
        basedOnMonths: g.months,
        mrrIn: [3, 6, 12].map((months) => ({ months, mrr: Math.round(ourMrr * (1 + g.rate) ** months) })),
        source: c.verifiedRevenue?.url ?? null,
        trust: "estimated",
      });
    }
  }
  const following =
    ourRevenueNow > 0 && atOurAge.length
      ? atOurAge
          .map((a) => ({ twin: a.twin, ratio: Math.round((ourRevenueNow / Math.max(1, a.revenue)) * 100) / 100 }))
          .sort((a, b) => Math.abs(Math.log(a.ratio)) - Math.abs(Math.log(b.ratio)))[0]!
      : null;
  scenarios.sort((a, b) => b.monthlyGrowthPct - a.monthlyGrowthPct);
  return { ourMonth, ourMrr, currency, ours, atOurAge, following, scenarios, endings };
}

/**
 * Average monthly growth between the first and last month with revenue (compound),
 * or null with fewer than 3 months of revenue.
 */
export function monthlyGrowth(revenues: number[]): { rate: number; months: number } | null {
  const start = revenues.findIndex((r) => r > 0);
  if (start < 0) return null;
  const window = revenues.slice(start);
  if (window.length < 3) return null;
  const first = window[0]!;
  const last = Math.max(1, window[window.length - 1]!);
  const rate = (last / first) ** (1 / (window.length - 1)) - 1;
  return { rate: Math.min(MAX_MONTHLY_GROWTH, Math.max(MIN_MONTHLY_GROWTH, rate)), months: window.length };
}
