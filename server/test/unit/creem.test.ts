import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseCreemEvent, paymentFromEvent, verifyCreemSignature } from "../../src/clients/creem.js";

/** Bodies captured from a real CREEM test-mode purchase (€9.00 monthly subscription). */
const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), "utf8");

describe("CREEM webhooks", () => {
  it("verifies HMAC-SHA256 signatures over the raw body", () => {
    const body = fixture("checkout-completed");
    const secret = "whsec_test";
    const signature = createHmac("sha256", secret).update(body).digest("hex");
    expect(verifyCreemSignature(body, signature, secret)).toBe(true);
    expect(verifyCreemSignature(body + " ", signature, secret)).toBe(false);
    expect(verifyCreemSignature(body, undefined, secret)).toBe(false);
  });

  it("reads the same payment from checkout.completed and subscription.paid", () => {
    const checkout = paymentFromEvent(parseCreemEvent(fixture("checkout-completed")));
    const paid = paymentFromEvent(parseCreemEvent(fixture("subscription-paid")));
    expect(checkout).toEqual({ transactionId: "tran_y7EJdPde695m6iVIxIomd", amountPaid: 900, taxAmount: 183, currency: "EUR" });
    expect(paid?.transactionId).toBe(checkout?.transactionId);
    expect(paid?.amountPaid).toBe(900);
  });

  it("ignores events that carry no payment", () => {
    expect(paymentFromEvent({ id: "e", eventType: "subscription.canceled", createdAt: 0, object: {} })).toBeNull();
  });
});
