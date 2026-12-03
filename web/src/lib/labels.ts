import type { MatchStatus, Thesis, Twin, WhyNowVerdict } from "../api/types";
import { euros } from "./format";

const KILLERS: Record<string, string> = {
  no_distribution_channel: "No channel to customers",
  nobody_pays: "Nobody pays",
  price: "Wrong price",
  market_not_ready: "Market not ready",
  regulation: "Regulation",
  competition: "Competition",
  ran_out_of_money: "Ran out of money",
  technology: "Technology",
  team: "Team",
};

export const killerLabel = (category: string) => KILLERS[category] ?? category.replace(/_/g, " ");

export const VERDICT_LABEL: Record<WhyNowVerdict["verdict"], string> = {
  gone: "Gone",
  weaker: "Weaker",
  still_alive: "Still alive",
  unclear: "Unclear",
};

export const STATUS_LABEL: Record<MatchStatus, string> = {
  none: "Watching",
  alerted: "Alerted",
  intro_requested: "Intro requested",
  matched: "Matched",
  declined: "Declined",
};

export const TWIN_STATUS: Record<Twin["status"], string> = {
  alive: "Alive",
  dead: "Dead",
  acquired: "Acquired",
  pivoted: "Pivoted",
  unknown: "Unknown",
};

export const twinEnded = (t: Twin) => t.status === "dead" || t.status === "pivoted";

export function thesisLines(t: Thesis): string[] {
  const out: string[] = [];
  if (t.minMrr !== undefined) out.push(`MRR ≥ ${euros(t.minMrr)}`);
  if (t.sectors?.length) out.push(t.sectors.join(" / "));
  if (t.countries?.length) out.push(t.countries.join(" · "));
  if (t.minGrowthPct !== undefined) out.push(`Growth ≥ ${t.minGrowthPct}%`);
  if (t.maxChurnPct !== undefined) out.push(`Churn ≤ ${t.maxChurnPct}%`);
  if (t.minActiveSubscriptions !== undefined) out.push(`≥ ${t.minActiveSubscriptions} subscribers`);
  return out;
}

const RULE_LABEL: Record<string, string> = {
  sector: "Sector",
  country: "Country",
  mrr: "MRR",
  subscriptions: "Subscribers",
  growth: "Growth",
  churn: "Churn",
};

export const ruleLabel = (rule: string) => RULE_LABEL[rule] ?? rule;

/** "3700 ≥ 2000" → "€37 ≥ €20" for the MRR rule. */
export function ruleDetail(rule: string, detail: string): string {
  if (rule !== "mrr") return detail;
  return detail.replace(/\d+/g, (n) => euros(Number(n)));
}
