import type { RankedInvestor, StartupFull } from "../app/types";
import { call } from "../app/session";
import type { Killer, StartupDetail, Twin, WhyNowVerdict } from "../api/types";

/** GET /startups/:id/curves (API_CONTRACT.md, F3). */
export interface CurvePoint {
  month: number;
  asOf: string;
  teamSize: number | null;
  openJobs: number | null;
  minPrice: number | null;
  currency: string | null;
  tagline: string | null;
  /** Verified revenue that month (TrustMRR, minor units of revenueCurrency); null on website points. */
  revenue?: number | null;
  revenueCurrency?: string | null;
  trust: "verified" | "filed" | "reported" | "estimated";
  source: string;
}

export interface TwinCurve {
  twin: string;
  status: Twin["status"];
  month0: string;
  points: CurvePoint[];
  endMonth: number | null;
  endTrust?: string;
}

export interface TwinCurves {
  twins: TwinCurve[];
}

/** GET /startups/:id/compare (F12). */
export interface Compare {
  ourMonth: number;
  ourMinPrice: number | null;
  closestTwin: string | null;
  ourRevenue?: { month: number; revenue: number; currency: string } | null;
  rows: { theirRevenueAtSameMonth?: { month: number; revenue: number; currency: string; source: string | null; trust: string } | null; twin: string; status: Twin["status"]; theirsAtSameMonth: CurvePoint | null; stillAliveAtOurAge: boolean; monthsLeftAtOurAge: number | null; priceGapPct: number | null }[];
}

/** Everything the scroll story needs, in one object. */
export interface StoryData {
  startupId: string | null;
  name: string;
  twins: Twin[];
  killers: Killer[];
  whyNow: WhyNowVerdict[];
  curves: TwinCurve[];
  compare: Compare | null;
  /** Our month-over-month growth, from verified CREEM revenue. */
  growthPct: number | null;
  /** Gross receipts by age in completed months, in the store currency. */
  receipts?: { currency: string; byMonth: Record<number, number> };
  /** Our verified MRR in cents (CREEM), for the coins in our cargo wagon. */
  mrr: number;
  profile: { oneLiner: string; sector: string; country: string; codename: string } | null;
  /** True when the curves come from the sample fixture, not the backend. */
  sample: boolean;
  dossier?: {
    research: StartupFull["research"];
    compare: Compare | null;
    investors: RankedInvestor[];
  };
  /** Why the sample is shown (no history yet, or history too thin to draw). */
  sampleReason?: string;
}

async function get<T>(path: string): Promise<T | null> {
  return call<T>(path).catch(() => null);
}

/**
 * Loads one startup's story (as its founder), falling back to the sample
 * curves while the history step hasn't run.
 */
export async function loadStory(startupId: string): Promise<StoryData> {
  const detail = await get<StartupDetail & Pick<StartupFull, "research">>(`/startups/${startupId}`);
  const [curves, compare, investors] = detail ? await Promise.all([
    get<TwinCurves>(`/startups/${detail.id}/curves`),
    get<Compare>(`/startups/${detail.id}/compare`),
    get<RankedInvestor[]>(`/startups/${detail.id}/twin-investors`),
  ]) : [null, null, null];
  const dossier = detail ? { research: detail.research, compare, investors: investors ?? [] } : undefined;
  const real = curves?.twins.filter((t) => t.points.length > 0) ?? [];
  const series = [...(detail?.traction?.series ?? [])].sort((a, b) => a.timestamp - b.timestamp);
  const firstSale = series.find((p) => p.grossRevenue > 0);
  const calendarMonth = (date: number) => {
    const d = new Date(date);
    return d.getUTCFullYear() * 12 + d.getUTCMonth();
  };
  const receipts = detail?.traction && firstSale ? {
    currency: detail.traction.currency,
    byMonth: Object.fromEntries(series.filter((p) => p.timestamp >= firstSale.timestamp && calendarMonth(p.timestamp) < calendarMonth(Date.now()))
      .map((p) => [calendarMonth(p.timestamp) - calendarMonth(firstSale.timestamp), p.grossRevenue])),
  } : undefined;
  const usable = pickCurves(real.map(withEnd).filter(usableCurve));
  if (detail && usable.length >= 2) {
    return {
      startupId: detail.id,
      name: detail.name,
      twins: detail.research.twins ?? [],
      killers: detail.research.killers ?? [],
      whyNow: detail.research.whyNow ?? [],
      curves: usable,
      receipts,
      compare,
      growthPct: detail.traction?.growthPct ?? null,
      mrr: detail.traction?.mrr ?? 0,
      profile: { oneLiner: detail.oneLiner, sector: detail.sector, country: detail.country, codename: detail.codename },
      sample: false,
      dossier,
    };
  }
  const sample = (await import("../dev/sample-story.json")).default as unknown as Omit<StoryData, "sample" | "startupId" | "mrr" | "profile">;
  return {
    ...sample,
    dossier,
    startupId: detail?.id ?? null,
    name: detail?.name ?? sample.name,
    mrr: detail?.traction?.mrr ?? 0,
    profile: detail ? { oneLiner: detail.oneLiner, sector: detail.sector, country: detail.country, codename: detail.codename } : null,
    sample: true,
    sampleReason:
      real.length === 0
        ? "Sample tracks: the twins' history step hasn't run yet"
        : `Sample tracks: only ${usable.length} of ${real.length} twins have enough history to draw`,
  };
}

/**
 * A curve worth drawing: at least two captures spanning six months or more.
 * (A dead twin whose site was first captured after it shut down has one late point, and no story.)
 */
export function usableCurve(c: TwinCurve): boolean {
  if (c.points.length < 2) return false;
  const months = c.points.map((p) => p.month);
  // A twin that died early is a story even with a short history: it ends at a buffer stop.
  return Math.max(...months) - Math.min(...months) >= 6 || (c.endMonth !== null && c.status !== "alive");
}

/** A dead or pivoted twin without an end month ends a few months after its last capture (not running forever). */
export function withEnd(c: TwinCurve): TwinCurve {
  if (c.endMonth !== null || c.status === "alive" || c.status === "acquired" || c.status === "unknown") return c;
  return { ...c, endMonth: Math.max(...c.points.map((p) => p.month)) + 3, endTrust: "estimated" };
}

/** Lanes per side of the track (survivors right, the rest left): beyond this the trains get too small to read. */
export const MAX_PER_SIDE = 4;

/**
 * The best-documented twins on each side: verified revenue (TrustMRR) first,
 * then the number of captures and the months they cover.
 */
export function pickCurves(curves: TwinCurve[]): TwinCurve[] {
  const score = (c: TwinCurve) => {
    const months = c.points.map((p) => p.month);
    return c.points.filter((p) => p.revenue != null).length * 3 + c.points.length + (Math.max(...months) - Math.min(...months)) / 12;
  };
  const survivor = (c: TwinCurve) => c.status === "alive" || c.status === "acquired";
  const best = (list: TwinCurve[]) => [...list].sort((a, b) => score(b) - score(a)).slice(0, MAX_PER_SIDE);
  return [...best(curves.filter((c) => !survivor(c))), ...best(curves.filter(survivor))];
}
