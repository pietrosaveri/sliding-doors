import type { WebhookEventType } from "creem/models/components";
import { CreemError } from "creem/models/errors";
import type { CreemMode } from "./creem.js";
import { creemClient } from "./creem.js";
import type { StatsSnapshot, SubscriptionStatus } from "../domain/traction.js";
import type { RecipientShare } from "../domain/deal.js";

/** The CREEM operations the services use, keyed by each store's own API key. */
export interface CreemGateway {
  stats(apiKey: string, opts: { currency: "EUR" | "USD"; months: number }): Promise<StatsSnapshot>;
  subscriptionStatuses(apiKey: string): Promise<SubscriptionStatus[]>;
  createSplit(apiKey: string, storeId: string, recipients: RecipientShare[], description: string): Promise<{ id: string }>;
  splitExists(apiKey: string, splitId: string): Promise<boolean>;
  deleteSplit(apiKey: string, splitId: string): Promise<void>;
  createWebhook(apiKey: string, target: { url: string } | { cli: true }, events?: readonly WebhookEventType[]): Promise<{ id: string; secret: string | null }>;
  pendingEvents(apiKey: string, webhookId: string): Promise<{ id: string; body: string; signature?: string }[]>;
  ackEvent(apiKey: string, webhookId: string, eventId: string): Promise<void>;
  createCheckout(apiKey: string, productId: string): Promise<{ checkoutUrl: string }>;
}

export const WATCHED_EVENTS = [
  "checkout.completed",
  "subscription.paid",
  "subscription.canceled",
  "subscription.expired",
  "refund.created",
] as const;

export class SdkCreemGateway implements CreemGateway {
  constructor(private readonly mode: CreemMode = "test") {}

  async stats(apiKey: string, opts: { currency: "EUR" | "USD"; months: number }): Promise<StatsSnapshot> {
    const end = Date.now();
    const start = new Date(end);
    start.setUTCMonth(start.getUTCMonth() - opts.months, 1);
    start.setUTCHours(0, 0, 0, 0);
    const s = await this.client(apiKey).stats.getSummary({ currency: opts.currency, startDate: start.getTime(), endDate: end, interval: "month" });
    // The date-filtered totals cover only the range; MRR is a point-in-time figure either way.
    return {
      currency: opts.currency,
      monthlyRecurringRevenue: s.totals.monthlyRecurringRevenue,
      netMonthlyRecurringRevenue: s.totals.netMonthlyRecurringRevenue,
      activeSubscriptions: s.totals.activeSubscriptions,
      totalCustomers: s.totals.totalCustomers,
      totalRevenue: s.totals.totalRevenue,
      periods: (s.periods ?? []).map((p) => ({ timestamp: p.timestamp, grossRevenue: p.grossRevenue, netRevenue: p.netRevenue })),
    };
  }

  async subscriptionStatuses(apiKey: string): Promise<SubscriptionStatus[]> {
    const statuses: SubscriptionStatus[] = [];
    const pages = await this.client(apiKey).subscriptions.search({ pageSize: 100 });
    for await (const page of pages) {
      statuses.push(...page.result.items.map((s) => s.status));
    }
    return statuses;
  }

  async createSplit(apiKey: string, storeId: string, recipients: RecipientShare[], description: string): Promise<{ id: string }> {
    const split = await this.client(apiKey).splits.create({
      description,
      type: "store",
      typeReference: storeId,
      recipients: recipients.map((r) => ({ recipientType: "store", recipientReference: r.storeId, amount: r.amount })),
    });
    return { id: split.id };
  }

  /** False only when CREEM says the split is gone (404) or disabled; other failures throw, so callers retry. */
  async splitExists(apiKey: string, splitId: string): Promise<boolean> {
    try {
      const split = await this.client(apiKey).splits.retrieve({ id: splitId });
      return split.enabled !== false;
    } catch (err) {
      if (err instanceof CreemError && err.statusCode === 404) return false;
      throw err;
    }
  }

  async deleteSplit(apiKey: string, splitId: string): Promise<void> {
    await this.client(apiKey).splits.delete({ id: splitId });
  }

  async createWebhook(apiKey: string, target: { url: string } | { cli: true }, events: readonly WebhookEventType[] = WATCHED_EVENTS): Promise<{ id: string; secret: string | null }> {
    const webhook = await this.client(apiKey).webhooks.create({
      name: "sliding-doors",
      events: [...events],
      ...("url" in target ? { url: target.url, deliveryMode: "http" } : { deliveryMode: "cli" }),
    });
    return { id: webhook.id, secret: webhook.secret ?? null };
  }

  async pendingEvents(apiKey: string, webhookId: string): Promise<{ id: string; body: string; signature?: string }[]> {
    const res = await this.client(apiKey).webhooks.listPendingEvents({ id: webhookId, limit: 50 });
    return res.items.map((e) => ({ id: e.id, body: e.body, signature: e.headers["creem-signature"] }));
  }

  async ackEvent(apiKey: string, webhookId: string, eventId: string): Promise<void> {
    await this.client(apiKey).webhooks.acknowledgeEvent({ id: webhookId, eventId, acknowledgeWebhookEventRequestEntity: { statusCode: 200 } });
  }

  async createCheckout(apiKey: string, productId: string): Promise<{ checkoutUrl: string }> {
    const checkout = await this.client(apiKey).checkouts.create({ productId });
    if (!checkout.checkoutUrl) throw new Error(`CREEM returned no checkout URL for ${productId}`);
    return { checkoutUrl: checkout.checkoutUrl };
  }

  private client(apiKey: string) {
    return creemClient(apiKey, this.mode);
  }
}
