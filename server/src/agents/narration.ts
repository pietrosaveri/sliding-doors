import type { AppEvent, Store } from "../store.js";
import type { SceneCommand } from "./conductor.js";

/**
 * What the Conductor says by itself when a live event arrives (founder view).
 * Fixed lines, no Claude call: they must be instant, free, and never wrong.
 * Returns null for events that don't deserve a line.
 */
export interface Narration {
  say: string;
  scene: SceneCommand[];
}

/** Money for speech: "19 euros", "9.50 euros". */
export function spokenMoney(cents: number, currency = "EUR"): string {
  const amount = cents / 100;
  const text = Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
  const unit = currency.toUpperCase() === "EUR" ? (amount === 1 ? "euro" : "euros") : currency.toUpperCase() === "USD" ? (amount === 1 ? "dollar" : "dollars") : currency.toUpperCase();
  return `${text} ${unit}`;
}

/** "Aurora Angels'" / "Lapland Seed's". */
export function possessive(name: string): string {
  return name.endsWith("s") ? `${name}'` : `${name}'s`;
}

const VERDICTS: Record<string, string> = {
  no_distribution_channel: "distribution",
  nobody_pays: "who pays",
  price: "pricing",
  market_not_ready: "market readiness",
  regulation: "regulation",
  competition: "the competition",
  ran_out_of_money: "funding",
  technology: "the technology",
  team: "the team",
};

export function narrate(event: AppEvent, store: Store): Narration | null {
  const p = (event.payload ?? {}) as Record<string, unknown>;
  const investorName = () => (event.investorId ? store.getInvestor(event.investorId)?.name : undefined) ?? (typeof p.investorName === "string" ? p.investorName : "An investor");
  const ring: SceneCommand[] = event.investorId ? [{ type: "ring_station", investorId: event.investorId }] : [];

  switch (event.type) {
    case "sale": {
      const amount = typeof p.amount === "number" ? p.amount : null;
      return { say: amount ? `Sale. ${spokenMoney(amount, String(p.currency ?? "EUR"))}.` : "Sale.", scene: [{ type: "follow_train", seconds: 3 }] };
    }
    case "threshold_crossed":
      return { say: `You just crossed ${possessive(investorName())} line. They'll see you, anonymously.`, scene: ring };
    case "intro_requested":
      return { say: `${investorName()} bought a ticket to your train and asks for an intro. Your call.`, scene: ring };
    case "matched":
      return { say: `You and ${investorName()} both said yes. Windows clearing.`, scene: ring };
    case "intro_declined":
      return { say: "Intro declined.", scene: [] };
    case "ticket_returned":
      return { say: "The ticket went unanswered. The fare goes back to the sender.", scene: [] };
    case "deal_opened": {
      const terms = (p.terms ?? {}) as { sharePct?: number; capMultiple?: number };
      const investors = Array.isArray(p.recipients) ? (p.recipients as { investorId?: string | null }[]).filter((r) => r.investorId).length : 0;
      const who = investors === 1 ? "One investor" : investors > 1 ? `${investors} investors` : "The syndicate";
      const share = terms.sharePct != null ? `, ${terms.sharePct} percent of revenue` : "";
      const cap = terms.capMultiple != null ? `, capped at ${terms.capMultiple} times` : "";
      const tranches = Array.isArray((terms as { tranches?: unknown[] }).tranches) ? (terms as { tranches: unknown[] }).tranches.length : 0;
      const shape = tranches ? ` A milestone cheque in ${tranches} tranches.` : "";
      return { say: `Deal is live. ${who}${share}${cap}.${shape} Their money is pledged, paid to the startup directly.`, scene: [{ type: "follow_train", seconds: 3 }] };
    }
    case "split_payout": {
      const payouts = Array.isArray(p.payouts) ? (p.payouts as { investorId?: string | null }[]).filter((x) => x.investorId).length : 0;
      if (payouts === 0) return null;
      return { say: `That sale paid out to ${payouts === 1 ? "one station" : `${payouts} stations`}. Estimated.`, scene: [] };
    }
    case "tranche_unlocked": {
      const m = (p.milestone ?? {}) as { label?: string };
      const amount = typeof p.amount === "number" ? ` ${Math.round(p.amount / 100).toLocaleString("en-US")} euros unlock.` : "";
      return { say: `Milestone reached${m.label ? `: ${m.label}` : ""}.${amount}`, scene: [{ type: "follow_train", seconds: 3 }] };
    }
    case "deal_repaid":
      return { say: "By our estimate the investors hit their cap. That branch decouples.", scene: [] };
    case "capital_confirmed":
      return { say: `The founder confirmed ${possessive(investorName())} money arrived.`, scene: [] };
    case "killer_signal": {
      const cause = VERDICTS[String(p.category)] ?? "an old killer";
      const twin = typeof p.twin === "string" ? ` What hurt ${p.twin} is moving again.` : "";
      return { say: `Heads up: news about ${cause}.${twin} Ask me for details.`, scene: [] };
    }
    case "store_launched": {
      const tiers = Array.isArray(p.tiers) ? p.tiers.length : 0;
      return { say: tiers ? `Ticket office is open. ${tiers === 1 ? "One price" : `${tiers} prices`}, live on CREEM.` : "Ticket office is open.", scene: [{ type: "open_office" }] };
    }
    case "research_done":
      return p.status === "done" ? { say: "Research is in. Ask me what killed your twins.", scene: [{ type: "reset_camera" }] } : { say: "Research stopped part-way. Some answers will be missing.", scene: [] };
    default:
      return null;
  }
}
