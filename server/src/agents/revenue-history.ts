import * as z from "zod/v4";
import type { KeenableClient, SearchResult } from "../clients/keenable.js";
import { dollarsToCents, parseProfile, type TrustMrrProfile } from "../clients/trustmrr.js";
import { groundEvidence } from "../domain/evidence.js";
import type { Llm } from "./llm.js";
import { formatResults, pickEvenly, toDocs, type Killer, type Twin } from "./scout.js";

/**
 * A twin's revenue month by month, from its start to its end (or today), built
 * from four kinds of data and labelled with how far each month can be trusted:
 *
 * 1. **verified**: the monthly revenue its payment provider recorded, from its
 *    TrustMRR page (the last 12 months), plus older months from archived copies
 *    of that page (Keenable Time Machine).
 * 2. **verified totals**: all-time revenue on the live page and on each archived
 *    copy. They pin down how much revenue fell between two dates, even where the
 *    months themselves aren't public.
 * 3. **reported**: dated revenue figures the company or the press published
 *    ("$12k MRR", "€1M ARR"), found with Keenable and read by Claude. Kept only
 *    with a quote that appears on the retrieved page and contains the number.
 * 4. **estimated**: every other month, interpolated between the known ones and
 *    scaled so each stretch adds up to the verified totals. Where only a total is
 *    known, the stretch is a flat average, and says so.
 */

export type RevenueTrust = "verified" | "reported" | "estimated";

export interface RevenueMonth {
  /** YYYY-MM */
  month: string;
  /** Revenue that month, minor units of `currency`. */
  revenue: number;
  trust: RevenueTrust;
  /** How the value was obtained. */
  basis: "payment_provider" | "reported_figure" | "interpolated" | "average_of_total" | "reference_class";
  /** Page the value comes from (verified and reported months). */
  source: string | null;
  /** Estimated months with measured variability: the smooth estimate before it (see addMeasuredVariability). */
  smooth?: number;
}

/** A revenue figure published on the web, as found and checked. */
export interface ReportedFigure {
  /** YYYY-MM, or YYYY when only the year is stated. */
  period: string;
  kind: "mrr" | "arr" | "monthly_revenue" | "annual_revenue" | "total_to_date";
  /** Amount as stated, minor units of `currency`. */
  amount: number;
  currency: string;
  url: string;
  quote: string;
  /** False when it couldn't be placed on the monthly series (another currency, a total, a year outside the range). */
  used: boolean;
}

/** All-time revenue known at a moment: the live TrustMRR page, or an archived copy. */
export interface RevenueCheckpoint {
  /** Revenue up to the end of this month (YYYY-MM) adds up to `cumulative`. */
  through: string;
  cumulative: number;
  /** When the page showed it (ISO). */
  observedAt: string | null;
  source: string;
}

export interface TwinRevenueHistory {
  twin: string;
  status: Twin["status"];
  /** The series' currency: USD when it comes from TrustMRR. */
  currency: string;
  start: string | null;
  end: string | null;
  months: RevenueMonth[];
  checkpoints: RevenueCheckpoint[];
  figures: ReportedFigure[];
  coverage: { verified: number; reported: number; estimated: number };
  /** What was missing or didn't add up, in plain words. */
  notes: string[];
  /** The month-to-month variability given to its estimated months, as measured on real months (see addMeasuredVariability). */
  variability?: Variability;
}

export interface Variability {
  /** The spread given to estimated months, on a log scale (0.3 ≈ ±30%): the measured one, capped. */
  sigma: number;
  /** The spread of real months around their local trend, as measured (null when the default was used). */
  measuredSigma: number | null;
  /** How many real months it was measured on; 0 when the default was used. */
  samples: number;
  /** "measured", "capped" (measured above the cap for estimates), or "default" (too few real consecutive months). */
  basis: "measured" | "capped" | "default";
}

// ---------- the agent ----------

const FigureSchema = z.object({
  figures: z.array(
    z.object({
      period: z.string().describe("The month the figure describes as YYYY-MM, or YYYY when only the year is given. If the text doesn't say, use the publication month of that result"),
      kind: z.enum(["mrr", "arr", "monthly_revenue", "annual_revenue", "total_to_date"]),
      amount: z.number().describe("The amount as written, in major units: 12000 for $12k, 1200000 for $1.2M"),
      currency: z.string().describe("ISO code such as USD, EUR, GBP"),
      url: z.string().describe("A URL copied exactly from the search results"),
      quote: z.string().describe("Words copied verbatim from that result, including the number"),
    }),
  ),
});

export class RevenueHistorian {
  constructor(
    private readonly keenable: KeenableClient,
    private readonly llm: Llm,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Builds one twin's history. `profile` is its TrustMRR profile, when it has one. */
  async forTwin(twin: Twin, profile: TrustMrrProfile | null, killers: Killer[] = []): Promise<TwinRevenueHistory> {
    const notes: string[] = [];
    // Pages that copy today's numbers crowd the results; a second search looks only before the verified window.
    const windowStart = profile?.months[0]?.month ?? null;
    const [archive, figures] = await Promise.all([
      profile ? this.archived(profile, notes) : Promise.resolve([]),
      this.reportedFigures(twin, notes, windowStart),
    ]);
    const currency = profile ? "USD" : majorityCurrency(figures) ?? "USD";

    const verified = new Map<string, { revenue: number; source: string }>();
    for (const page of archive) for (const m of page.months) verified.set(m.month, { revenue: m.revenue, source: page.url });
    // The live page wins over older copies.
    if (profile) for (const m of profile.months) verified.set(m.month, { revenue: m.revenue, source: profile.url });

    const checkpoints: RevenueCheckpoint[] = [];
    if (profile && profile.revenue.allTime !== null && profile.months.length) {
      checkpoints.push({ through: profile.months.at(-1)!.month, cumulative: profile.revenue.allTime, observedAt: profile.syncedAt, source: profile.url });
    }
    for (const page of archive) {
      if (page.allTime === null) continue;
      // A total seen on the 22nd includes 21 days of that month. When the month's revenue is
      // known, take that part out and count the total up to the end of the month before.
      const month = page.capturedAt.slice(0, 7);
      const known = verified.get(month);
      const checkpoint = known
        ? { through: addMonths(month, -1), cumulative: page.allTime - Math.round(known.revenue * elapsedShare(page.capturedAt)) }
        : { through: page.through, cumulative: page.allTime };
      checkpoints.push({ ...checkpoint, observedAt: page.capturedAt, source: page.url });
    }

    const reportedLevels = new Map<string, { revenue: number; source: string }[]>();
    for (const f of figures) {
      const level = monthlyLevel(f, currency);
      // A month the payment provider already gives needs no reported figure.
      f.used = level !== null && !verified.has(level.month);
      if (level && f.used) reportedLevels.set(level.month, [...(reportedLevels.get(level.month) ?? []), { revenue: level.revenue, source: f.url }]);
    }
    const reported = new Map([...reportedLevels].map(([month, list]) => [month, { revenue: median(list.map((l) => l.revenue)), source: list[0]!.source }]));
    for (const [month, list] of reportedLevels) {
      const values = list.map((l) => l.revenue);
      if (Math.max(...values) > 2 * Math.min(...values)) {
        notes.push(`${month}: sources disagree (${values.map((v) => Math.round(v / 100).toLocaleString("en-US")).join(" vs ")} ${currency} a month); shown as their median.`);
      }
    }

    const known = [...verified.keys(), ...reported.keys()].sort();
    const fallen = twin.status === "dead" || twin.status === "pivoted";
    const start = profile?.foundedDate?.slice(0, 7) ?? (twin.startYear ? `${twin.startYear}-01` : null) ?? known[0] ?? null;
    const lastKnown = known.at(-1) ?? null;
    const death = fallen ? deathMonth(twin, killers) : null;
    const end = latest([death, lastKnown, profile ? monthOf(this.now()) : null]);
    if (!start || !end || known.length === 0) {
      notes.push("No revenue figure found: no history can be drawn.");
      return { twin: twin.name, status: twin.status, currency, start, end, months: [], checkpoints, figures, coverage: { verified: 0, reported: 0, estimated: 0 }, notes };
    }

    const months = reconstruct({ start: earliest([start, known[0]!])!, end, verified, reported, checkpoints, declineToZero: fallen, notes });
    return {
      twin: twin.name,
      status: twin.status,
      currency,
      start: months[0]?.month ?? start,
      end,
      months,
      checkpoints: dedupeCheckpoints(checkpoints),
      figures,
      coverage: {
        verified: months.filter((m) => m.trust === "verified").length,
        reported: months.filter((m) => m.trust === "reported").length,
        estimated: months.filter((m) => m.trust === "estimated").length,
      },
      notes,
    };
  }

  /** Older copies of the twin's TrustMRR page (Time Machine): more months, and all-time totals at past dates. */
  private async archived(profile: TrustMrrProfile, notes: string[]): Promise<ArchivedPage[]> {
    const urls = [`https://trustmrr.com/startup/${profile.slug}.md`, `https://trustmrr.com/startup/${profile.slug}`];
    try {
      const listed = await Promise.all(urls.map(async (url) => (await this.keenable.timeMachineVersions(url, { collapse: "month" })).map((v) => ({ url, at: v.acquired_at }))));
      const captures = pickEvenly(listed.flat().sort((a, b) => a.at.localeCompare(b.at)), 8);
      const pages = await Promise.all(
        captures.map(async (c) => {
          const [page] = await this.keenable.timeMachineFetch([c.url], c.at).catch(() => []);
          return page?.status === "ok" && page.content ? parseArchivedPage(page.content, page.acquired_at ?? c.at, c.url) : null;
        }),
      );
      return pages.filter((p): p is ArchivedPage => p !== null);
    } catch (err) {
      notes.push(`Archived TrustMRR pages unavailable: ${err instanceof Error ? err.message : String(err)}`);
      return [];
    }
  }

  /** Dated revenue figures published about the twin, each checked against its page and its own quote. */
  private async reportedFigures(twin: Twin, notes: string[], before: string | null): Promise<ReportedFigure[]> {
    const queries = [`${twin.name} MRR revenue`, `${twin.name} ARR annual revenue`, `${twin.name} revenue per month founder`];
    const searches = [
      ...queries.map((query) => ({ query, mode: "pro" as const, maxResults: 8 })),
      ...(before ? [`${twin.name} revenue`, `${twin.name} MRR`].map((query) => ({ query, mode: "pro" as const, maxResults: 8, publishedBefore: `${before}-01` })) : []),
    ];
    const batches = await Promise.all(searches.map((search) => this.keenable.search(search).catch(() => [] as SearchResult[])));
    const seen = new Set<string>();
    const results = batches.flat().filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true)));
    if (results.length === 0) {
      notes.push("No web results about its revenue.");
      return [];
    }
    const out = await this.llm.json(FigureSchema, {
      system:
        "List the revenue figures these search results state about this one company's own revenue: MRR, ARR, revenue in a month, revenue in a year, or total revenue to date. Use only the results. Skip funding amounts, valuations, prices, user counts, and other companies' figures. Every figure needs a verbatim quote from its result that contains the number. Return an empty list when there is none.",
      user: `Company: ${twin.name}${twin.url ? ` (${twin.url})` : ""}. ${twin.similarity}\n\nSearch results:\n${formatResults(results)}`,
      effort: "low",
    });
    const docs = toDocs(results);
    const checked: ReportedFigure[] = [];
    let dropped = 0;
    for (const f of out.figures) {
      const grounded = groundEvidence([{ url: f.url, quote: f.quote }], docs)[0];
      const amount = Math.round(f.amount * 100);
      // A namesake ("AI Suite" for "AI SuitUp") must not lend its figures: the page or the quote has to name the twin.
      const page = docs.find((d) => d.url === grounded?.url)?.text ?? "";
      const named = nameKey(f.quote).includes(nameKey(twin.name)) || nameKey(page).includes(nameKey(twin.name));
      if (!grounded || !named || !/^\d{4}(-\d{2})?$/.test(f.period) || amount <= 0 || !amountsIn(f.quote).some((a) => Math.abs(a - f.amount) <= f.amount * 0.02)) {
        dropped++;
        continue;
      }
      checked.push({ period: f.period, kind: f.kind, amount, currency: f.currency.toUpperCase(), url: grounded.url, quote: f.quote, used: false });
    }
    if (dropped) notes.push(`${dropped} figure${dropped > 1 ? "s" : ""} dropped: the quote wasn't on the page, didn't contain the number, or wasn't about this company.`);
    return checked;
  }
}

// ---------- twins with no figure ----------

/** A closed twin underperformed the twins with data: its estimate runs at this share of the typical curve. */
const FALLEN_SCALE = 0.5;
/** It fades to zero over this last share of its life. */
const FADE_SHARE = 0.4;
/** Lifetime assumed when its start is unknown. */
const DEFAULT_LIFETIME_MONTHS = 24;

/**
 * Twins without any revenue figure get an estimate from the twins that have one:
 * the typical curve (median revenue at each month of age), over the twin's own
 * lifetime. A twin that closed runs at half the typical level and fades to zero
 * by its closure; one still operating follows the typical curve up to today.
 * Every such month is `estimated`, with basis `reference_class` and no source.
 * Recomputed on every call, from the twins with real data only.
 */
export function fillFromReferenceClass(twins: Twin[], histories: Record<string, TwinRevenueHistory>, killers: Killer[], now: Date): Record<string, TwinRevenueHistory> {
  const real = Object.values(histories).filter((h) => h.months.length > 0 && !h.months.some((m) => m.basis === "reference_class"));
  const currency = majorityCurrency(real.map((h) => ({ currency: h.currency }) as ReportedFigure)) ?? "USD";
  const curves = real.filter((h) => h.currency === currency).map((h) => h.months.map((m) => m.smooth ?? m.revenue));
  if (curves.length === 0) return histories;
  const longest = Math.max(...curves.map((c) => c.length));
  const typical = Array.from({ length: longest }, (_, age) => median(curves.filter((c) => age < c.length).map((c) => c[age]!)));

  const out = { ...histories };
  for (const twin of twins) {
    const had = histories[twin.name];
    if (had && had.months.length > 0 && !had.months.some((m) => m.basis === "reference_class")) continue;
    const fallen = twin.status === "dead" || twin.status === "pivoted";
    const closed = fallen || twin.status === "acquired" ? deathMonth(twin, killers) : null;
    const end = closed ?? monthOf(now);
    let start = twin.startYear ? `${twin.startYear}-01` : addMonths(end, -DEFAULT_LIFETIME_MONTHS);
    if (start >= end) start = addMonths(end, -12);
    const span = monthRange(start, end);
    const life = span.length - 1;
    const months: RevenueMonth[] = span.map((month, age) => {
      const base = typical[Math.min(age, longest - 1)]!;
      const fade = !fallen || age <= life * (1 - FADE_SHARE) ? 1 : Math.max(0, (life - age) / (life * FADE_SHARE));
      return { month, revenue: Math.round(base * (fallen ? FALLEN_SCALE * fade : 1)), trust: "estimated", basis: "reference_class", source: null };
    });
    if (fallen) months[months.length - 1]!.revenue = 0;
    out[twin.name] = {
      twin: twin.name,
      status: twin.status,
      currency,
      start,
      end,
      months,
      checkpoints: had?.checkpoints ?? [],
      figures: had?.figures ?? [],
      coverage: { verified: 0, reported: 0, estimated: months.length },
      notes: [...(had?.notes.filter((n) => !n.startsWith("No revenue figure found")) ?? []), `No revenue figure found: estimated from the typical curve of the ${curves.length} twins with data, over its own lifetime.`],
    };
  }
  return out;
}

// ---------- variability ----------

/** Below this many measured months, the default variability is used. */
const MIN_VARIABILITY_SAMPLES = 6;
const DEFAULT_SIGMA = 0.2;
/**
 * Estimates never swing more than this: the twins mostly sell one-time purchases,
 * whose months jump more than a subscription business's, and a few volatile months
 * of one twin shouldn't set every estimate.
 */
const MAX_ESTIMATE_SIGMA = 0.3;

/**
 * How much real monthly revenue moves around its trend in this market: for every
 * run of three consecutive real months (verified or reported, all positive, not
 * the current partial month), the middle month's distance from the run's mean on
 * a log scale. Their standard deviation is the measured spread; estimates get it
 * capped at 30% (and at least 5%); with fewer than 6 samples, the default (20%).
 */
export function measureVariability(histories: Record<string, TwinRevenueHistory>, now: Date): Variability {
  const current = monthOf(now);
  const residuals: number[] = [];
  for (const h of Object.values(histories)) {
    const real = new Map(h.months.filter((m) => m.trust !== "estimated" && m.revenue > 0 && m.month < current).map((m) => [m.month, m.revenue]));
    for (const [month, value] of real) {
      const prev = real.get(addMonths(month, -1));
      const next = real.get(addMonths(month, 1));
      if (prev === undefined || next === undefined) continue;
      const logs = [prev, value, next].map(Math.log);
      residuals.push(logs[1]! - (logs[0]! + logs[1]! + logs[2]!) / 3);
    }
  }
  if (residuals.length < MIN_VARIABILITY_SAMPLES) return { sigma: DEFAULT_SIGMA, measuredSigma: null, samples: 0, basis: "default" };
  const mean = residuals.reduce((a, b) => a + b, 0) / residuals.length;
  // A three-month mean includes the month itself, which hides part of its swing: scale back by 3/2.
  const sd = Math.sqrt(residuals.reduce((a, r) => a + (r - mean) ** 2, 0) / (residuals.length - 1)) * 1.5;
  const measured = Math.round(sd * 1000) / 1000;
  return { sigma: Math.round(Math.min(MAX_ESTIMATE_SIGMA, Math.max(0.05, sd)) * 1000) / 1000, measuredSigma: measured, samples: residuals.length, basis: sd > MAX_ESTIMATE_SIGMA ? "capped" : "measured" };
}

/**
 * Gives every estimated month the variability real months show (multiplicative,
 * mean-preserving noise, deterministic per twin and month), keeping the smooth
 * estimate in `smooth`. Verified and reported months are never touched; months at
 * zero stay at zero; and each stretch between two verified totals still adds up
 * exactly. Recomputed from `smooth`, so running it again changes nothing.
 */
export function addMeasuredVariability(histories: Record<string, TwinRevenueHistory>, variability: Variability): Record<string, TwinRevenueHistory> {
  const out: Record<string, TwinRevenueHistory> = {};
  for (const [name, h] of Object.entries(histories)) {
    const months = h.months.map((m) => (m.trust === "estimated" ? { ...m, smooth: m.smooth ?? m.revenue } : m));
    const varied = months.map((m) => (m.trust === "estimated" && m.smooth! > 0 ? m.smooth! * Math.exp(variability.sigma * normal(`${name}|${m.month}`) - variability.sigma ** 2 / 2) : m.revenue));
    // Each stretch between verified totals keeps its sum.
    let prev = h.start ? addMonths(h.start, -1) : "";
    for (const cp of h.checkpoints) {
      const idx = months.map((m, i) => (m.trust === "estimated" && m.month > prev && m.month <= cp.through ? i : -1)).filter((i) => i >= 0);
      const before = idx.reduce((s, i) => s + months[i]!.smooth!, 0);
      const after = idx.reduce((s, i) => s + varied[i]!, 0);
      if (after > 0) for (const i of idx) varied[i] = (varied[i]! * before) / after;
      prev = cp.through;
    }
    out[name] = {
      ...h,
      months: months.map((m, i) => (m.trust === "estimated" ? { ...m, revenue: Math.max(0, Math.round(varied[i]!)) } : m)),
      variability,
    };
  }
  return out;
}

/** A standard normal number that is always the same for the same key (seeded Box-Muller). */
function normal(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619) >>> 0;
  const next = () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const u = Math.max(next(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
}

// ---------- archived pages ----------

export interface ArchivedPage {
  url: string;
  capturedAt: string;
  /** The month the all-time total is counted up to (see `throughMonth`). */
  through: string;
  allTime: number | null;
  last30Days: number | null;
  months: { month: string; revenue: number }[];
}

/**
 * Reads an archived TrustMRR page. The Markdown profile has the monthly table;
 * the HTML page (as text) only has the headline numbers: "$3,182 last 30 days",
 * "All-time revenue $640,011".
 */
export function parseArchivedPage(text: string, capturedAt: string, url: string): ArchivedPage | null {
  if (/## Revenue/.test(text)) {
    const p = parseProfile(url.replace(/^.*\/startup\/|\.md$/g, ""), text, url);
    return { url, capturedAt, through: throughMonth(capturedAt), allTime: p.revenue.allTime, last30Days: p.revenue.last30Days, months: p.months };
  }
  const allTime = /All-time revenue\s*(\$\s*[\d,]+(?:\.\d+)?)/i.exec(text)?.[1];
  const last30 = /(\$\s*[\d,]+(?:\.\d+)?)\s*last 30 days/i.exec(text)?.[1];
  if (!allTime && !last30) return null;
  return { url, capturedAt, through: throughMonth(capturedAt), allTime: allTime ? dollarsToCents(allTime) : null, last30Days: last30 ? dollarsToCents(last30) : null, months: [] };
}

/**
 * A total seen mid-month covers part of that month. Seen in its second half, we
 * count it up to that month; in its first half, up to the month before.
 */
export function throughMonth(iso: string): string {
  const day = Number(iso.slice(8, 10));
  return day >= 16 ? iso.slice(0, 7) : addMonths(iso.slice(0, 7), -1);
}

/** How much of its month had passed at this moment (0–1). */
export function elapsedShare(iso: string): number {
  const d = new Date(iso);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  return Math.min(1, Math.max(0, (d.getTime() - start) / (next - start)));
}

// ---------- figures ----------

/** Every money amount in a text, in major units: "$12k" → 12000, "€1.2M" → 1200000, "5,000" → 5000. */
export function amountsIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/(\d{1,3}(?:[,.]\d{3})+|\d+(?:\.\d+)?)\s*(k|thousand|m|mm|million|b|billion)?\b/gi)) {
    const raw = m[1]!;
    // "1,200" and "1.200" are thousands; "1.2" is a decimal.
    const n = /^\d{1,3}([,.])\d{3}(\1\d{3})*$/.test(raw) ? Number(raw.replace(/[,.]/g, "")) : Number(raw.replace(/,/g, ""));
    const unit = (m[2] ?? "").toLowerCase();
    const mult = unit.startsWith("k") || unit === "thousand" ? 1e3 : unit === "m" || unit === "mm" || unit === "million" ? 1e6 : unit.startsWith("b") ? 1e9 : 1;
    if (Number.isFinite(n)) out.push(n * mult);
  }
  return out;
}

/** The monthly revenue a figure implies, and for which month; null when it can't be placed. */
export function monthlyLevel(f: ReportedFigure, currency: string): { month: string; revenue: number } | null {
  if (f.currency !== currency) return null;
  const month = f.period.length === 4 ? `${f.period}-06` : f.period;
  switch (f.kind) {
    case "mrr":
    case "monthly_revenue":
      return { month, revenue: f.amount };
    case "arr":
      return { month, revenue: Math.round(f.amount / 12) };
    case "annual_revenue":
      return { month: `${f.period.slice(0, 4)}-06`, revenue: Math.round(f.amount / 12) };
    case "total_to_date":
      return null;
  }
}

// ---------- reconstruction ----------

export interface ReconstructInput {
  start: string;
  end: string;
  verified: Map<string, { revenue: number; source: string }>;
  reported: Map<string, { revenue: number; source: string }>;
  checkpoints: RevenueCheckpoint[];
  /** A dead or pivoted twin's revenue runs down to zero by its end month. */
  declineToZero: boolean;
  notes: string[];
}

/**
 * One value per month from `start` to `end`. Verified months are kept as they
 * are, then reported ones; every other month is interpolated between its known
 * neighbours (from zero before the start; down to zero at the end of a twin that
 * died, flat after the last figure otherwise). Then, between two verified
 * totals, the estimated months are scaled so the stretch adds up exactly; a
 * stretch with no known month inside is spread evenly (its shape is unknown).
 */
export function reconstruct(input: ReconstructInput): RevenueMonth[] {
  const span = monthRange(input.start, input.end);
  const known = new Map<string, RevenueMonth>();
  for (const month of span) {
    const v = input.verified.get(month);
    const r = input.reported.get(month);
    if (v) known.set(month, { month, revenue: v.revenue, trust: "verified", basis: "payment_provider", source: v.source });
    else if (r) known.set(month, { month, revenue: r.revenue, trust: "reported", basis: "reported_figure", source: r.source });
  }

  const anchors = [...known.values()];
  const months: RevenueMonth[] = span.map((month, i) => {
    const k = known.get(month);
    if (k) return k;
    const before = [...anchors].reverse().find((a) => a.month < month);
    const after = anchors.find((a) => a.month > month);
    const left = before ? { i: span.indexOf(before.month), v: before.revenue } : { i: -1, v: 0 };
    const right = after ? { i: span.indexOf(after.month), v: after.revenue } : input.declineToZero ? { i: span.length - 1, v: 0 } : { i, v: left.v };
    const t = right.i === left.i ? 0 : (i - left.i) / (right.i - left.i);
    return { month, revenue: left.v + (right.v - left.v) * t, trust: "estimated", basis: "interpolated", source: null };
  });

  // Fit the estimated months to the verified totals, stretch by stretch. A month
  // between two known values has a shape (the line between them); a month with
  // no known value on one side (before the first figure, after the last) has
  // none, so it only gets an even share of what the total leaves.
  const between = (month: string) => anchors.some((a) => a.month < month) && anchors.some((a) => a.month > month);
  const points = dedupeCheckpoints(input.checkpoints);
  let prev = { through: addMonths(input.start, -1), cumulative: 0 };
  for (const cp of points) {
    const inStretch = months.filter((m) => m.month > prev.through && m.month <= cp.through);
    const target = cp.cumulative - prev.cumulative;
    const fixed = inStretch.filter((m) => m.trust !== "estimated").reduce((s, m) => s + m.revenue, 0);
    const shaped = inStretch.filter((m) => m.trust === "estimated" && between(m.month));
    const free = inStretch.filter((m) => m.trust === "estimated" && !between(m.month));
    const remaining = target - fixed;
    const shapedSum = shaped.reduce((s, m) => s + m.revenue, 0);
    const range = `${prev.through} to ${cp.through}`;
    if (shaped.length + free.length === 0) {
      // Small gaps come from where the provider's day ends; only a real mismatch is worth a note.
      if (Math.abs(remaining) > Math.max(100, target * 0.05)) input.notes.push(`${range}: the verified months and the verified total differ by ${Math.round(remaining) / 100}.`);
    } else if (remaining < 0) {
      input.notes.push(`${range}: the known months already add up to more than the verified total; the estimated months there are set to zero.`);
      for (const m of [...shaped, ...free]) m.revenue = 0;
    } else if (free.length > 0 && remaining >= shapedSum) {
      for (const m of free) {
        m.revenue = (remaining - shapedSum) / free.length;
        m.basis = "average_of_total";
      }
      input.notes.push(`${free[0]!.month} to ${free.at(-1)!.month}: only the total is known there, shown as a flat average.`);
    } else {
      // The shaped months alone reach the total (or there are no others): scale them to it.
      for (const m of shaped) m.revenue = shapedSum > 0 ? (m.revenue * remaining) / shapedSum : remaining / shaped.length;
      for (const m of free) m.revenue = 0;
      if (free.length) input.notes.push(`${range}: the figures already account for the whole verified total; months without a figure nearby are set to zero.`);
    }
    prev = cp;
  }
  return months.map((m) => ({ ...m, revenue: Math.max(0, Math.round(m.revenue)) }));
}

/** One checkpoint per month (the latest seen), in order, dropping any total lower than an earlier one. */
function dedupeCheckpoints(list: RevenueCheckpoint[]): RevenueCheckpoint[] {
  const byMonth = new Map<string, RevenueCheckpoint>();
  for (const cp of list) {
    const had = byMonth.get(cp.through);
    if (!had || (cp.observedAt ?? "") > (had.observedAt ?? "")) byMonth.set(cp.through, cp);
  }
  const out: RevenueCheckpoint[] = [];
  for (const cp of [...byMonth.values()].sort((a, b) => a.through.localeCompare(b.through))) {
    if (out.length && cp.cumulative < out.at(-1)!.cumulative) continue;
    out.push(cp);
  }
  return out;
}

// ---------- small helpers ----------

/** When a fallen twin stopped: the latest stated failure date, else the middle of its end year. */
function deathMonth(twin: Twin, killers: Killer[]): string | null {
  const dates = killers.filter((k) => k.twin === twin.name && k.diedAround).map((k) => k.diedAround!.slice(0, 7)).sort();
  return dates.at(-1) ?? (twin.endYear ? `${twin.endYear}-06` : null);
}

/** "AI SuitUp" → "aisuitup": for spotting the twin's name in a page. */
function nameKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function majorityCurrency(figures: ReportedFigure[]): string | null {
  const counts = new Map<string, number>();
  for (const f of figures) counts.set(f.currency, (counts.get(f.currency) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}

export function monthOf(d: Date): string {
  return d.toISOString().slice(0, 7);
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

function latest(list: (string | null)[]): string | null {
  return list.filter((x): x is string => Boolean(x)).sort().at(-1) ?? null;
}

function earliest(list: (string | null)[]): string | null {
  return list.filter((x): x is string => Boolean(x)).sort()[0] ?? null;
}
