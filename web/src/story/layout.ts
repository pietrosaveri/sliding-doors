import type { Twin, WhyNowVerdict } from "../api/types";
import type { Compare, StoryData, TwinCurve } from "./data";
import { branchEnd, centreline, pieceEnd, S_ADVANCE, S_SHIFT, STRAIGHT, type PieceKind, type Pose } from "./kit";

/**
 * Turns the twins' curves (Time Machine history) into a train network made of
 * kit pieces:
 *
 *   - one trunk ("the same idea") that every line leaves from;
 *   - one lane per twin, branching off the trunk with a switch, then drifting
 *     sideways with the twin's momentum (team, hiring, pricing) and ending in a
 *     buffer stop when the twin died;
 *   - our own line, which continues the trunk up to our age and then splits
 *     into two possible futures ("sliding doors").
 *
 * Time runs forward along +y: month m sits at y = m × Y_PER_MONTH on every
 * lane, so trains at the same age are side by side. Twins that survived get
 * lanes on the right, the ones that died or pivoted on the left.
 */
export const Y_PER_MONTH = 0.5;
/** Distance between lane centres: four S-bends, so neighbouring lanes can each drift one step and never touch. */
const LANE_STEPS = 4;
export const LANE_GAP = LANE_STEPS * S_SHIFT;
const MOMENTUM_STEP = 0.33;

export interface PlacedPiece {
  id: string;
  kind: PieceKind;
  pose: Pose;
  /** "trunk", a twin lane id, or a future lane id. */
  owner: string;
  /** Plan-y where the piece starts and ends (used to reveal track just ahead of the trains). */
  y0: number;
  y1: number;
}

export type LaneKind = "ours" | "twin" | "future_win" | "future_lose";

export interface Lane {
  id: string;
  kind: LaneKind;
  label: string;
  status: Twin["status"] | "ours";
  /** -1 left (didn't make it), +1 right (survived), 0 our line. */
  side: -1 | 0 | 1;
  curve: TwinCurve | null;
  proximityBasis?: "revenue" | "price";
  /** Dense centreline, monotonic in y: where a train on this lane is at each y. */
  path: Pose[];
  /** Month the line ends in a buffer stop, or null if it runs on. */
  endMonth: number | null;
}

export interface Network {
  pieces: PlacedPiece[];
  lanes: Lane[];
  /** Departure position on the trunk, before month 0. */
  startY: number;
  /** Last month shown on the timeline. */
  horizonMonth: number;
  /** Our age in months, where the doors open. */
  ourMonth: number;
  /** Which future the evidence points to. */
  favoured: "win" | "lose" | "unclear";
}

export interface NetworkInput {
  curves: TwinCurve[];
  ourMonth: number;
  closestTwin: string | null;
  receipts?: StoryData["receipts"];
  comparison?: Compare | null;
  growthPct: number | null;
  whyNow: Pick<WhyNowVerdict, "verdict">[];
}

/** -1…1: how a twin was doing at a given month, from what its own site showed. */
export function momentum(curve: TwinCurve, month: number): number {
  const seen = curve.points.filter((p) => p.month <= month);
  if (seen.length === 0) return 0;
  const latest = <K extends "teamSize" | "openJobs" | "minPrice">(k: K) => [...seen].reverse().find((p) => p[k] !== null)?.[k] ?? null;
  const first = <K extends "teamSize" | "minPrice">(k: K) => curve.points.find((p) => p[k] !== null)?.[k] ?? null;
  let m = 0;
  // Verified revenue (TrustMRR) is the strongest signal: growth since the first verified month.
  const revs = seen.filter((p) => p.revenue != null);
  if (revs.length >= 2 && revs[0]!.revenue! > 0) m += clamp(Math.log2(revs.at(-1)!.revenue! / revs[0]!.revenue!) / 2, -1, 1);
  const t0 = first("teamSize");
  const t = latest("teamSize");
  if (t0 && t) m += clamp(Math.log2(t / t0) / 2, -1, 1);
  const jobs = latest("openJobs");
  if (jobs !== null) m += jobs > 0 ? 0.25 : -0.15;
  const p0 = first("minPrice");
  const p = latest("minPrice");
  if (p0 !== null && p !== null) m += p > p0 ? 0.2 : p < p0 ? -0.2 : 0;
  if (p === 0) m -= 0.1;
  if (curve.endMonth !== null && month > curve.endMonth - 12) m -= ((month - (curve.endMonth - 12)) / 12) * 1.2;
  return clamp(m, -1, 1);
}

export function buildNetwork(input: NetworkInput): Network {
  const ourMonth = Math.max(0, input.ourMonth);
  const lastMonth = Math.max(ourMonth, ...input.curves.map((c) => Math.max(c.endMonth ?? 0, ...c.points.map((p) => p.month))));
  const horizonMonth = lastMonth + 6;

  // Survivors to the right, the rest to the left; the twin most like us sits closest to our line.
  const winners = input.curves.filter((c) => c.status === "alive" || c.status === "acquired");
  const losers = input.curves.filter((c) => !winners.includes(c));
  // Compare monthly gross receipts only where both businesses have an observation
  // at the same age and in the same currency. Missing months are not zero sales.
  const distances = new Map(input.curves.map((c) => {
    const overlap = c.points.flatMap((p) => {
      const ours = input.receipts?.byMonth[p.month];
      return ours != null && p.revenue != null && p.revenueCurrency
        ? [{ month: p.month, ours, theirs: p.revenue, currency: p.revenueCurrency.toUpperCase() }] : [];
    }).sort((a, b) => a.month - b.month);
    const base = overlap.find((p) => p.ours > 0 && p.theirs > 0);
    const points = overlap.flatMap((p) => {
      let ours = p.ours, theirs = p.theirs;
      if (p.currency !== input.receipts?.currency.toUpperCase()) {
        // Across currencies compare growth from a shared observation, never face values.
        if (!base || p.month <= base.month || p.currency !== base.currency) return [];
        ours /= base.ours;
        theirs /= base.theirs;
      }
      const scale = Math.max(ours, theirs);
      return [{ month: p.month, gap: scale > 0 ? Math.abs(ours - theirs) / scale : 0 }];
    });
    return [c.twin, points] as const;
  }));
  const priceGap = (curve: TwinCurve) => {
    const row = input.comparison?.rows?.find((r) => r.twin === curve.twin);
    return input.receipts && row?.theirsAtSameMonth && row.theirsAtSameMonth.month <= ourMonth &&
      row.theirsAtSameMonth.currency?.toUpperCase() === input.receipts.currency.toUpperCase() ? row.priceGapPct : null;
  };
  const rank = (curve: TwinCurve) => {
    const samples = distances.get(curve.twin)!;
    if (samples.length) return samples.reduce((sum, p) => sum + p.gap, 0) / samples.length;
    const gap = priceGap(curve);
    if (gap != null) return 2 + Math.abs(gap) / (100 + Math.abs(gap));
    return !input.receipts && curve.twin === input.closestTwin ? 3 : 4;
  };
  const byCloseness = (a: TwinCurve, b: TwinCurve) => rank(a) - rank(b) || a.twin.localeCompare(b.twin);
  // The examples at the final fork occupy the two lanes beside our train.
  // All remaining lanes retain their evidence-based similarity order.
  const loser = losers.find((c) => c.twin === input.closestTwin && c.endMonth !== null) ?? losers.find((c) => c.endMonth !== null) ?? null;
  const winner = [...winners].sort((a, b) => b.points.length - a.points.length || byCloseness(a, b))[0] ?? null;
  const branchOrder = (curves: TwinCurve[], example: TwinCurve | null) =>
    [...curves].sort((a, b) => Number(b === example) - Number(a === example) || byCloseness(a, b));
  const sides: { side: -1 | 1; curves: TwinCurve[] }[] = [
    { side: -1, curves: branchOrder(losers, loser) },
    { side: 1, curves: branchOrder(winners, winner) },
  ];

  // Trunk: outermost lanes branch first, one left slot and one right slot per step, back to back. A slot
  // without a lane gets a straight as long as a switch, so two switches on the same side are always exactly
  // one S-bend apart and the lines fan out in step, 0.913 apart (track beds are 0.90 wide).
  const order: ({ curve: TwinCurve; side: -1 | 1; k: number } | null)[] = [];
  const depth = Math.max(...sides.map((s) => s.curves.length), 0);
  for (let k = depth; k >= 1; k--) {
    for (const s of sides) order.push(s.curves[k - 1] ? { curve: s.curves[k - 1]!, side: s.side, k } : null);
    if (k > 1) order.push(null, null);
  }

  const pieces: PlacedPiece[] = [];
  let n = 0;
  const place = (kind: PieceKind, pose: Pose, owner: string): Pose => {
    const end = pieceEnd(kind, pose);
    pieces.push({ id: `p${n++}`, kind, pose, owner, y0: pose.y, y1: end.y });
    return end;
  };

  // Lay the trunk from y = 0 first, then shift it back so every lane reaches its place by month 0.
  const switches: { at: Pose; entry: NonNullable<(typeof order)[number]> }[] = [];
  // Continue the straight track behind the departure point so every car rests
  // on its own section of rail and the sleepers reach beyond the lower edge.
  let cursor: Pose = { x: 0, y: -3 * STRAIGHT, heading: 0 };
  while (cursor.y < 0) cursor = place("track_straight", cursor, "trunk");
  cursor = place("track_straight", cursor, "trunk");
  for (const entry of order) {
    if (!entry) {
      cursor = place("track_straight_sync", cursor, "trunk");
      continue;
    }
    switches.push({ at: cursor, entry });
    cursor = place(entry.side < 0 ? "track_switch_left" : "track_switch_right", cursor, "trunk");
  }
  const needed = Math.max(0, ...switches.map((s) => s.at.y + LANE_STEPS * s.entry.k * S_ADVANCE)) + STRAIGHT;
  const startY = -needed;
  for (const p of pieces) {
    p.pose = { ...p.pose, y: p.pose.y + startY };
    p.y0 += startY;
    p.y1 += startY;
  }
  for (const s of switches) s.at = { ...s.at, y: s.at.y + startY };
  cursor = { ...cursor, y: cursor.y + startY };

  // Our line continues the trunk up to our age.
  const ourY = ourMonth * Y_PER_MONTH;
  while (cursor.y < ourY - 0.01) cursor = place("track_straight", cursor, "trunk");

  const lanes: Lane[] = [];
  const trunkPath = (untilY: number) => pathOf(pieces.filter((p) => p.owner === "trunk" && p.y0 < untilY - 1e-6));

  // Twin lanes.
  for (const s of switches) {
    const { curve, side, k } = s.entry;
    const id = `twin:${curve.twin}`;
    const swKind = side < 0 ? "track_switch_left" : "track_switch_right";
    const branch = branchEnd(swKind, s.at);
    let p = place(side < 0 ? "track_curve_right" : "track_curve_left", branch, id);
    // Out to the lane's base position: LANE_STEPS × k S-bends in total, the switch + curve back was the first.
    for (let i = 1; i < LANE_STEPS * k; i++) p = sBend(place, p, side, id);
    const baseX = side * k * LANE_GAP;
    const endY = curve.endMonth !== null ? curve.endMonth * Y_PER_MONTH : null;
    const stopY = endY ?? horizonMonth * Y_PER_MONTH;
    while (p.y < stopY - 0.01) {
      const month = Math.max(0, p.y / Y_PER_MONTH);
      const m = momentum(curve, month);
      const sample = distances.get(curve.twin)!.slice().reverse().find((p) => p.month <= month);
      const drift = sample && month <= ourMonth
        ? side * (sample.gap < 0.25 ? -1 : sample.gap > 0.65 ? 1 : 0)
        : m > MOMENTUM_STEP ? 1 : m < -MOMENTUM_STEP ? -1 : 0;
      const target = baseX + drift * S_SHIFT;
      const room = stopY - p.y;
      if (p.y >= 0 && Math.abs(target - p.x) > S_SHIFT / 2 && room > S_ADVANCE) p = sBend(place, p, target > p.x ? 1 : -1, id);
      else p = place("track_straight", p, id);
    }
    if (endY !== null) place("track_end", p, id);
    const own = pieces.filter((x) => x.owner === id);
    lanes.push({
      id,
      kind: "twin",
      proximityBasis: distances.get(curve.twin)!.length ? "revenue" : priceGap(curve) != null ? "price" : undefined,
      label: curve.twin,
      status: curve.status,
      side,
      curve,
      path: [...trunkPath(s.at.y), ...centreline(swKind, s.at, "branch"), ...pathOf(own)],
      endMonth: curve.endMonth,
    });
  }

  // Our line, then the two doors: one future shaped like the closest twin that died, one like the best survivor.
  const ourPath = trunkPath(cursor.y);
  const doors = place("track_switch_left", cursor, "trunk");
  lanes.push({ id: "ours", kind: "ours", label: "Us", status: "ours", side: 0, curve: null, path: [...ourPath, ...centreline("track_switch_left", cursor)], endMonth: null });

  const futureMonths = 24;
  // Losing door: branch left, live as long as the closest dead twin had left at our age, then stop.
  {
    const id = "future:lose";
    let p = place("track_curve_right", branchEnd("track_switch_left", cursor), id);
    const left = loser?.endMonth !== null && loser?.endMonth !== undefined ? Math.max(6, loser.endMonth - ourMonth) : 18;
    const stopY = cursor.y + Math.min(left, futureMonths) * Y_PER_MONTH;
    while (p.y < stopY - 0.01) p = place("track_straight", p, id);
    place("track_end", p, id);
    lanes.push({ id, kind: "future_lose", label: loser ? `Like ${loser.twin}` : "The losing curve", status: "dead", side: -1, curve: loser, path: [...centreline("track_switch_left", cursor, "branch"), ...pathOf(pieces.filter((x) => x.owner === id))], endMonth: ourMonth + Math.min(left, futureMonths) });
  }
  // Winning door: straight on, then shift right and keep going.
  {
    const id = "future:win";
    let p = sBend(place, doors, 1, id);
    const stopY = cursor.y + futureMonths * Y_PER_MONTH + 2;
    while (p.y < stopY) p = place("track_straight", p, id);
    lanes.push({ id, kind: "future_win", label: winner ? `Like ${winner.twin}` : "The winning curve", status: "alive", side: 1, curve: winner, path: pathOf(pieces.filter((x) => x.owner === id)), endMonth: null });
  }

  return { pieces, lanes, startY, horizonMonth, ourMonth, favoured: favoured(input) };
}

/** Which door the evidence points to: killers gone or weakening and growing revenue → the winning one. */
export function favoured(input: Pick<NetworkInput, "whyNow" | "growthPct">): Network["favoured"] {
  let score = 0;
  for (const v of input.whyNow) score += v.verdict === "gone" ? 1 : v.verdict === "weaker" ? 0.5 : v.verdict === "still_alive" ? -1 : 0;
  if (input.growthPct !== null) score += input.growthPct > 10 ? 1 : input.growthPct < 0 ? -1 : 0;
  return score > 0.5 ? "win" : score < -0.5 ? "lose" : "unclear";
}

/** Where a train on this path is at plan-y `y` (clamped to the path's ends). */
export function poseAtY(path: Pose[], y: number): Pose {
  if (path.length === 0) return { x: 0, y, heading: 0 };
  if (y <= path[0]!.y) return path[0]!;
  const last = path[path.length - 1]!;
  if (y >= last.y) return last;
  let lo = 0;
  let hi = path.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (path[mid]!.y <= y) lo = mid;
    else hi = mid;
  }
  const a = path[lo]!;
  const b = path[hi]!;
  const t = b.y === a.y ? 0 : (y - a.y) / (b.y - a.y);
  return { x: a.x + (b.x - a.x) * t, y, heading: a.heading + (b.heading - a.heading) * t };
}

function sBend(place: (kind: PieceKind, pose: Pose, owner: string) => Pose, p: Pose, towards: -1 | 1, owner: string): Pose {
  const first = place(towards > 0 ? "track_curve_right" : "track_curve_left", p, owner);
  return place(towards > 0 ? "track_curve_left" : "track_curve_right", first, owner);
}

function pathOf(pieces: PlacedPiece[]): Pose[] {
  return [...pieces].sort((a, b) => a.y0 - b.y0).flatMap((p) => (p.kind === "track_end" ? [] : centreline(p.kind, p.pose)));
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}
