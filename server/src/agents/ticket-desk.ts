import { randomUUID } from "node:crypto";
import { ConflictError, NotFoundError } from "../domain/errors.js";
import { allowancePeriod, PLANS, type WalletOwner } from "../domain/plans.js";
import { checkThesis } from "../domain/thesis.js";
import {
  DECLINE_COOLDOWN_MS, DEFAULT_TICKET_TTL_HOURS, FARES, HOUR_MS,
  issuanceStamp, stampTicket, ticketSender, type Ticket, type TicketDirection, type TicketPayment,
} from "../domain/ticket.js";
import type { MatchRecord, Store } from "../store.js";
import { CREDITS_PER_PACK, InsufficientCreditsError, type AgentDesk } from "./agent-desk.js";

export class OpenTicketError extends ConflictError {
  constructor(readonly ticket: Ticket) {
    super("A ticket between this startup and investor is already open");
  }
}

export class TicketDesk {
  constructor(
    private readonly store: Store,
    private readonly credits: AgentDesk | null,
    private readonly ttlHours = DEFAULT_TICKET_TTL_HOURS,
  ) {}

  async wallet(owner: WalletOwner) {
    return {
      ...this.localWallet(owner, Date.now()),
      credits: await this.credits?.credits(owner.id) ?? null,
      fares: FARES,
      perPack: CREDITS_PER_PACK,
      ticketTtlHours: this.ttlHours,
    };
  }

  async send(investorId: string, startupId: string, direction: TicketDirection): Promise<{ match: MatchRecord; ticket: Ticket }> {
    // Let a new ticket through as soon as the old one is due, even between polls.
    const previous = this.store.getTicket(investorId, startupId);
    if (previous?.status === "requested" && this.isDue(previous, Date.now())) await this.expire(previous);

    const issue = this.store.atomic(() => {
      const current = this.store.getTicket(investorId, startupId);
      const investor = this.store.getInvestor(investorId);
      const startup = this.store.getStartup(startupId);
      if (!investor || !startup) throw new NotFoundError("Unknown investor or startup");
      const match = this.store.getMatch(investorId, startupId);
      if (current?.status === "requested" || current?.status === "boarded") {
        if (match && direction === "investor_to_startup" && (current.direction === direction || current.status === "boarded")) {
          return { match, ticket: current, issuing: false };
        }
        if (current.status === "requested") throw new OpenTicketError(current);
        throw new ConflictError("This investor and startup already matched");
      }
      const issuing = this.store.getIssuingTicket(investorId, startupId);
      if (issuing) {
        if (issuing.direction !== direction) throw new ConflictError("A ticket between this startup and investor is being issued");
        return { ticket: issuing, issuing: true } as const;
      }

      const now = Date.now();
      const lastDecline = this.store.latestDecline(investorId, startupId, direction);
      if (lastDecline !== undefined && now - lastDecline < DECLINE_COOLDOWN_MS) {
        throw new ConflictError("Wait 30 days after a decline before sending another ticket");
      }
      const traction = this.store.getTraction(startupId);
      if (!traction) throw new ConflictError("The startup needs verified traction first");
      const check = checkThesis(investor.thesis, { sector: startup.sector, country: startup.country, traction });
      if (!check.matches) throw new ConflictError("This startup doesn't match the investor's thesis");
      const candidate = { investorId, startupId, direction };
      const owner = ticketSender(candidate);
      const { earned, allowance } = this.localWallet(owner, now);
      const paidWith: TicketPayment = earned > 0 ? "earned" : allowance.used < allowance.included ? "allowance" : "credits";
      if (paidWith === "credits" && !this.credits) throw new InsufficientCreditsError("No tickets or credits left");

      const id = randomUUID();
      const usesCredits = paidWith === "credits";
      const ticket: Ticket = {
        ...candidate, id, paidWith, status: "requested", expiresAt: now + this.ttlHours * HOUR_MS,
        stamps: [{
          action: direction === "investor_to_startup" ? "intro" : "invite",
          by: direction === "investor_to_startup" ? "investor" : "startup",
          at: now, credits: usesCredits ? FARES.ticket : 0, amount: 0, ref: usesCredits ? `ticket:${id}` : null,
        }],
      };
      this.store.insertTicket(ticket, usesCredits);
      if (usesCredits) {
        // Persist the validated match before a remote debit so a retry can finish issuing the ticket.
        this.store.saveMatch({ investorId, startupId, matches: true, check, status: match?.status ?? "none" });
        return { ticket, issuing: true } as const;
      }
      return { match: this.announceIssue(ticket, { investorId, startupId, matches: true, check, status: "none" }), ticket, issuing: false } as const;
    });
    if (issue.issuing) return this.completeIssue(issue.ticket);
    return { match: issue.match, ticket: issue.ticket };
  }

  respond(investorId: string, startupId: string, direction: TicketDirection, accept: boolean) {
    return this.store.atomic(() => {
      const previous = this.store.getTicket(investorId, startupId);
      const match = this.store.getMatch(investorId, startupId);
      const now = Date.now();
      if (!previous || previous.status !== "requested" || previous.direction !== direction || this.isDue(previous, now) || !match) {
        throw new ConflictError("No pending ticket to answer");
      }
      const ticket = stampTicket(previous, accept ? "accept" : "decline", now);
      const updated: MatchRecord = { ...match, status: accept ? "matched" : "declined" };
      this.store.saveTicket(ticket);
      this.store.saveMatch(updated);
      const refs = { investorId, startupId };
      if (accept) this.store.emit("matched", { startupName: this.store.getStartup(startupId)?.name }, refs);
      else if (direction === "investor_to_startup") this.store.emit("intro_declined", { refundedCredits: 0, direction }, refs);
      else this.store.emit("invite_declined", { direction }, refs);
      return { match: updated, ticket };
    });
  }

  async sweep(force = false): Promise<number> {
    let returned = 0;
    const failures: unknown[] = [];
    // Snapshot open tickets before resuming issuances: the demo only returns already open tickets.
    const open = this.store.listExpiringTickets(Date.now(), force);
    for (const ticket of open) {
      try {
        if (await this.expire(ticket, force)) returned++;
      } catch (error) {
        failures.push(error);
      }
    }
    if (!force) {
      for (const ticket of this.store.listIssuingTickets()) {
        try {
          await this.completeIssue(ticket);
        } catch (error) {
          if (!(error instanceof InsufficientCreditsError)) failures.push(error);
        }
      }
    }
    if (failures.length) throw new AggregateError(failures, failures.map((error) => String(error)).join("; "));
    return returned;
  }

  private isDue(ticket: Ticket, now: number): boolean {
    return (ticket.expiresAt !== null && ticket.expiresAt <= now) || this.store.stepDone(ticket.id, "returning");
  }

  private async expire(previous: Ticket, force = false): Promise<boolean> {
    const { id, investorId, startupId, direction, paidWith } = previous;
    const start = () => {
      const ticket = this.store.getTicket(investorId, startupId);
      return ticket?.id === id && ticket.status === "requested" && (force || this.isDue(ticket, Date.now()));
    };
    const finish = () => {
      if (!start()) return false;
      this.store.saveTicket(stampTicket(previous, "return", Date.now()));
      const match = this.store.getMatch(investorId, startupId);
      if (match) this.store.saveMatch({ ...match, status: match.matches ? "alerted" : "none" });
      this.store.emit("ticket_returned", { ticketId: id, direction, paidWith }, { investorId, startupId });
      return true;
    };
    if (paidWith !== "credits") return this.store.atomic(finish);

    const refund = issuanceStamp(previous)?.credits ?? 0;
    if (!this.credits) throw new Error("Credits service unavailable for ticket refund");
    const desk = this.credits;
    const returning = this.store.atomic(() => {
      if (!start()) return false;
      this.store.markStep(id, "returning");
      return true;
    });
    if (!returning) return false;
    await this.store.onceRemote(id, "refund", () => desk.refundTicket(ticketSender(previous).id, refund, id));
    return this.store.atomic(finish);
  }

  private async completeIssue(ticket: Ticket): Promise<{ match: MatchRecord; ticket: Ticket }> {
    const { investorId, startupId, id } = ticket;
    if (!this.credits) throw new Error("Credits service unavailable for ticket issuance");
    const desk = this.credits;
    try {
      await this.store.onceRemote(id, "debit", () => desk.spendTicket(ticketSender(ticket).id, id));
    } catch (error) {
      if (error instanceof InsufficientCreditsError) this.store.removeIssuingTicket(id);
      throw error;
    }
    return this.store.atomic(() => {
      const match = this.store.getMatch(investorId, startupId)!;
      if (this.store.getIssuingTicket(investorId, startupId)?.id !== id) {
        const issued = this.store.getTicket(investorId, startupId);
        if (issued?.id !== id) throw new ConflictError("The ticket is no longer available");
        return { match, ticket: issued };
      }
      const now = Date.now();
      const issued = { ...ticket, expiresAt: now + this.ttlHours * HOUR_MS, stamps: [{ ...ticket.stamps[0]!, at: now }] };
      this.store.saveTicket(issued);
      return { match: this.announceIssue(issued, match), ticket: issued };
    });
  }

  private announceIssue(ticket: Ticket, match: MatchRecord): MatchRecord {
    const { id, investorId, startupId, direction } = ticket;
    const updated: MatchRecord = { ...match, status: "intro_requested" };
    this.store.saveMatch(updated);
    if (direction === "investor_to_startup") {
      this.store.emit("intro_requested", { investorName: this.store.getInvestor(investorId)?.name, ticketId: id, credits: issuanceStamp(ticket)?.credits ?? 0 }, { investorId, startupId });
    } else {
      this.store.emit("invite_sent", { ticketId: id, startupName: this.store.getStartup(startupId)?.name }, { investorId, startupId });
    }
    return updated;
  }

  private localWallet(owner: WalletOwner, now: number) {
    const plan = this.store.hasActiveSeason(owner, now) ? "season" : "free";
    const included = PLANS.find((row) => row.side === owner.side && row.plan === plan)!.ticketsPerMonth;
    const { startsAt, resetsAt } = allowancePeriod(now);
    return {
      plan,
      earned: owner.side === "founder" ? this.store.earnedTickets(owner.id) : 0,
      allowance: { included, used: this.store.allowanceUsed(owner, startsAt, resetsAt), resetsAt },
    };
  }
}
