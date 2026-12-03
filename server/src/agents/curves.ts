import type { TrustMrrProfile } from "../clients/trustmrr.js";
import type { Traction } from "../domain/traction.js";
import type { Twin, TwinSnapshot } from "./scout.js";

/**
 * Growth curves of the twins (F3) and "you vs your twins" (F12), computed
 * from the twins' captured pages (scout.twinHistory) and our verified traction.
 * Pure functions: no API calls.
 *
 * Month 0 is a public-launch proxy on both sides: for a twin, the first month
 * Time Machine captured its site (or its founding month on TrustMRR, if earlier);
 * for us, the first month with revenue on CREEM.
 *
 * Twins listed on TrustMRR add one verified point per month of revenue: the
 * amount their payment provider recorded (USD cents).
 */

/**
 * How much to trust a point:
 * verified = revenue from a payment provider · filed = official filings ·
 * reported = stated by the company itself (its own pages) · estimated = our approximation.
 */
export type Trust = "verified" | "filed" | "reported" | "estimated";

export interface CurvePoint {
  month: number;
  asOf: string;
  teamSize: number | null;
  openJobs: number | null;
  /** Lowest paid price listed, minor units; 0 when only a free plan was listed; null when no price was found. */
  minPrice: number | null;
  /** Currency symbol or code as written on the page ("$", "€", "USD"…), null when unknown. */
  currency: string | null;
  tagline: string | null;
  /** Revenue that month, minor units (TrustMRR: USD cents); null on website snapshots. */
  revenue: number | null;
  revenueCurrency: string | null;
  trust: Trust;
  source: string | null;
}

export interface TwinCurve {
  twin: string;
  status: Twin["status"];
  month0: string;
  points: CurvePoint[];
  /** Months from month 0 to the twin's end (mid-year of `endYear`), null while it's alive or the year is unknown. */
  endMonth: number | null;
  endTrust: Trust | null;
  /** Set when the twin's revenue comes from TrustMRR. Amounts in USD cents. */
  verifiedRevenue: {
    source: "TrustMRR";
    url: string;
    provider: string | null;
    allTime: number | null;
    last30Days: number | null;
    mrr: number | null;
    syncedAt: string | null;
  } | null;
}

export interface TwinCurves {
  twins: TwinCurve[];
}

export function buildCurves(twins: Twin[], history: Record<string, TwinSnapshot[]>, revenue: Record<string, TrustMrrProfile | null> = {}): TwinCurves {
  const curves: TwinCurve[] = [];
  for (const twin of twins) {
    const snapshots = [...(history[twin.name] ?? [])].sort((a, b) => a.asOf.localeCompare(b.asOf));
    const verified = revenue[twin.name] ?? null;
    const months = verified?.months ?? [];
    if (snapshots.length === 0 && months.length === 0) continue;
    const starts = [
      snapshots[0] ? monthStart(snapshots[0].asOf) : null,
      verified?.foundedDate ? monthStart(verified.foundedDate) : null,
      months[0] ? `${months[0].month}-01` : null,
    ].filter((m): m is string => m !== null);
    const month0 = starts.sort()[0]!;
    const sitePoints: CurvePoint[] = snapshots.map((s) => {
      const price = lowestPrice(s.priceTiers.map((t) => t.price));
      return {
        month: monthsBetween(month0, s.asOf),
        asOf: s.asOf,
        teamSize: s.teamSize,
        openJobs: s.openJobs,
        minPrice: price?.amount ?? null,
        currency: price?.currency ?? null,
        tagline: s.tagline,
        revenue: null,
        revenueCurrency: null,
        trust: "reported" as const,
        source: s.evidence[0]?.url ?? s.sources[0]?.url ?? null,
      };
    });
    const revenuePoints: CurvePoint[] = months.map((m) => ({
      month: monthsBetween(month0, `${m.month}-01`),
      asOf: `${m.month}-01`,
      teamSize: null,
      openJobs: null,
      minPrice: null,
      currency: null,
      tagline: null,
      revenue: m.revenue,
      revenueCurrency: verified!.currency,
      trust: "verified" as const,
      source: verified!.url,
    }));
    const points = [...sitePoints, ...revenuePoints].sort((a, b) => a.month - b.month || a.trust.localeCompare(b.trust));
    const ended = twin.status !== "alive" && twin.endYear !== null;
    curves.push({
      twin: twin.name,
      status: twin.status,
      month0,
      points,
      endMonth: ended ? Math.max(monthsBetween(month0, `${twin.endYear}-07-01`), points[points.length - 1]!.month) : null,
      endTrust: ended ? "estimated" : null,
      verifiedRevenue: verified
        ? {
            source: "TrustMRR",
            url: verified.url,
            provider: verified.provider,
            allTime: verified.revenue.allTime,
            last30Days: verified.revenue.last30Days,
            mrr: verified.mrr,
            syncedAt: verified.syncedAt,
          }
        : null,
    });
  }
  return { twins: curves };
}

export interface Comparison {
  /** Months since our first month with revenue. */
  ourMonth: number;
  /** Our lowest launched price, minor units, or null before launching. */
  ourMinPrice: number | null;
  /** The twin whose lowest price was nearest ours at the same age (null when no prices compare). */
  closestTwin: string | null;
  /** Our gross revenue in our last completed month (month ourMonth − 1), for comparing with the twins' verified revenue. */
  ourRevenue: { month: number; revenue: number; currency: string } | null;
  rows: {
    twin: string;
    status: Twin["status"];
    /** The twin's latest website snapshot at or before our age (its first one if we're younger). */
    theirsAtSameMonth: CurvePoint | null;
    /** The twin's verified revenue (TrustMRR) in the same month of its life as our last completed month, or the latest month before it; null when none. */
    /** Their revenue in the same month of life: verified on TrustMRR first, else from the revenue history (with its trust). */
    theirRevenueAtSameMonth: { month: number; revenue: number; currency: string; source: string | null; trust: "verified" | "reported" | "estimated" } | null;
    stillAliveAtOurAge: boolean;
    /** Months the twin still had left at our age, when it ended. */
    monthsLeftAtOurAge: number | null;
    /** How far our lowest price is above (+) or below (−) theirs, in percent. Currencies are not converted. */
    priceGapPct: number | null;
  }[];
}

/** Returns null before our first sale: there's no month 0 to align to yet. */
/** The parts of a twin's revenue history (agents/revenue-history.ts) the comparison reads. */
export interface RevenueHistoryLike {
  start: string | null;
  currency: string;
  months: { month: string; revenue: number; trust: "verified" | "reported" | "estimated"; source: string | null }[];
}

export function compareWithTwins(traction: Traction | null, curves: TwinCurves, ourPrices: number[], now = new Date(), revenueHistory: Record<string, RevenueHistoryLike> = {}): Comparison | null {
  const firstSale = traction?.series.find((p) => p.grossRevenue > 0);
  if (!firstSale) return null;
  const ourMonth = Math.max(0, monthsBetween(monthStart(new Date(firstSale.timestamp).toISOString()), now.toISOString()));
  const paid = ourPrices.filter((p) => p > 0);
  const ourMinPrice = paid.length ? Math.min(...paid) : null;

  const revenueMonth = ourMonth - 1;
  const ourMonth0 = monthStart(new Date(firstSale.timestamp).toISOString());
  const ourPoint = traction!.series.find((p) => monthsBetween(ourMonth0, new Date(p.timestamp).toISOString()) === revenueMonth);
  const ourRevenue = revenueMonth >= 0 && ourPoint ? { month: revenueMonth, revenue: ourPoint.grossRevenue, currency: traction!.currency } : null;

  const rows = curves.twins.map((c) => {
    const site = c.points.filter((p) => p.trust !== "verified");
    const theirs = [...site].reverse().find((p) => p.month <= ourMonth) ?? site[0] ?? null;
    const paid = [...c.points].reverse().find((p) => p.revenue !== null && p.month <= revenueMonth) ?? null;
    const theirPrice = theirs?.minPrice ?? null;
    // Without a TrustMRR month, the revenue history gives the twin's revenue in that month of its life.
    const history = revenueHistory[c.twin];
    const age = Math.max(0, revenueMonth);
    const fromHistory = history?.start ? history.months.find((m) => monthsBetween(`${history.start}-01`, `${m.month}-01`) === age) : undefined;
    return {
      twin: c.twin,
      status: c.status,
      theirsAtSameMonth: theirs,
      theirRevenueAtSameMonth: paid
        ? { month: paid.month, revenue: paid.revenue!, currency: paid.revenueCurrency ?? "USD", source: paid.source, trust: "verified" as const }
        : fromHistory
          ? { month: age, revenue: fromHistory.revenue, currency: history!.currency, source: fromHistory.source, trust: fromHistory.trust }
          : null,
      stillAliveAtOurAge: c.endMonth === null || c.endMonth > ourMonth,
      monthsLeftAtOurAge: c.endMonth === null ? null : Math.max(0, c.endMonth - ourMonth),
      priceGapPct: ourMinPrice && theirPrice ? Math.round(((ourMinPrice - theirPrice) / theirPrice) * 100) : null,
    };
  });
  const priced = rows.filter((r) => r.priceGapPct !== null);
  const closest = priced.sort((a, b) => Math.abs(a.priceGapPct!) - Math.abs(b.priceGapPct!))[0];
  return { ourMonth, ourMinPrice, closestTwin: closest?.twin ?? null, ourRevenue, rows };
}

/**
 * The lowest paid price among price strings as written on a page ("$29/mo",
 * "€9.99 per month", "Free"), in minor units. 0 when only free plans are listed.
 */
export function lowestPrice(prices: string[]): { amount: number; currency: string | null } | null {
  const parsed = prices.map(parsePrice).filter((p): p is { amount: number; currency: string | null } => p !== null);
  if (parsed.length === 0) return null;
  const paid = parsed.filter((p) => p.amount > 0);
  if (paid.length === 0) return { amount: 0, currency: parsed[0]!.currency };
  return paid.sort((a, b) => a.amount - b.amount)[0]!;
}

export function parsePrice(text: string): { amount: number; currency: string | null } | null {
  if (/\bfree\b/i.test(text) && !/\d/.test(text)) return { amount: 0, currency: null };
  const m = /([$€£]|USD|EUR|GBP)?\s*(\d{1,3}(?:[,.]\d{3})*|\d+)(?:[.,](\d{1,2}))?\s*([$€£]|USD|EUR|GBP)?/i.exec(text);
  if (!m) return null;
  const whole = Number(m[2]!.replace(/[,.]/g, ""));
  const cents = m[3] ? Number(m[3].padEnd(2, "0")) : 0;
  return { amount: whole * 100 + cents, currency: (m[1] ?? m[4] ?? null)?.toUpperCase() ?? null };
}

function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export function monthsBetween(fromIso: string, toIso: string): number {
  const [fy, fm] = [Number(fromIso.slice(0, 4)), Number(fromIso.slice(5, 7))];
  const [ty, tm] = [Number(toIso.slice(0, 4)), Number(toIso.slice(5, 7))];
  return (ty - fy) * 12 + (tm - fm);
}
