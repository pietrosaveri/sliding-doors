import type { Thesis } from "../api/types";
import { eur } from "./kit";
import type { Wallet } from "./types";

/** What the next ticket will be paid with: earned tickets (founders), then the monthly allowance, then credits. */
export function nextFare(w: Wallet, founder: boolean): string {
  if (founder && w.earned > 0) return `an earned ticket (${w.earned} left)`;
  const left = w.allowance.included - w.allowance.used;
  if (left > 0) return `your monthly allowance (${left} left)`;
  if ((w.credits ?? 0) >= w.fares.ticket) return `${w.fares.ticket} credits`;
  return "nothing: you're out of tickets, buy credits or a season ticket";
}

export function thesisChips(t: Thesis): string[] {
  const out: string[] = [];
  if (t.sectors?.length) out.push(t.sectors.join(", "));
  if (t.countries?.length) out.push(t.countries.join(", "));
  if (t.minMrr) out.push(`MRR ≥ ${eur(t.minMrr)}`);
  if (t.minGrowthPct != null) out.push(`Growth ≥ ${t.minGrowthPct}%`);
  if (t.maxChurnPct != null) out.push(`Churn ≤ ${t.maxChurnPct}%`);
  if (t.minActiveSubscriptions) out.push(`≥ ${t.minActiveSubscriptions} subscribers`);
  if (t.minCustomers) out.push(`${t.minCustomers}+ paying ${t.minCustomers === 1 ? "company" : "companies"}`);
  return out.length ? out : ["Any startup"];
}

/** A thesis check line in words: "Verified MRR €25,750 ≥ €15,000". */
export function reasonText(rule: string, detail: string): string {
  switch (rule) {
    case "sector":
      return `Sector: ${detail}`;
    case "country":
      return `Country: ${detail}`;
    case "mrr":
      return `Verified MRR ${detail.replace(/\d+/g, (n) => eur(Number(n)))}`;
    case "subscriptions":
      return `Active subscriptions ${detail}`;
    case "growth":
      return `Growth ${detail}`;
    case "churn":
      return `Churn ${detail}`;
    case "customers":
      return `Paying customers ${detail}`;
    default:
      return detail;
  }
}
