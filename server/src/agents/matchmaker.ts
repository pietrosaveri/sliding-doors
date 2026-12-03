import { ConflictError } from "../domain/errors.js";
import { checkThesis, crossedThreshold } from "../domain/thesis.js";
import { pendingIntro, type Ticket } from "../domain/ticket.js";
import type { Traction } from "../domain/traction.js";
import type { InvestorRecord, MatchRecord, Startup, Store } from "../store.js";

/**
 * Matchmaker: checks every investor's thesis against a startup's verified
 * traction, alerts on the day a startup crosses the bar, and runs the
 * double-consent intro (names stay hidden until the founder accepts).
 *
 * An intro request issues the investor's ticket for that startup's train,
 * stamped with the credits paid. The founder's yes stamps it and the investor
 * boards; a no returns the ticket and its fare.
 */
export interface AnonymousProfile {
  startupId: string;
  /** Shown instead of the name until both sides say yes. */
  codename: string;
  sector: string;
  country: string;
  traction: Traction | null;
  verified: true;
}

export class Matchmaker {
  constructor(private readonly store: Store) {}

  evaluate(startup: Startup, traction: Traction): MatchRecord[] {
    return this.store.listInvestors().map((investor) => this.evaluateOne(investor, startup, traction));
  }

  /** True when asking for this intro is new (and so costs a fare); throws when it isn't allowed. */
  introIsNew(investorId: string, startupId: string): boolean {
    const match = this.requireMatch(investorId, startupId);
    if (!match.matches) throw new ConflictError("This startup doesn't match the investor's thesis");
    return match.status !== "intro_requested" && match.status !== "matched";
  }

  /** Asks for an intro and issues (or re-stamps) the ticket with the fare paid. Asking again changes nothing. */
  requestIntro(investorId: string, startupId: string, fare: { credits: number; ref: string | null } = { credits: 0, ref: null }): { match: MatchRecord; ticket: Ticket | null } {
    const match = this.requireMatch(investorId, startupId);
    if (!this.introIsNew(investorId, startupId)) return { match, ticket: this.store.getTicket(investorId, startupId) };
    const updated: MatchRecord = { ...match, status: "intro_requested" };
    this.store.saveMatch(updated);
    const ticket = this.store.stampTicket(investorId, startupId, { action: "intro", by: "investor", credits: fare.credits, amount: 0, ref: fare.ref }, "requested");
    this.store.emit("intro_requested", { investorName: this.store.getInvestor(investorId)?.name, ticketId: ticket.id, credits: fare.credits }, { startupId, investorId });
    return { match: updated, ticket };
  }

  /** The intro fare to give back if the founder declines now (null if nothing was paid). */
  fareToRefund(investorId: string, startupId: string): { credits: number; ref: string | null } | null {
    const stamp = pendingIntro(this.store.getTicket(investorId, startupId));
    return stamp && stamp.credits > 0 ? { credits: stamp.credits, ref: stamp.ref } : null;
  }

  /** Founder's answer: yes puts the startup's stamp on the ticket, no returns it (the caller gives the credits back first). */
  respond(investorId: string, startupId: string, accept: boolean): { match: MatchRecord; ticket: Ticket | null } {
    const match = this.requireMatch(investorId, startupId);
    if (match.status !== "intro_requested") throw new ConflictError("No pending intro request");
    const updated: MatchRecord = { ...match, status: accept ? "matched" : "declined" };
    this.store.saveMatch(updated);
    const refund = accept ? null : this.fareToRefund(investorId, startupId);
    if (accept) this.store.stampTicket(investorId, startupId, { action: "accept", by: "startup", credits: 0, amount: 0, ref: null }, "boarded");
    else this.store.stampTicket(investorId, startupId, { action: "return", by: "startup", credits: -(refund?.credits ?? 0), amount: 0, ref: refund?.ref ?? null }, "returned");
    const startup = this.store.getStartup(startupId);
    this.store.emit(accept ? "matched" : "intro_declined", accept ? { startupName: startup?.name } : { refundedCredits: refund?.credits ?? 0 }, { startupId, investorId });
    return { match: updated, ticket: this.store.getTicket(investorId, startupId) };
  }

  /** What an investor sees: the real name only after a match. */
  profileFor(investorId: string, startupId: string): AnonymousProfile & { name?: string } {
    const startup = this.store.getStartup(startupId);
    if (!startup) throw new Error("Unknown startup");
    const profile: AnonymousProfile = {
      startupId,
      codename: codename(startup.id),
      sector: startup.sector,
      country: startup.country,
      traction: this.store.getTraction(startupId),
      verified: true,
    };
    const match = this.store.getMatch(investorId, startupId);
    return match?.status === "matched" ? { ...profile, name: startup.name } : profile;
  }

  private evaluateOne(investor: InvestorRecord, startup: Startup, traction: Traction): MatchRecord {
    const before = this.store.getMatch(investor.id, startup.id);
    const check = checkThesis(investor.thesis, { sector: startup.sector, country: startup.country, traction });
    const crossed = crossedThreshold(before?.check ?? null, check);
    const status = before?.status && before.status !== "none" ? before.status : crossed ? "alerted" : "none";
    const record: MatchRecord = { investorId: investor.id, startupId: startup.id, matches: check.matches, check, status };
    this.store.saveMatch(record);
    if (crossed) {
      this.store.emit("threshold_crossed", { codename: codename(startup.id), sector: startup.sector, mrr: traction.mrr, reasons: check.reasons }, { startupId: startup.id, investorId: investor.id });
    }
    return record;
  }

  private requireMatch(investorId: string, startupId: string): MatchRecord {
    const match = this.store.getMatch(investorId, startupId);
    if (!match) throw new ConflictError("No match between this investor and startup: the startup needs verified traction first");
    return match;
  }
}

/** A stable, friendly codename for anonymous profiles, e.g. "Northern Line 4F2A". */
export function codename(id: string): string {
  const lines = ["Northern", "Aurora", "Polar", "Lapland", "Midnight Sun", "Boreal", "Glacier", "Fjord"];
  const hash = [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  return `${lines[hash % lines.length]} Line ${id.replace(/-/g, "").slice(0, 4).toUpperCase()}`;
}
