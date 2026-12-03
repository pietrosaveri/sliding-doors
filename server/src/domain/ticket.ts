/**
 * The ticket: one per investor per startup, the investor's pass onto that
 * startup's train. Each action stamps it with who stamped it and what it was
 * worth: credits (CREEM Customer Credits, from the investor's wallet) or money.
 *
 *   investor: intro (pays the fare) → startup: accept (its stamp, investor boards)
 *                                   → startup: decline (ticket returned, fare refunded)
 *   investor: invest (money put in through the revenue split)
 */

/** Credits each action costs. The wallet is topped up with CREEM credit packs. */
export const FARES = {
  /** Asking the founder for an intro. Refunded if the founder declines. */
  intro: 10,
  /** One query from the investor's own AI agent (not tied to a ticket). */
  agentQuery: 1,
} as const;

export type TicketStatus = "requested" | "boarded" | "returned";

export interface TicketStamp {
  action: "intro" | "accept" | "return" | "invest";
  /** Who put the stamp on the ticket. */
  by: "investor" | "startup";
  /** Credits spent (negative when given back). */
  credits: number;
  /** Money invested, minor units. */
  amount: number;
  /** CREEM idempotency key of the credit movement, when there was one. */
  ref: string | null;
  at: number;
}

export interface Ticket {
  id: string;
  investorId: string;
  startupId: string;
  status: TicketStatus;
  stamps: TicketStamp[];
}

/** What the ticket is worth so far. */
export function ticketValue(stamps: TicketStamp[]): { credits: number; invested: number } {
  return stamps.reduce((v, s) => ({ credits: v.credits + s.credits, invested: v.invested + s.amount }), { credits: 0, invested: 0 });
}

/** The intro fare still held on the ticket (to refund on a decline), if any. */
export function pendingIntro(ticket: Ticket | null): TicketStamp | null {
  if (!ticket || ticket.status !== "requested") return null;
  const last = [...ticket.stamps].reverse().find((s) => s.action === "intro" || s.action === "return");
  return last?.action === "intro" ? last : null;
}
