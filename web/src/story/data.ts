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
  rows: { twin: string; status: Twin["status"]; theirsAtSameMonth: CurvePoint | null; stillAliveAtOurAge: boolean; monthsLeftAtOurAge: number | null; priceGapPct: number | null }[];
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
  /** True when the curves come from the sample fixture, not the backend. */
  sample: boolean;
}

async function get<T>(path: string): Promise<T | null> {
  const res = await fetch(`/api${path}`).catch(() => null);
  return res?.ok ? ((await res.json()) as T) : null;
}

/**
 * Loads the story for `?startup=<id>` (or the first startup with research),
 * falling back to the sample curves while the history step hasn't run.
 */
export async function loadStory(): Promise<StoryData> {
  const wanted = new URLSearchParams(location.search).get("startup");
  const startups = (await get<{ id: string }[]>("/startups")) ?? [];
  let detail: StartupDetail | null = null;
  for (const s of wanted ? [{ id: wanted }] : startups) {
    detail = await get<StartupDetail>(`/startups/${s.id}`);
    if (detail?.research.twins?.length) break;
  }
  const curves = detail ? await get<TwinCurves>(`/startups/${detail.id}/curves`) : null;
  const compare = detail ? await get<Compare>(`/startups/${detail.id}/compare`) : null;
  const real = curves?.twins.filter((t) => t.points.length > 0) ?? [];
  if (detail && real.length > 0) {
    return {
      startupId: detail.id,
      name: detail.name,
      twins: detail.research.twins ?? [],
      killers: detail.research.killers ?? [],
      whyNow: detail.research.whyNow ?? [],
      curves: real,
      compare,
      growthPct: detail.traction?.growthPct ?? null,
      sample: false,
    };
  }
  const sample = (await import("../dev/sample-story.json")).default as unknown as Omit<StoryData, "sample" | "startupId">;
  return { ...sample, startupId: detail?.id ?? null, name: detail?.name ?? sample.name, sample: true };
}
