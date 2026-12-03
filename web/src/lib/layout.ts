/**
 * World layout. The main line runs along +x (lower-left to upper-right on screen),
 * the train's front sits at mrrToX(mrr). Ghost tracks lie behind it (-z), investor
 * stations in front (+z).
 */
export interface Milestone {
  label: string;
  mrr: number;
}

export const MILESTONES: Milestone[] = [
  { label: "Depot", mrr: 0 },
  { label: "First sale", mrr: 1 },
  { label: "€10 MRR", mrr: 1000 },
  { label: "€25 MRR", mrr: 2500 },
  { label: "€50 MRR", mrr: 5000 },
  { label: "€100 MRR", mrr: 10000 },
  { label: "€250 MRR", mrr: 25000 },
];

export const STATION_X0 = -20;
export const STATION_GAP = 7;
export const TRACK_START = -40;
export const TRACK_END = 30;
export const MAX_WAGONS = 6;

export const stationX = (i: number) => STATION_X0 + i * STATION_GAP;

/** Piecewise linear between milestone stations; a gentle log tail beyond the last one. */
export function mrrToX(mrr: number): number {
  const m = Math.max(0, mrr);
  for (let i = 1; i < MILESTONES.length; i++) {
    const a = MILESTONES[i - 1]!;
    const b = MILESTONES[i]!;
    if (m <= b.mrr) return stationX(i - 1) + ((m - a.mrr) / (b.mrr - a.mrr)) * STATION_GAP;
  }
  const last = MILESTONES[MILESTONES.length - 1]!;
  return Math.min(TRACK_END - 2, stationX(MILESTONES.length - 1) + Math.log2(m / last.mrr) * 3);
}

/** Milestones passed (the depot doesn't count). */
export function milestonesPassed(mrr: number): number {
  return MILESTONES.slice(1).filter((m) => mrr >= m.mrr).length;
}

export const wagonsFor = (mrr: number) => Math.min(MAX_WAGONS, milestonesPassed(mrr));

export function nextMilestone(mrr: number): Milestone | null {
  return MILESTONES.slice(1).find((m) => mrr < m.mrr) ?? null;
}

export const Z = {
  main: 0,
  platform: -2.1,
  signal: -1.25,
  investorStation: 8,
  ghost0: -6.5,
  ghostGap: 3.3,
};

/** Spread investor stations down the line so they never overlap. */
export function investorStationXs(thresholdXs: number[]): number[] {
  const order = thresholdXs.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x);
  const out = new Array<number>(thresholdXs.length);
  let prev = -Infinity;
  for (const { x, i } of order) {
    const want = Math.max(x + 4, prev + 8);
    out[i] = Math.min(want, TRACK_END - 2);
    prev = out[i]!;
  }
  return out;
}

export const ghostZ = (i: number) => Z.ghost0 - i * Z.ghostGap;
