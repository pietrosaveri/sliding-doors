import { parseCreemEvent, paymentFromEvent, verifyCreemSignature, type CreemEvent, type PaymentFromEvent } from "../clients/creem.js";
import type { CreemGateway } from "../clients/creem-gateway.js";
import { computeTraction, withBaseline, type Traction, type TractionBaseline } from "../domain/traction.js";
import type { Startup, Store } from "../store.js";
import type { Dealmaker } from "./dealmaker.js";
import type { Matchmaker } from "./matchmaker.js";

const CHURN_EVENTS = ["subscription.canceled", "subscription.expired", "refund.created"];

/**
 * Watcher: reacts to CREEM events on a startup's store. Every sale updates the
 * verified traction, pays out active splits, and re-checks investor theses.
 *
 * Each event runs as durable steps (see Store.onceAtomic / onceRemote) and is
 * marked processed only after the last one. If a step fails (CREEM down, a
 * timeout), the event stays unacknowledged; its redelivery skips the steps
 * already done and retries the rest, so nothing is lost or counted twice.
 */
export class Watcher {
  constructor(
    private readonly store: Store,
    private readonly creem: CreemGateway,
    private readonly matchmaker: Matchmaker,
    private readonly dealmaker: Dealmaker,
    private readonly currency: "EUR" | "USD" = "EUR",
  ) {}

  async refreshTraction(startup: Startup): Promise<Traction> {
    const [stats, statuses] = await Promise.all([
      this.creem.stats(startup.creemApiKey, { currency: this.currency, months: 12 }),
      this.creem.subscriptionStatuses(startup.creemApiKey),
    ]);
    // Traction from before the CREEM store existed, when the startup has one, plus CREEM's live numbers.
    const traction = withBaseline(computeTraction(stats, statuses), this.store.getResearch<TractionBaseline>(startup.id, "traction_baseline"), statuses);
    this.store.atomic(() => {
      this.store.saveTraction(startup.id, traction);
      this.store.emit("traction_updated", traction, { startupId: startup.id });
      if (traction.currency === "EUR") this.awardTickets(startup.id, traction.mrr);
      this.matchmaker.evaluate(startup, traction);
      this.dealmaker.unlockTranches(startup, traction);
    });
    // A milestone cheque whose first tranche just unlocked gets its CREEM split now.
    await this.dealmaker.startSplits(startup);
    return traction;
  }

  private awardTickets(startupId: string, mrr: number): void {
    // Amounts are cents. A jump across several milestones earns one ticket for each.
    const milestones = [100_000, 500_000];
    for (let milestone = 1_000_000; milestone <= mrr; milestone += 1_000_000) milestones.push(milestone);
    for (const milestone of milestones) {
      if (mrr >= milestone && this.store.recordTicketMilestone(startupId, milestone)) {
        this.store.emit("tickets_earned", { earned: this.store.earnedTickets(startupId), milestone }, { startupId });
      }
    }
  }

  /**
   * Verifies and handles one raw webhook delivery. Returns false for a bad signature.
   * Throws when a step failed: the caller must not acknowledge the event, so CREEM delivers it again.
   */
  async handleDelivery(startup: Startup, rawBody: string, signature: string | undefined, eventId?: string): Promise<boolean> {
    if (startup.webhookSecret && !verifyCreemSignature(rawBody, signature, startup.webhookSecret)) return false;
    await this.handleEvent(startup, parseCreemEvent(rawBody, eventId));
    return true;
  }

  async handleEvent(startup: Startup, event: CreemEvent): Promise<void> {
    if (event.id && this.store.isProcessed(event.id)) return;
    const payment = paymentFromEvent(event);
    if (payment) await this.processSale(startup, payment, event.eventType);
    else if (CHURN_EVENTS.includes(event.eventType)) await this.processChurn(startup, event);
    if (event.id) this.store.markProcessed(event.id);
  }

  /** Steps are keyed by transaction: checkout.completed and subscription.paid carry the same one. */
  private async processSale(startup: Startup, payment: PaymentFromEvent, eventType: string): Promise<void> {
    const key = `tx:${payment.transactionId}`;
    this.store.atomic(() => {
      if (this.store.recordPayment({ ...payment, startupId: startup.id })) {
        this.store.emit("sale", { amount: payment.amountPaid, currency: payment.currency, eventType }, { startupId: startup.id });
      }
    });
    const recordedAt = this.store.paymentRecordedAt(payment.transactionId)!;
    await this.dealmaker.recordPayment(startup, { ...payment, recordedAt });
    await this.store.onceRemote(key, "traction", async () => void (await this.refreshTraction(startup)));
  }

  private async processChurn(startup: Startup, event: CreemEvent): Promise<void> {
    const announce = () => this.store.emit("churn", { eventType: event.eventType }, { startupId: startup.id });
    if (!event.id) {
      // Without an id there is nothing to resume from: handle it in one go.
      announce();
      await this.refreshTraction(startup);
      return;
    }
    const key = `evt:${event.id}`;
    this.store.onceAtomic(key, "churn", announce);
    await this.store.onceRemote(key, "traction", async () => void (await this.refreshTraction(startup)));
  }

  /**
   * Pull mode (no public URL): drain pending CREEM events for every startup.
   * An event whose processing fails is left unacknowledged and retried on the next
   * poll; one failing startup or event doesn't hold up the others.
   */
  async pollOnce(): Promise<number> {
    let handled = 0;
    for (const startup of this.store.listStartups()) {
      if (!startup.webhookId) continue;
      let events: Awaited<ReturnType<CreemGateway["pendingEvents"]>>;
      try {
        events = await this.creem.pendingEvents(startup.creemApiKey, startup.webhookId);
      } catch (err) {
        console.error(`CREEM events for ${startup.name}: ${message(err)}`);
        continue;
      }
      for (const e of events) {
        try {
          if (!(await this.handleDelivery(startup, e.body, e.signature, e.id))) console.error(`CREEM event ${e.id} for ${startup.name}: bad signature, dropped`);
        } catch (err) {
          if (!isPermanent(err)) {
            console.error(`CREEM event ${e.id} for ${startup.name} will be retried: ${message(err)}`);
            continue;
          }
          console.error(`CREEM event ${e.id} for ${startup.name} is unreadable, dropped: ${message(err)}`);
        }
        await this.creem.ackEvent(startup.creemApiKey, startup.webhookId, e.id);
        handled++;
      }
    }
    return handled;
  }
}

/** A body that isn't a CREEM event will never succeed: acknowledge it instead of retrying forever. */
function isPermanent(err: unknown): boolean {
  return err instanceof SyntaxError || (err instanceof Error && err.message === "Not a CREEM event payload");
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
