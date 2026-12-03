import type { CreemGateway } from "../clients/creem-gateway.js";
import { payoutFor, repaymentState, splitRecipients, type DealTerms, type Participation, type Payment } from "../domain/deal.js";
import type { DealRecord, Startup, Store } from "../store.js";

/**
 * Dealmaker: turns an accepted offer into a CREEM revenue split on the
 * startup's store, tracks what each recipient has received, and deletes the
 * split once the cap is repaid (CREEM splits have no cap of their own).
 */
export class Dealmaker {
  constructor(
    private readonly store: Store,
    private readonly creem: CreemGateway,
  ) {}

  async open(startup: Startup, terms: DealTerms, participants: Participation[], platform?: { storeId: string; sharePct: number }): Promise<DealRecord> {
    if (this.store.listDeals(startup.id, "active").length > 0) throw new Error("This startup already has an active deal");
    const recipients = splitRecipients(terms, participants, platform);
    const split = await this.creem.createSplit(startup.creemApiKey, startup.creemStoreId, recipients, `Revenue share: ${terms.sharePct}% until ${terms.capMultiple}× repaid`);
    const investorByStore = new Map(participants.map((p) => [p.investor.storeId, p.investor.id]));
    const deal = this.store.addDeal({
      startupId: startup.id,
      terms,
      splitId: split.id,
      status: "active",
      recipients: recipients.map((r) => ({ storeId: r.storeId, investorId: investorByStore.get(r.storeId) ?? null, sharePct: r.amount, received: 0 })),
    });
    // Each investor's ticket for this train is stamped with the money they put in.
    for (const p of participants) {
      this.store.stampTicket(p.investor.id, startup.id, { action: "invest", by: "investor", credits: 0, amount: Math.round(terms.amount * p.weight), ref: deal.id }, "boarded");
    }
    this.store.emit("deal_opened", { dealId: deal.id, terms, splitId: split.id, recipients: deal.recipients }, { startupId: startup.id });
    return deal;
  }

  /** Credits one payment to every active deal; closes deals whose investors are fully repaid. */
  async recordPayment(startup: Startup, payment: Payment): Promise<void> {
    for (const deal of this.store.listDeals(startup.id, "active")) {
      const payouts = deal.recipients.map((r) => ({ ...r, payout: payoutFor(payment, r.sharePct) }));
      for (const p of payouts) this.store.addReceived(deal.id, p.storeId, p.payout);
      this.store.emit("split_payout", { dealId: deal.id, payouts: payouts.map((p) => ({ storeId: p.storeId, investorId: p.investorId, amount: p.payout })) }, { startupId: startup.id });

      const investorsReceived = payouts.filter((p) => p.investorId).reduce((s, p) => s + p.received + p.payout, 0);
      const state = repaymentState(deal.terms, investorsReceived);
      if (state.capReached && deal.splitId) {
        await this.creem.deleteSplit(startup.creemApiKey, deal.splitId);
        this.store.setDealStatus(deal.id, "repaid");
        this.store.emit("deal_repaid", { dealId: deal.id, repaid: state.repaid }, { startupId: startup.id });
      }
    }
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

  /** Deal with its repayment state, and each investor's own share of the cap. */
  summary(deal: DealRecord) {
    const investors = deal.recipients.filter((r) => r.investorId);
    const investorsReceived = investors.reduce((s, r) => s + r.received, 0);
    const repayment = repaymentState(deal.terms, investorsReceived);
    const investorShare = investors.reduce((s, r) => s + r.sharePct, 0);
    return {
      ...deal,
      repayment,
      recipients: deal.recipients.map((r) => ({ ...r, cap: r.investorId && investorShare > 0 ? Math.round((repayment.cap * r.sharePct) / investorShare) : null })),
    };
  }
}
