import type { TrustMrrProfile } from "../clients/trustmrr.js";
import type { TwinRevenueHistory } from "./revenue-history.js";
import type { Killer, Twin, TwinSnapshot } from "./scout.js";

/**
 * Fills a twin's missing start year, end year (for a twin that closed) and
 * website from research already stored, and says where each came from in
 * `filledFrom`. Only empty values are filled; what the twins step found stays.
 * Pure: no API calls.
 *
 * - start year: the earliest of its TrustMRR founding date, the first Time
 *   Machine capture of its site, and its first real (verified or reported) revenue month;
 * - end year (dead or pivoted): its latest stated failure date, else the last
 *   Time Machine capture of its site;
 * - website: the one on its TrustMRR profile.
 */
export interface TwinDateSources {
  profiles: Record<string, TrustMrrProfile | null>;
  history: Record<string, TwinSnapshot[]>;
  killers: Killer[];
  revenueHistory: Record<string, TwinRevenueHistory>;
}

export function fillTwinDates(twins: Twin[], from: TwinDateSources): { twins: Twin[]; filled: string[] } {
  const filled: string[] = [];
  const out = twins.map((twin) => {
    const t: Twin = { ...twin, filledFrom: { ...twin.filledFrom } };
    const profile = from.profiles[twin.name] ?? null;
    const captures = (from.history[twin.name] ?? []).map((s) => s.asOf).sort();
    const realMonths = (from.revenueHistory[twin.name]?.months ?? []).filter((m) => m.trust !== "estimated").map((m) => m.month).sort();

    if (t.startYear === null) {
      const candidates = [
        profile?.foundedDate ? { year: Number(profile.foundedDate.slice(0, 4)), source: "TrustMRR founding date" } : null,
        captures[0] ? { year: Number(captures[0].slice(0, 4)), source: "first Time Machine capture of its site" } : null,
        realMonths[0] ? { year: Number(realMonths[0].slice(0, 4)), source: "first revenue figure" } : null,
      ].filter((c): c is { year: number; source: string } => c !== null && Number.isFinite(c.year));
      const earliest = candidates.sort((a, b) => a.year - b.year)[0];
      if (earliest) {
        t.startYear = earliest.year;
        t.filledFrom!.startYear = earliest.source;
        filled.push(`${twin.name}: start ${earliest.year} (${earliest.source})`);
      }
    }

    if (t.endYear === null && (t.status === "dead" || t.status === "pivoted")) {
      const died = from.killers.filter((k) => k.twin === twin.name && k.diedAround).map((k) => k.diedAround!).sort().at(-1);
      const last = captures.at(-1);
      const end = died ? { year: Number(died.slice(0, 4)), source: "stated failure date" } : last ? { year: Number(last.slice(0, 4)), source: "last Time Machine capture of its site" } : null;
      if (end && Number.isFinite(end.year)) {
        t.endYear = end.year;
        t.filledFrom!.endYear = end.source;
        filled.push(`${twin.name}: end ${end.year} (${end.source})`);
      }
    }

    if (!t.url && profile?.website) {
      t.url = profile.website;
      t.filledFrom!.url = "TrustMRR profile";
      filled.push(`${twin.name}: website (TrustMRR profile)`);
    }

    if (Object.keys(t.filledFrom!).length === 0) delete t.filledFrom;
    return t;
  });
  return { twins: out, filled };
}
