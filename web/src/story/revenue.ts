import type { TwinCurve } from "./data";

/**
 * Coins in each train's cargo wagon. Ours come from verified revenue (CREEM);
 * the twins' are an estimate from what their own sites showed (team size and
 * whether they charged), because their revenue isn't public. The bubbles say so.
 */
export const MAX_COINS = 16;

/** Our coins from verified MRR (cents): grows quickly at first, then slowly. */
export function ourCoins(mrrCents: number): number {
  if (mrrCents <= 0) return 0;
  return clamp(Math.round(Math.log2(1 + mrrCents / 100 / 4) * 2), 1, MAX_COINS);
}

/** A twin's coins at a month of its life: rise and fall with team and pricing; empty once it stopped. */
export function twinCoins(curve: TwinCurve, month: number): number {
  if (curve.endMonth !== null && month >= curve.endMonth) return 0;
  const seen = curve.points.filter((p) => p.month <= month);
  // Verified revenue (TrustMRR) when the twin has it: the real thing, not an estimate.
  const verified = [...seen].reverse().find((p) => p.revenue != null);
  if (verified) return clamp(Math.round(Math.log2(1 + verified.revenue! / 100 / 50) * 2), verified.revenue! > 0 ? 1 : 0, MAX_COINS);
  const latest = <K extends "teamSize" | "minPrice">(k: K) => [...seen].reverse().find((p) => p[k] !== null)?.[k] ?? null;
  const team = latest("teamSize") ?? curve.points.find((p) => p.teamSize !== null)?.teamSize ?? 2;
  const price = latest("minPrice");
  const charges = price !== null && price > 0 ? 1 : 0.4;
  let coins = Math.log2(1 + team * charges) * 2.2;
  // The last months before shutting down: the cart empties.
  if (curve.endMonth !== null && month > curve.endMonth - 6) coins *= (curve.endMonth - month) / 6;
  return clamp(Math.round(coins), 0, MAX_COINS);
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}
