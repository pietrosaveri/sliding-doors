import { parseCreemEvent, paymentFromEvent, verifyCreemSignature, type CreemEvent } from "../clients/creem.js";
import type { CreemGateway } from "../clients/creem-gateway.js";
import { computeTraction, type Traction } from "../domain/traction.js";
import type { Startup, Store } from "../store.js";
import type { Dealmaker } from "./dealmaker.js";
import type { Matchmaker } from "./matchmaker.js";

/**
 * Watcher: reacts to CREEM events on a startup's store. Every sale updates the
 * verified traction, pays out active splits, and re-checks investor theses.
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
    const traction = computeTraction(stats, statuses);
    this.store.saveTraction(startup.id, traction);
    this.store.emit("traction_updated", traction, { startupId: startup.id });
    this.matchmaker.evaluate(startup, traction);
    return traction;
  }

  /** Verifies and handles one raw webhook delivery. Returns false for a bad signature. */
  async handleDelivery(startup: Startup, rawBody: string, signature: string | undefined, eventId?: string): Promise<boolean> {
    if (startup.webhookSecret && !verifyCreemSignature(rawBody, signature, startup.webhookSecret)) return false;
    await this.handleEvent(startup, parseCreemEvent(rawBody, eventId));
    return true;
  }

  async handleEvent(startup: Startup, event: CreemEvent): Promise<void> {
    if (event.id && !this.store.markProcessed(event.id)) return;

    const payment = paymentFromEvent(event);
    if (payment) {
      // Both checkout.completed and subscription.paid carry the same transaction.
      const isNew = this.store.recordPayment({ ...payment, startupId: startup.id });
      if (isNew) {
        this.store.emit("sale", { amount: payment.amountPaid, currency: payment.currency, eventType: event.eventType }, { startupId: startup.id });
        await this.dealmaker.recordPayment(startup, payment);
        await this.refreshTraction(startup);
      }
      return;
    }
    if (["subscription.canceled", "subscription.expired", "refund.created"].includes(event.eventType)) {
      this.store.emit("churn", { eventType: event.eventType }, { startupId: startup.id });
      await this.refreshTraction(startup);
    }
  }

  /** Pull mode (no public URL): drain pending CREEM events for every startup. */
  async pollOnce(): Promise<number> {
    let handled = 0;
    for (const startup of this.store.listStartups()) {
      if (!startup.webhookId) continue;
      const events = await this.creem.pendingEvents(startup.creemApiKey, startup.webhookId);
      for (const e of events) {
        await this.handleDelivery(startup, e.body, e.signature, e.id);
        await this.creem.ackEvent(startup.creemApiKey, startup.webhookId, e.id);
        handled++;
      }
    }
    return handled;
  }
}
