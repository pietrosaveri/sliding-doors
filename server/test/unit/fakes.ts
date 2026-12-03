import { readFileSync } from "node:fs";
import type { CreemGateway } from "../../src/clients/creem-gateway.js";
import type { RecipientShare } from "../../src/domain/deal.js";
import type { StatsSnapshot, SubscriptionStatus } from "../../src/domain/traction.js";
import type { Llm } from "../../src/agents/llm.js";

/** In-memory CREEM: stores, sales, splits and queued webhook events. */
export class FakeCreem implements CreemGateway {
  sales = new Map<string, number[]>();
  splits = new Map<string, { storeId: string; recipients: RecipientShare[] }>();
  deletedSplits: string[] = [];
  queued = new Map<string, { id: string; body: string; signature?: string }[]>();
  /** Calls so far, per method. */
  calls: Record<string, number> = {};
  private failures = new Map<string, number>();
  private nextId = 1;

  sell(apiKey: string, amount: number): void {
    this.sales.set(apiKey, [...(this.sales.get(apiKey) ?? []), amount]);
  }

  /** Makes the next `times` calls of a method fail, like a CREEM outage or timeout. */
  failNext(method: keyof CreemGateway, times = 1): void {
    this.failures.set(method, times);
  }

  private call(method: keyof CreemGateway): void {
    this.calls[method] = (this.calls[method] ?? 0) + 1;
    const left = this.failures.get(method) ?? 0;
    if (left > 0) {
      this.failures.set(method, left - 1);
      throw new Error(`CREEM ${method} temporarily unavailable`);
    }
  }

  async stats(apiKey: string, opts: { currency: "EUR" | "USD" }): Promise<StatsSnapshot> {
    this.call("stats");
    const sales = this.sales.get(apiKey) ?? [];
    const total = sales.reduce((s, a) => s + a, 0);
    return { currency: opts.currency, monthlyRecurringRevenue: total, netMonthlyRecurringRevenue: total, activeSubscriptions: sales.length, totalCustomers: sales.length, totalRevenue: total, periods: [] };
  }
  async subscriptionStatuses(apiKey: string): Promise<SubscriptionStatus[]> {
    return (this.sales.get(apiKey) ?? []).map(() => "active");
  }
  async createSplit(_apiKey: string, storeId: string, recipients: RecipientShare[]) {
    this.call("createSplit");
    const id = `split_${this.nextId++}`;
    this.splits.set(id, { storeId, recipients });
    return { id };
  }
  async splitExists(_apiKey: string, splitId: string) {
    this.call("splitExists");
    return this.splits.has(splitId);
  }
  async deleteSplit(_apiKey: string, splitId: string) {
    this.call("deleteSplit");
    this.splits.delete(splitId);
    this.deletedSplits.push(splitId);
  }
  async createWebhook() {
    return { id: `wh_${this.nextId++}`, secret: null };
  }
  async pendingEvents(apiKey: string) {
    this.call("pendingEvents");
    return this.queued.get(apiKey) ?? [];
  }
  async ackEvent(apiKey: string, _webhookId: string, eventId: string) {
    this.queued.set(apiKey, (this.queued.get(apiKey) ?? []).filter((e) => e.id !== eventId));
  }
  async createCheckout(_apiKey: string, productId: string) {
    this.call("createCheckout");
    return { checkoutUrl: `https://checkout.test/${productId}/${this.nextId++}` };
  }
}

/** A CREEM webhook body for a paid subscription, based on the real captured payload. */
export function paidEvent(eventId: string, transactionId: string, amountPaid: number, taxAmount = 0): string {
  const body = JSON.parse(readFileSync(new URL("../fixtures/subscription-paid.json", import.meta.url), "utf8"));
  body.id = eventId;
  body.object.last_transaction = { ...body.object.last_transaction, id: transactionId, amount: amountPaid, amount_paid: amountPaid, tax_amount: taxAmount };
  return JSON.stringify(body);
}

/** Answers each structured request with the next scripted reply. */
export class ScriptedLlm implements Llm {
  calls: { system: string; user: string }[] = [];
  constructor(private readonly replies: unknown[]) {}
  async json<T>(_schema: unknown, request: { system: string; user: string }): Promise<T> {
    this.calls.push(request);
    if (this.replies.length === 0) throw new Error("No scripted reply left");
    return this.replies.shift() as T;
  }
}

/** A fetch stub answering Keenable search calls from a list of results. */
export function keenableFetch(results: { title: string; url: string; description?: string; snippet?: string; acquired_at?: string }[]) {
  const requests: { url: string; body: unknown }[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify({ results }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { impl, requests };
}
