import { ConflictError } from "./errors.js";

const TICKET_FARE = 10;
export const FARES = { intro: TICKET_FARE, ticket: TICKET_FARE, agentQuery: 1 } as const;

export const DEFAULT_TICKET_TTL_HOURS = 168;
export const HOUR_MS = 60 * 60 * 1000;
export const DECLINE_COOLDOWN_MS = 30 * 24 * HOUR_MS;

export type TicketDirection = "investor_to_startup" | "startup_to_investor";
export type TicketPayment = "earned" | "allowance" | "credits";
export type TicketStatus = "requested" | "boarded" | "declined" | "returned";

export interface TicketStamp {
  action: "intro" | "invite" | "accept" | "decline" | "return" | "invest";
  by: "investor" | "startup" | "platform";
  /** Credits spent (negative when given back). */
  credits: number;
  /** Money invested, in minor units. */
  amount: number;
  /** Reference to the credit movement or deal, when applicable. */
  ref: string | null;
  at: number;
}

export interface Ticket {
  id: string;
  investorId: string;
  startupId: string;
  direction: TicketDirection;
  paidWith: TicketPayment | null;
  status: TicketStatus;
  expiresAt: number | null;
  stamps: TicketStamp[];
}

export function ticketSender(ticket: Pick<Ticket, "direction" | "investorId" | "startupId">) {
  return ticket.direction === "investor_to_startup"
    ? { side: "investor" as const, id: ticket.investorId }
    : { side: "founder" as const, id: ticket.startupId };
}

export function issuanceStamp(ticket: Ticket): TicketStamp | undefined {
  return [...ticket.stamps].reverse().find((s) => s.action === "intro" || s.action === "invite");
}

export function ticketValue(stamps: TicketStamp[]): { credits: number; invested: number } {
  return stamps.reduce((v, s) => ({ credits: v.credits + s.credits, invested: v.invested + s.amount }), { credits: 0, invested: 0 });
}

export function ticketView(ticket: Ticket) {
  return { ...ticket, value: ticketValue(ticket.stamps) };
}

export function stampTicket(ticket: Ticket, action: "accept" | "decline" | "return" | "invest", at: number, deal?: { amount: number; id: string }): Ticket {
  if (action === "invest") {
    if (ticket.status !== "boarded" || !deal) throw new ConflictError("Only a boarded ticket can be stamped with an investment");
    return { ...ticket, stamps: [...ticket.stamps, { action, by: "investor", credits: 0, amount: deal.amount, ref: deal.id, at }] };
  }
  if (ticket.status !== "requested") throw new ConflictError("No pending ticket");
  const receiver = ticket.direction === "investor_to_startup" ? "startup" : "investor";
  const refund = action === "return" && ticket.paidWith === "credits" ? issuanceStamp(ticket)?.credits ?? 0 : 0;
  const stamp: TicketStamp = {
    action,
    at,
    by: action === "return" ? "platform" : receiver,
    credits: refund ? -refund : 0,
    amount: 0,
    ref: refund ? ticket.id : null,
  };
  return {
    ...ticket,
    status: action === "accept" ? "boarded" : action === "decline" ? "declined" : "returned",
    expiresAt: null,
    stamps: [...ticket.stamps, stamp],
  };
}
