import type { Traction } from "./traction.js";

/** An investor's rules. A startup matches when every rule that is set holds. */
export interface Thesis {
  sectors?: string[];
  countries?: string[];
  /** Minimum MRR in minor units. */
  minMrr?: number;
  minGrowthPct?: number;
  maxChurnPct?: number;
  minActiveSubscriptions?: number;
  /** Minimum paying customers verified by CREEM (one-time buyers count too): a milestone like "3 paying companies". */
  minCustomers?: number;
}

export interface StartupFacts {
  sector: string;
  country: string;
  traction: Traction;
}

export interface ThesisCheck {
  matches: boolean;
  /** One line per rule, so the investor sees why. */
  reasons: { rule: string; ok: boolean; detail: string }[];
}

export function checkThesis(thesis: Thesis, startup: StartupFacts): ThesisCheck {
  const t = startup.traction;
  const reasons: ThesisCheck["reasons"] = [];
  const add = (rule: string, ok: boolean, detail: string) => reasons.push({ rule, ok, detail });

  if (thesis.sectors?.length) {
    add("sector", thesis.sectors.map(lc).includes(lc(startup.sector)), startup.sector);
  }
  if (thesis.countries?.length) {
    add("country", thesis.countries.map(lc).includes(lc(startup.country)), startup.country);
  }
  if (thesis.minMrr !== undefined) {
    add("mrr", t.mrr >= thesis.minMrr, `${t.mrr} ≥ ${thesis.minMrr}`);
  }
  if (thesis.minActiveSubscriptions !== undefined) {
    add("subscriptions", t.activeSubscriptions >= thesis.minActiveSubscriptions, `${t.activeSubscriptions} ≥ ${thesis.minActiveSubscriptions}`);
  }
  if (thesis.minCustomers !== undefined) {
    add("customers", t.customers >= thesis.minCustomers, `${t.customers} ≥ ${thesis.minCustomers}`);
  }
  if (thesis.minGrowthPct !== undefined) {
    add("growth", t.growthPct !== null && t.growthPct >= thesis.minGrowthPct, `${t.growthPct ?? "n/a"}% ≥ ${thesis.minGrowthPct}%`);
  }
  if (thesis.maxChurnPct !== undefined) {
    // No subscriptions ended yet counts as passing.
    add("churn", (t.churnPct ?? 0) <= thesis.maxChurnPct, `${t.churnPct ?? 0}% ≤ ${thesis.maxChurnPct}%`);
  }
  return { matches: reasons.every((r) => r.ok), reasons };
}

/** An alert fires only on the transition from not matching to matching. */
export function crossedThreshold(before: ThesisCheck | null, after: ThesisCheck): boolean {
  return after.matches && !(before?.matches ?? false);
}

function lc(s: string): string {
  return s.trim().toLowerCase();
}
