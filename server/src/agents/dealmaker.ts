import { ConflictError, NotFoundError } from "../domain/errors.js";
import type { CreemGateway } from "../clients/creem-gateway.js";
import { fundedAmount, payoutFor, repaymentState, splitRecipients, unlockTranches, type DealTerms, type Participation, type Payment, type Tranche } from "../domain/deal.js";
import { stampTicket } from "../domain/ticket.js";
import type { DealRecord, Startup, Store } from "../store.js";
import { codename } from "./matchmaker.js";

/**
 * Dealmaker: turns an accepted offer into a CREEM revenue split on the
 * startup's store, tracks what each recipient has received, and deletes the
 * split once the cap is repaid (CREEM splits have no cap of their own).
 *
 * What is real and what isn't (B09):
 * - The split is real: CREEM pays each recipient its share of every sale.
 * - The investors' capital does not move through the platform. They pay the
 *   startup directly (bank transfer, outside CREEM); until the founder confirms
 *   it arrived, it is only `pledged`. We never verify it ourselves.
 * - Payouts (`received`, `repayment`) are our computation from recorded sales,
 *   not payout confirmations from CREEM, so they are always `estimated`.
 */
export type CapitalStatus = "pledged" | "confirmed";
export class Dealmaker {
  constructor(
    private readonly store: Store,
    private readonly creem: CreemGateway,
  ) {}

  async open(startup: Startup, offered: DealTerms, participants: Participation[], platform?: { storeId: string; sharePct: number }): Promise<DealRecord> {
    if (this.store.listDeals(startup.id, "active").length > 0) throw new ConflictError("This startup already has an active deal");
    // A milestone cheque commits the sum of its tranches. Tranches unlock only from
    // the traction CREEM verified, never because the terms say so.
    let terms: DealTerms = offered.tranches
      ? { ...offered, amount: offered.tranches.reduce((s, t) => s + t.amount, 0), tranches: offered.tranches.map((t) => ({ ...t, unlockedAt: null })) }
      : offered;
    const recipients = splitRecipients(terms, participants, platform);
    // Milestones already reached unlock their tranche right away.
    const traction = this.store.getTraction(startup.id);
    const opening = terms.tranches && traction ? unlockTranches(terms, traction) : { terms, unlocked: [] as Tranche[] };
    terms = opening.terms;
    // The split pays investors on every sale, so it starts only once there is money to repay:
    // a milestone cheque with nothing unlocked opens without one (see startSplits).
    const split = fundedAmount(terms) > 0 ? await this.creem.createSplit(startup.creemApiKey, startup.creemStoreId, recipients, splitDescription(terms)) : null;
    const investorByStore = new Map(participants.map((p) => [p.investor.storeId, p.investor.id]));
    const deal = this.store.addDeal({
      startupId: startup.id,
      terms,
      splitId: split?.id ?? null,
      status: "active",
      recipients: recipients.map((r) => ({ storeId: r.storeId, investorId: investorByStore.get(r.storeId) ?? null, sharePct: r.amount, received: 0 })),
    });
    // Each investor's ticket for this train is stamped with the money they put in.
    for (const p of participants) {
      const ticket = this.store.getTicket(p.investor.id, startup.id);
      if (ticket?.status === "boarded") {
        this.store.saveTicket(stampTicket(ticket, "invest", Date.now(), { amount: Math.round(terms.amount * p.weight), id: deal.id }));
      }
    }
    this.store.emit("deal_opened", { dealId: deal.id, terms, splitId: deal.splitId, recipients: deal.recipients }, { startupId: startup.id });
    for (const t of opening.unlocked) this.announceUnlock(startup, deal.id, terms, t);
    return deal;
  }

  /**
   * Creates the CREEM split of every active milestone cheque that has money unlocked
   * but no split yet (its first tranche just unlocked). It pays from that moment on;
   * earlier sales never count. A failed CREEM call is retried on the next traction refresh.
   */
  async startSplits(startup: Startup): Promise<number> {
    let started = 0;
    for (const deal of this.store.listDeals(startup.id, "active")) {
      if (deal.splitId || fundedAmount(deal.terms) === 0) continue;
      const split = await this.creem.createSplit(startup.creemApiKey, startup.creemStoreId, deal.recipients.map((r) => ({ storeId: r.storeId, amount: r.sharePct })), splitDescription(deal.terms));
      this.store.atomic(() => {
        this.store.setDealSplit(deal.id, split.id);
        this.store.emit("split_started", { dealId: deal.id, splitId: split.id, funded: fundedAmount(deal.terms), committed: deal.terms.amount }, { startupId: startup.id });
      });
      started++;
    }
    return started;
  }

  /**
   * Credits one payment to every active deal whose split existed when it was paid,
   * then closes deals whose investors are fully repaid. Safe to call again for the
   * same transaction: each deal is credited once, and only the cap check repeats.
   */
  async recordPayment(startup: Startup, payment: Payment & { transactionId: string; recordedAt: number }): Promise<void> {
    for (const deal of this.store.listDeals(startup.id, "active")) {
      // Only sales made while the split was paying go through it.
      if (!deal.splitId || deal.splitStartedAt === null || deal.splitStartedAt > payment.recordedAt) continue;
      this.store.onceAtomic(`tx:${payment.transactionId}`, `payout:${deal.id}`, () => {
        const payouts = deal.recipients.map((r) => ({ ...r, payout: payoutFor(payment, r.sharePct) }));
        for (const p of payouts) this.store.addReceived(deal.id, p.storeId, p.payout);
        this.store.emit("split_payout", { dealId: deal.id, estimated: true, payouts: payouts.map((p) => ({ storeId: p.storeId, investorId: p.investorId, amount: p.payout })) }, { startupId: startup.id });
      });
    }
    await this.settleCaps(startup);
  }

  /**
   * Removes the split of every active deal that reached its cap. A failed CREEM call
   * leaves the deal active, so the next attempt tries again; a split that is already
   * gone counts as removed.
   */
  async settleCaps(startup: Startup): Promise<void> {
    for (const deal of this.store.listDeals(startup.id, "active")) {
      const investorsReceived = deal.recipients.filter((r) => r.investorId).reduce((s, r) => s + r.received, 0);
      const state = repaymentState(deal.terms, investorsReceived);
      if (!state.capReached) continue;
      if (deal.splitId && (await this.creem.splitExists(startup.creemApiKey, deal.splitId))) {
        await this.creem.deleteSplit(startup.creemApiKey, deal.splitId);
      }
      this.store.atomic(() => {
        this.store.setDealStatus(deal.id, "repaid");
        this.store.emit("deal_repaid", { dealId: deal.id, repaid: state.repaid, estimated: true }, { startupId: startup.id });
      });
    }
  }

  /**
   * The founder confirms that this investor's capital arrived (paid outside the
   * platform). Self-reported by the founder, not verified by us or CREEM. Repeating
   * it changes nothing.
   */
  confirmCapital(startup: Startup, dealId: string, investorId: string) {
    const deal = this.store.listDeals(startup.id).find((d) => d.id === dealId);
    if (!deal) throw new NotFoundError("No such deal for this startup");
    const recipient = deal.recipients.find((r) => r.investorId === investorId);
    if (!recipient) throw new NotFoundError("This investor isn't part of the deal");
    if (this.store.confirmCapital(deal.id, investorId)) {
      const pledged = this.pledgedBy(deal, investorId);
      this.store.emit("capital_confirmed", { dealId: deal.id, investorId, amount: pledged, confirmedBy: "founder" }, { startupId: startup.id, investorId });
    }
    return this.summary(this.store.listDeals(startup.id).find((d) => d.id === dealId)!);
  }

  /** The amount this investor pledged: the `invest` stamp on their ticket, else their share of the deal amount. */
  private pledgedBy(deal: DealRecord, investorId: string): number {
    const stamp = this.store.getTicket(investorId, deal.startupId)?.stamps.find((s) => s.action === "invest" && s.ref === deal.id);
    if (stamp) return stamp.amount;
    const own = deal.recipients.find((r) => r.investorId === investorId)?.sharePct ?? 0;
    const investorShare = deal.recipients.filter((r) => r.investorId).reduce((s, r) => s + r.sharePct, 0);
    return investorShare > 0 ? Math.round((deal.terms.amount * own) / investorShare) : 0;
  }

  /**
   * Unlocks the tranches of active milestone cheques whose milestone the verified
   * traction reached, and announces each one (`tranche_unlocked`).
   */
  unlockTranches(startup: Startup, traction: { mrr: number; customers: number }, now = Date.now()): Tranche[] {
    const all: Tranche[] = [];
    for (const deal of this.store.listDeals(startup.id).filter((d) => d.status === "active" && d.terms.tranches)) {
      const { terms, unlocked } = unlockTranches(deal.terms, traction, now);
      if (unlocked.length === 0) continue;
      this.store.setDealTerms(deal.id, terms);
      for (const t of unlocked) this.announceUnlock(startup, deal.id, terms, t);
      all.push(...unlocked);
    }
    return all;
  }

  private announceUnlock(startup: Startup, dealId: string, terms: DealTerms, t: Tranche): void {
    this.store.emit("tranche_unlocked", { dealId, milestone: t.milestone, amount: t.amount, funded: fundedAmount(terms), committed: terms.amount }, { startupId: startup.id });
  }

  /** The startup could delete the split itself; flag deals whose split disappeared. */
  async verifySplits(startup: Startup): Promise<DealRecord[]> {
    const missing: DealRecord[] = [];
    for (const deal of this.store.listDeals(startup.id, "active")) {
      if (deal.splitId && !(await this.creem.splitExists(startup.creemApiKey, deal.splitId))) {
        this.store.setDealStatus(deal.id, "split_missing");
        this.store.emit("split_missing", { dealId: deal.id }, { startupId: startup.id });
        missing.push(deal);
      }
    }
    return missing;
  }

  /**
   * Split health check for every startup with an active deal (runs every minute).
   * One startup's CREEM failing is logged and doesn't stop the others.
   */
  async verifyAllSplits(): Promise<number> {
    let missing = 0;
    for (const startup of this.store.listStartups()) {
      if (this.store.listDeals(startup.id, "active").length === 0) continue;
      try {
        missing += (await this.verifySplits(startup)).length;
      } catch (err) {
        console.error(`Split check for ${startup.name} failed, retrying next minute: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return missing;
  }

  /**
   * The investor's positions: one row per deal they take part in. `invested` is the
   * amount stamped on their ticket; the startup's name shows only once matched.
   */
  portfolio(investorId: string) {
    return this.store.listDealsForInvestor(investorId).map((deal) => {
      const summary = this.summary(deal);
      const own = summary.recipients.find((r) => r.investorId === investorId)!;
      const startup = this.store.getStartup(deal.startupId);
      const matched = this.store.getMatch(investorId, deal.startupId)?.status === "matched";
      const cap = own.cap ?? 0;
      return {
        dealId: deal.id,
        startupId: deal.startupId,
        codename: codename(deal.startupId),
        ...(matched && startup ? { name: startup.name } : {}),
        sharePct: own.sharePct,
        invested: this.pledgedBy(deal, investorId),
        capital: own.capital!,
        received: own.received,
        estimated: true as const,
        cap,
        progress: cap === 0 ? 1 : Math.min(own.received, cap) / cap,
        status: deal.status,
      };
    });
  }

  /** Rehearsal reset for every startup (see reset). */
  async resetAll(): Promise<{ deletedSplits: number; startups: number }> {
    let deletedSplits = 0;
    const startups = this.store.listStartups();
    for (const startup of startups) deletedSplits += (await this.reset(startup)).deletedSplits;
    return { deletedSplits, startups: startups.length };
  }

  /** Rehearsal reset: deletes live splits on CREEM, then the deals, and rewinds matches to "alerted". */
  async reset(startup: Startup): Promise<{ deletedSplits: number }> {
    let deletedSplits = 0;
    for (const deal of this.store.listDeals(startup.id, "active")) {
      if (deal.splitId && (await this.creem.splitExists(startup.creemApiKey, deal.splitId))) {
        await this.creem.deleteSplit(startup.creemApiKey, deal.splitId);
        deletedSplits++;
      }
    }
    this.store.resetDealsAndMatches(startup.id);
    this.store.emit("demo_reset", { deletedSplits }, { startupId: startup.id });
    return { deletedSplits };
  }

  /**
   * Deal with its repayment state, each investor's own share of the cap and
   * capital status. `estimated` marks `received` and `repayment` as our computation.
   */
  summary(deal: DealRecord) {
    const investors = deal.recipients.filter((r) => r.investorId);
    const investorsReceived = investors.reduce((s, r) => s + r.received, 0);
    const repayment = repaymentState(deal.terms, investorsReceived);
    const investorShare = investors.reduce((s, r) => s + r.sharePct, 0);
    const capital = (r: DealRecord["recipients"][number]): CapitalStatus | null => (r.investorId ? (r.capitalConfirmedAt ? "confirmed" : "pledged") : null);
    return {
      ...deal,
      repayment,
      estimated: true as const,
      recipients: deal.recipients.map((r) => ({
        ...r,
        capitalConfirmedAt: r.capitalConfirmedAt ?? null,
        capital: capital(r),
        cap: r.investorId && investorShare > 0 ? Math.round((repayment.cap * r.sharePct) / investorShare) : null,
      })),
    };
  }
}

function splitDescription(terms: DealTerms): string {
  return `Revenue share: ${terms.sharePct}% until ${terms.capMultiple}× repaid`;
}
