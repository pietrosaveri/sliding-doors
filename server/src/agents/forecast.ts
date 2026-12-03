import type { Traction } from "../domain/traction.js";
import type { FavorVerdict, NewFactor } from "./factors.js";
import { addMonths, elapsedShare, monthOf, type RevenueMonth, type TwinRevenueHistory } from "./revenue-history.js";
import type { Twin, WhyNowVerdict } from "./scout.js";

/**
 * Revenue forecast by analogy (reference-class forecasting). Pure computation:
 * no model call, no API call, the same inputs always give the same output.
 *
 * 1. Our level: our CREEM-verified monthly revenue now.
 * 2. Size match: in each twin's revenue history, the month it was closest to our
 *    level. What it did over the next 12 months is one possible future for us
 *    (same growth, applied to our level). A twin that closed goes to zero.
 * 3. Weights: how close the size match is, how solid the twin's data is
 *    (verified > reported > estimated), and whether its story still applies today:
 *    the killers and favors that shaped it still hold or are gone, and what is new.
 * 4. Output: a band per month (10th, 50th, 90th weighted percentile), the share of
 *    futures still selling after 12 months, and every twin's contribution with
 *    the reasons for its weight.
 * 5. Validation: each twin forecast from its own past with only the others,
 *    against what really happened (real months only, never estimates).
 */

export const HORIZON = 12;
/** Twins on TrustMRR are in USD, we are in EUR: compared at this fixed rate, stated in the output. */
export const DEFAULT_EUR_TO_USD = 1.08;
/** How much a month's data counts toward a twin's weight, by how it was obtained. */
const DATA_WEIGHT = { payment_provider: 1, reported_figure: 0.8, interpolated: 0.5, average_of_total: 0.15, reference_class: 0.3, assumed_launch_ramp: 0.15, closed: 0.8 } as const;
/** Effect of one killer or favor on a twin's relevance: still holds ×1.3, gone ×0.7 (small enough not to saturate). */
const FACTOR_EFFECT = 0.3;
/** Each new killer adds 15% weight to the twins that failed; each new favor to those that survived. */
const NEW_FACTOR_EFFECT = 0.15;
/** A future can't grow our revenue more than this in a year (one tiny early month mustn't explode a line). */
const MAX_MULTIPLE = 100;
/** No single twin carries more than this share of the forecast: with few comparable twins, one mustn't decide it alone. */
const MAX_SHARE = 0.35;

export interface ForecastInput {
  traction: Traction | null;
  histories: Record<string, TwinRevenueHistory>;
  twins: Twin[];
  whyNow: Pick<WhyNowVerdict, "twin" | "category" | "verdict">[];
  favorsNow: Pick<FavorVerdict, "twin" | "category" | "verdict">[];
  newFactors: Pick<NewFactor, "kind" | "category">[];
  now?: Date;
  eurToUsd?: number;
}

export interface Analog {
  twin: string;
  status: Twin["status"];
  /** Share of the forecast this future carries (weights add up to 1). */
  weight: number;
  /** The month the twin was closest to our size, and its revenue then (EUR cents). */
  matchedMonth: string;
  matchedRevenue: number;
  /** Our level ÷ theirs at the match (1 = same size). */
  sizeRatio: number;
  /** 0–1: how much of its next 12 months is real data. */
  dataQuality: number;
  /** Product of its factors' effects (1 = neutral). */
  relevance: number;
  /** Why it weighs what it weighs, in plain words. */
  reasons: string[];
  /** Our revenue 1…12 months ahead if we grow like it did (EUR cents). */
  path: number[];
  /** Months after the match when it closed, if within the horizon. */
  closesAfter: number | null;
}

export interface Forecast {
  horizonMonths: number;
  currency: "EUR";
  fx: { eurToUsd: number; note: string };
  /** Our monthly revenue now (EUR cents), the base of every future; null before the first sale. */
  ourLevel: number | null;
  ourLevelBasis: string | null;
  /** Our verified revenue by month (EUR cents). */
  ours: { month: string; revenue: number }[];
  bands: { monthsAhead: number; month: string; p10: number; p50: number; p90: number; mean: number }[];
  /** Weighted share of futures still selling 12 months from now (0–1). */
  stillSelling: number | null;
  analogs: Analog[];
  skipped: { twin: string; reason: string }[];
  newFactors: { killers: number; favors: number };
  validation: {
    cases: number;
    inBand: number;
    /** Share of cases where the real revenue 12 months later fell inside the 10–90% band. */
    coverage: number | null;
    /** Median of |forecast median − real| ÷ real, in percent. */
    medianAbsErrorPct: number | null;
    detail: { twin: string; from: string; actual: number; p10: number; p50: number; p90: number }[];
  };
  /** Every analog's whole curve, shifted so its matched month sits at offset 0 (our "now"), EUR cents. */
  chart: { twins: { twin: string; status: Twin["status"]; points: { offset: number; month: string; revenue: number; trust: RevenueMonth["trust"] }[] }[] };
  notes: string[];
}

interface Series {
  twin: Twin;
  months: RevenueMonth[];
  /** Revenue in EUR cents, 3-month centred average. */
  smooth: number[];
  firstKnown: number;
  fallen: boolean;
}

export function forecast(input: ForecastInput): Forecast {
  const now = input.now ?? new Date();
  const eurToUsd = input.eurToUsd ?? DEFAULT_EUR_TO_USD;
  const notes: string[] = [];
  const ours = ourSeries(input.traction);
  const level = ourLevel(ours, now, input.traction?.mrr ?? 0);
  const series = twinSeries(input, eurToUsd, notes, monthOf(now));
  const nk = input.newFactors.filter((f) => f.kind === "killer").length;
  const nf = input.newFactors.filter((f) => f.kind === "favor").length;
  const base = {
    horizonMonths: HORIZON,
    currency: "EUR" as const,
    fx: { eurToUsd, note: `Twins' USD revenue converted at a fixed 1 EUR = ${eurToUsd} USD, for comparison only.` },
    ours,
    newFactors: { killers: nk, favors: nf },
  };
  const validation = validate(series, input, nk, nf);

  if (!level) {
    notes.push("No revenue yet: the forecast starts from the first CREEM-verified sale.");
    return { ...base, ourLevel: null, ourLevelBasis: null, bands: [], stillSelling: null, analogs: [], skipped: [], validation, chart: { twins: [] }, notes };
  }

  const { analogs, skipped } = analogsFor(level.value, series, input, nk, nf);
  if (analogs.length === 0) notes.push("No twin has enough revenue history around our size to forecast from.");
  const current = monthOf(now);
  const bands = Array.from({ length: analogs.length ? HORIZON : 0 }, (_, k) => {
    const values = analogs.map((a) => ({ value: a.path[k]!, weight: a.weight }));
    return {
      monthsAhead: k + 1,
      month: addMonths(current, k + 1),
      p10: Math.round(quantile(values, 0.1)),
      p50: Math.round(quantile(values, 0.5)),
      p90: Math.round(quantile(values, 0.9)),
      mean: Math.round(values.reduce((s, v) => s + v.value * v.weight, 0)),
    };
  });
  const stillSelling = analogs.length ? round3(analogs.filter((a) => a.path[HORIZON - 1]! > 0).reduce((s, a) => s + a.weight, 0)) : null;
  const chart = {
    twins: analogs.map((a) => {
      const s = series.find((x) => x.twin.name === a.twin)!;
      const t0 = s.months.findIndex((m) => m.month === a.matchedMonth);
      return { twin: a.twin, status: a.status, points: s.months.map((m, i) => ({ offset: i - t0, month: m.month, revenue: Math.round(toEur(m.revenue, input.histories[a.twin]!.currency, eurToUsd)!), trust: m.trust })) };
    }),
  };
  return { ...base, ourLevel: level.value, ourLevelBasis: level.basis, bands, stillSelling, analogs, skipped, validation, chart, notes };
}

// ---------- the futures ----------

function analogsFor(level: number, series: Series[], input: ForecastInput, nk: number, nf: number, exclude?: string): { analogs: Analog[]; skipped: { twin: string; reason: string }[] } {
  const skipped: { twin: string; reason: string }[] = [];
  const raw: Omit<Analog, "weight">[] = [];
  const weights: number[] = [];
  for (const s of series) {
    if (s.twin.name === exclude) continue;
    const t0 = matchMonth(s, level);
    if (t0 === null) {
      skipped.push({ twin: s.twin.name, reason: s.fallen ? "No revenue month before it closed" : "Not 12 months of history after a month near our size" });
      continue;
    }
    const at = s.smooth[t0]!;
    const path = Array.from({ length: HORIZON }, (_, k) => {
      const v = s.smooth[t0 + k + 1];
      return v === undefined ? 0 : Math.min(level * MAX_MULTIPLE, (level * v) / at);
    });
    const end = s.months.length - 1 - t0;
    const closesAfter = s.fallen && end < HORIZON ? Math.max(1, end + 1) : null;
    const sizeRatio = level / at;
    const sizeFit = Math.exp(-Math.abs(Math.log(sizeRatio)));
    const dataQuality = quality(s, t0);
    const { relevance, reasons } = relevanceOf(s, input, nk, nf);
    raw.push({ twin: s.twin.name, status: s.twin.status, matchedMonth: s.months[t0]!.month, matchedRevenue: Math.round(at), sizeRatio: round3(sizeRatio), dataQuality: round3(dataQuality), relevance: round3(relevance), reasons, path: path.map(Math.round), closesAfter });
    weights.push(sizeFit * dataQuality * relevance);
  }
  const shares = capShares(weights, MAX_SHARE);
  const analogs = raw.map((a, i) => ({ ...a, weight: round3(shares[i]!) })).sort((a, b) => b.weight - a.weight);
  return { analogs, skipped };
}

/**
 * The month the twin was closest to `level` (ratio on a log scale), among months
 * with revenue that still have 12 months of history after them, or, for a twin
 * that closed, any month up to its end (after it, revenue is zero). A twin passes
 * our size twice when it rises and falls: the way up is preferred (we are growing
 * from a start), the way down only when the way up has no usable month. Earliest wins a tie.
 */
function matchMonth(s: Series, level: number): number | null {
  const peak = s.smooth.reduce((best, v, i) => (v > s.smooth[best]! ? i : best), 0);
  const usable = (i: number) => s.smooth[i]! > 0 && (s.fallen || i + HORIZON <= s.months.length - 1);
  const closest = (candidates: number[]) => {
    let best: number | null = null;
    let bestGap = Infinity;
    for (const i of candidates) {
      const gap = Math.abs(Math.log(s.smooth[i]! / level));
      if (gap < bestGap - 1e-9) {
        bestGap = gap;
        best = i;
      }
    }
    return best;
  };
  const all = s.smooth.map((_, i) => i).filter(usable);
  // Real data first: a month on the assumed launch ramp (before the first real figure) only when nothing else fits.
  const real = all.filter((i) => i >= s.firstKnown);
  return closest(real.filter((i) => i <= peak)) ?? closest(all.filter((i) => i <= peak)) ?? closest(all);
}

/** Share of real data in the matched month and the 12 after it (months after a closure count as known). */
function quality(s: Series, t0: number): number {
  let sum = 0;
  for (let i = t0; i <= t0 + HORIZON; i++) {
    const m = s.months[i];
    if (!m) sum += DATA_WEIGHT.closed;
    else if (m.basis === "interpolated" && i < s.firstKnown) sum += DATA_WEIGHT.assumed_launch_ramp;
    else sum += DATA_WEIGHT[m.basis];
  }
  return sum / (HORIZON + 1);
}

/** Does the twin's story still apply? Its killers and favors, as they stand today, and what is new. */
function relevanceOf(s: Series, input: ForecastInput, nk: number, nf: number): { relevance: number; reasons: string[] } {
  let r = 1;
  const reasons: string[] = [];
  for (const v of input.whyNow.filter((x) => x.twin === s.twin.name)) {
    const effect = v.verdict === "still_alive" ? 1 : v.verdict === "gone" ? -1 : 0;
    r *= 1 + FACTOR_EFFECT * effect;
    if (effect) reasons.push(`${words(v.category)}, which hurt it, ${effect > 0 ? "still holds" : "is gone"}`);
  }
  for (const v of input.favorsNow.filter((x) => x.twin === s.twin.name)) {
    const effect = v.verdict === "still_available" ? 1 : v.verdict === "gone" ? -1 : 0;
    r *= 1 + FACTOR_EFFECT * effect;
    if (effect) reasons.push(`${words(v.category)}, which helped it, ${effect > 0 ? "is still available" : "is gone"}`);
  }
  const extra = s.fallen ? nk : nf;
  if (extra) {
    r *= (1 + NEW_FACTOR_EFFECT) ** extra;
    reasons.push(s.fallen ? `${extra} new killer${extra > 1 ? "s" : ""} today make its failure more relevant` : `${extra} new favor${extra > 1 ? "s" : ""} today make its success more relevant`);
  }
  return { relevance: Math.min(4, Math.max(0.25, r)), reasons };
}

// ---------- validation ----------

/**
 * Leave-one-out: for a few real months of each twin (verified or reported, with a
 * real month 12 later), forecast it from the other twins as if that month were
 * "now", and check where the real revenue landed. The factor verdicts are
 * today's, so the check is not blind to what came later; it says so in the notes.
 */
function validate(series: Series[], input: ForecastInput, nk: number, nf: number): Forecast["validation"] {
  const detail: Forecast["validation"]["detail"] = [];
  const real = (m: RevenueMonth | undefined) => m !== undefined && (m.trust === "verified" || m.trust === "reported") && m.revenue > 0;
  for (const s of series) {
    const anchors = s.months.map((_, i) => i).filter((i) => real(s.months[i]) && real(s.months[i + HORIZON]));
    for (const i of spread(anchors, 3)) {
      const level = s.smooth[i]!;
      if (level <= 0) continue;
      const { analogs } = analogsFor(level, series, input, nk, nf, s.twin.name);
      if (analogs.length === 0) continue;
      const values = analogs.map((a) => ({ value: a.path[HORIZON - 1]!, weight: a.weight }));
      const actual = toEurMonth(s, i + HORIZON, input);
      detail.push({ twin: s.twin.name, from: s.months[i]!.month, actual, p10: Math.round(quantile(values, 0.1)), p50: Math.round(quantile(values, 0.5)), p90: Math.round(quantile(values, 0.9)) });
    }
  }
  const inBand = detail.filter((d) => d.actual >= d.p10 && d.actual <= d.p90).length;
  const errors = detail.map((d) => (Math.abs(d.p50 - d.actual) / d.actual) * 100).sort((a, b) => a - b);
  return {
    cases: detail.length,
    inBand,
    coverage: detail.length ? round3(inBand / detail.length) : null,
    medianAbsErrorPct: errors.length ? Math.round(errors[Math.floor(errors.length / 2)]!) : null,
    detail,
  };
}

// ---------- inputs ----------

function ourSeries(traction: Traction | null): { month: string; revenue: number }[] {
  return (traction?.series ?? []).map((p) => ({ month: new Date(p.timestamp).toISOString().slice(0, 7), revenue: p.grossRevenue })).sort((a, b) => a.month.localeCompare(b.month));
}

/**
 * Average of our last (up to) 3 full months since the first sale. In the first
 * month: CREEM's verified MRR when there are subscriptions (a few days of sales
 * would make a wild run rate), else this month's run rate.
 */
function ourLevel(ours: { month: string; revenue: number }[], now: Date, mrr: number): { value: number; basis: string } | null {
  const current = monthOf(now);
  const first = ours.findIndex((m) => m.revenue > 0);
  if (first < 0) return null;
  const full = ours.slice(first).filter((m) => m.month < current);
  if (full.length) {
    const last = full.slice(-3);
    const value = Math.round(last.reduce((s, m) => s + m.revenue, 0) / last.length);
    return value > 0 ? { value, basis: `Average of the last ${last.length} full month${last.length > 1 ? "s" : ""} of CREEM-verified revenue` } : null;
  }
  if (mrr > 0) return { value: mrr, basis: "CREEM-verified MRR (our first month)" };
  const thisMonth = ours.find((m) => m.month === current)?.revenue ?? 0;
  if (thisMonth <= 0) return null;
  return { value: Math.round(thisMonth / Math.max(0.1, elapsedShare(now.toISOString()))), basis: "This month's CREEM-verified revenue, as a monthly run rate" };
}

/** The twins' revenue series, up to the last full month: the current month is partial and would read as a collapse. */
function twinSeries(input: ForecastInput, eurToUsd: number, notes: string[], current: string): Series[] {
  const out: Series[] = [];
  for (const twin of input.twins) {
    const full = input.histories[twin.name];
    if (!full) continue;
    const h = { ...full, months: full.months.filter((m) => m.month < current) };
    if (h.months.length === 0) continue;
    if (toEur(1, h.currency, eurToUsd) === null) {
      notes.push(`${twin.name}: revenue in ${h.currency} can't be compared with ours, left out.`);
      continue;
    }
    const eur = h.months.map((m) => toEur(m.revenue, h.currency, eurToUsd)!);
    const smooth = eur.map((_, i) => {
      const window = eur.slice(Math.max(0, i - 1), i + 2);
      return window.reduce((s, v) => s + v, 0) / window.length;
    });
    const firstKnown = h.months.findIndex((m) => m.trust !== "estimated");
    out.push({ twin, months: h.months, smooth, firstKnown: firstKnown < 0 ? h.months.length : firstKnown, fallen: twin.status === "dead" || twin.status === "pivoted" });
  }
  return out;
}

function toEur(amount: number, currency: string, eurToUsd: number): number | null {
  return currency === "EUR" ? amount : currency === "USD" ? amount / eurToUsd : null;
}

function toEurMonth(s: Series, i: number, input: ForecastInput): number {
  return Math.round(toEur(s.months[i]!.revenue, input.histories[s.twin.name]!.currency, input.eurToUsd ?? DEFAULT_EUR_TO_USD)!);
}

// ---------- maths ----------

/**
 * Weights → shares adding up to 1, none above `cap`. Shares over the cap are cut
 * to it and the excess goes to the others in proportion to their weights, until
 * none is over. With too few twins to respect the cap (fewer than 1/cap), the
 * shares stay as weighted: forcing them equal would throw the weights away.
 */
export function capShares(weights: number[], cap: number): number[] {
  const n = weights.length;
  const total = weights.reduce((a, b) => a + b, 0);
  if (n === 0 || total <= 0) return weights.map(() => 0);
  const shares = weights.map((w) => w / total);
  if (n * cap < 1) return shares;
  const limit = cap;
  const fixed = new Set<number>();
  for (let round = 0; round < n; round++) {
    const over = shares.map((s, i) => (!fixed.has(i) && s > limit + 1e-12 ? i : -1)).filter((i) => i >= 0);
    if (over.length === 0) break;
    for (const i of over) {
      shares[i] = limit;
      fixed.add(i);
    }
    const left = 1 - [...fixed].reduce((a, i) => a + shares[i]!, 0);
    const free = shares.map((_, i) => i).filter((i) => !fixed.has(i));
    const freeWeight = free.reduce((a, i) => a + weights[i]!, 0);
    for (const i of free) shares[i] = freeWeight > 0 ? (left * weights[i]!) / freeWeight : left / free.length;
  }
  return shares;
}

/** Weighted quantile: the smallest value whose cumulative weight reaches q. */
export function quantile(values: { value: number; weight: number }[], q: number): number {
  const sorted = [...values].filter((v) => v.weight > 0).sort((a, b) => a.value - b.value);
  const total = sorted.reduce((s, v) => s + v.weight, 0);
  if (total === 0) return 0;
  let acc = 0;
  for (const v of sorted) {
    acc += v.weight;
    if (acc / total >= q - 1e-9) return v.value;
  }
  return sorted.at(-1)!.value;
}

/** Up to n items spread across the list. */
function spread<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items;
  const step = (items.length - 1) / (n - 1);
  return Array.from({ length: n }, (_, i) => items[Math.round(i * step)]!);
}

function words(category: string): string {
  const w = category.replace(/_/g, " ");
  return w.charAt(0).toUpperCase() + w.slice(1);
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
