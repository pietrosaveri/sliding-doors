import { createHmac, timingSafeEqual } from "node:crypto";
import { Creem } from "creem";

/**
 * Thin layer over the official CREEM SDK. Each startup, investor and the platform
 * itself is a separate CREEM store with its own API key, so clients are per store.
 */
export type CreemMode = "test" | "prod";

export const CREEM_BASE_URL: Record<CreemMode, string> = {
  test: "https://test-api.creem.io",
  prod: "https://api.creem.io",
};

const USER_AGENT = "arctic-express/0.1";

export function creemClient(apiKey: string, mode: CreemMode = "test"): Creem {
  return new Creem({ apiKey, server: mode });
}

export interface Sandbox {
  apiKey: string;
  storeId: string;
  claimToken: string;
  claimUrl: string;
  expiresAt: string;
}

/**
 * Creates a CREEM test store with no account and no key (not covered by the SDK).
 * The store expires after 7 days unless a human claims it at creem.io/claim.
 */
export async function createSandbox(fetchImpl: typeof fetch = fetch): Promise<Sandbox> {
  const res = await fetchImpl(`${CREEM_BASE_URL.test}/v1/sandboxes`, {
    method: "POST",
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) throw new Error(`CREEM sandbox creation failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as Sandbox;
}

/** CREEM signs webhook bodies with HMAC-SHA256 (hex) in the `creem-signature` header. */
export function verifyCreemSignature(rawBody: string, signature: string | undefined, secret: string): boolean {
  if (!signature) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The subset of a CREEM webhook payload we rely on. */
export interface CreemEvent {
  id: string;
  eventType: string;
  createdAt: number | string;
  object: Record<string, unknown>;
}

export function parseCreemEvent(body: string, fallbackId?: string): CreemEvent {
  const parsed = JSON.parse(body) as { id?: string; eventType?: string; created_at?: number | string; object?: Record<string, unknown> };
  if (!parsed.eventType || !parsed.object) throw new Error("Not a CREEM event payload");
  return {
    id: parsed.id ?? fallbackId ?? "",
    eventType: parsed.eventType,
    createdAt: parsed.created_at ?? Date.now(),
    object: parsed.object,
  };
}

export interface PaymentFromEvent {
  transactionId: string;
  amountPaid: number;
  taxAmount: number;
  currency: string;
}

/**
 * A subscription sale fires both `checkout.completed` and `subscription.paid`
 * for the same transaction, so callers dedupe on `transactionId`.
 */
export function paymentFromEvent(event: CreemEvent): PaymentFromEvent | null {
  const o = event.object;
  if (event.eventType === "checkout.completed") {
    const order = o.order as Record<string, unknown> | undefined;
    if (!order || order.status !== "paid" || typeof order.transaction !== "string") return null;
    return {
      transactionId: order.transaction,
      amountPaid: Number(order.amount_paid ?? order.amount ?? 0),
      taxAmount: Number(order.tax_amount ?? 0),
      currency: String(order.currency ?? "EUR"),
    };
  }
  if (event.eventType === "subscription.paid") {
    const tx = o.last_transaction as Record<string, unknown> | undefined;
    if (!tx || typeof tx.id !== "string" || tx.status !== "paid") return null;
    return {
      transactionId: tx.id,
      amountPaid: Number(tx.amount_paid ?? tx.amount ?? 0),
      taxAmount: Number(tx.tax_amount ?? 0),
      currency: String(tx.currency ?? "EUR"),
    };
  }
  return null;
}
