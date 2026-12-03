import { describe, expect, it } from "vitest";
import { SdkCreemGateway } from "../../src/clients/creem-gateway.js";
import { creemClient } from "../../src/clients/creem.js";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { createApp } from "../../src/http/app.js";
import { Launcher } from "../../src/agents/launcher.js";
import { Store } from "../../src/store.js";
import { testPurchase } from "../../scripts/test-purchase.js";

/**
 * Runs the money path against the real CREEM test API: fresh sandbox stores,
 * real products, real test-card purchases, real webhook events and a real split.
 */
describe("CREEM live (test mode)", () => {
  it("sale → traction → match → split → payout → split removed at cap", async () => {
    const store = new Store(openDb(":memory:"));
    const creem = new SdkCreemGateway("test");
    const api = createApp({ store, creem, keenable: new KeenableClient(), llm: null, creemMode: "test" });
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await api.app.request(path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const json = (await res.json()) as any;
      if (res.status >= 400) throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(json)}`);
      return json;
    };
    const drain = async (expectEvents: number) => {
      for (let i = 0; i < 20 && store.listEvents().filter((e) => e.type === "sale").length < expectEvents; i++) {
        await api.watcher.pollOnce();
        await new Promise((r) => setTimeout(r, 1500));
      }
    };

    // A startup gets its own sandbox store and a pull-mode webhook.
    const startup = await call("POST", "/api/startups", { name: "Live Test Diary", oneLiner: "Seizure diary app", sector: "Digital health", country: "FI" });
    const record = store.getStartup(startup.id)!;
    expect(record.creemStoreId).toMatch(/^sto_/);
    expect(record.webhookId).toMatch(/^wh_/);

    // Launcher creates real products and checkouts from a plan (no model needed for this step).
    const [tier] = await new Launcher(new KeenableClient(), { json: () => Promise.reject(new Error("unused")) }).launch(creemClient(record.creemApiKey, "test"), {
      positioning: "test",
      tiers: [{ name: "Diary Plus", price: 900, billing: "monthly", description: "Premium diary", rationale: "test", evidence: [] }],
    });
    expect(tier!.checkoutUrl).toContain("/checkout/");

    // Investors with their own sandbox stores; the bar is any verified revenue in digital health.
    const angelA = await call("POST", "/api/investors", { name: "Angel A", thesis: { sectors: ["Digital health"], minMrr: 1 } });
    const angelB = await call("POST", "/api/investors", { name: "Angel B", thesis: { sectors: ["Digital health"], minMrr: 1 } });

    // First real sale.
    await testPurchase(tier!.checkoutUrl);
    await drain(1);
    const traction = store.getTraction(startup.id)!;
    expect(traction.mrr).toBeGreaterThan(0);
    expect(traction.activeSubscriptions).toBe(1);
    expect(store.listEvents().filter((e) => e.type === "sale")).toHaveLength(1); // two webhooks, one payment
    expect(store.listEvents().filter((e) => e.type === "threshold_crossed")).toHaveLength(2);

    // Double consent, then a two-investor deal with a small cap so one more sale repays it.
    for (const a of [angelA, angelB]) {
      await call("POST", `/api/investors/${a.id}/intro`, { startupId: startup.id });
      await call("POST", `/api/startups/${startup.id}/intro/respond`, { investorId: a.id, accept: true });
    }
    const deal = await call("POST", `/api/startups/${startup.id}/deals`, {
      terms: { amount: 50, sharePct: 10, capMultiple: 1.2 },
      participants: [
        { investorId: angelA.id, weight: 0.5 },
        { investorId: angelB.id, weight: 0.5 },
      ],
    });
    expect(await creem.splitExists(record.creemApiKey, deal.splitId)).toBe(true);

    // Second real sale pays both investors and repays the cap; the real split is removed.
    const { checkoutUrl } = await call("POST", `/api/startups/${startup.id}/checkout`, { productId: tier!.productId });
    await testPurchase(checkoutUrl, { email: "buyer2@example.com", name: "Second Buyer" });
    await drain(2);
    const detail = await call("GET", `/api/startups/${startup.id}`);
    expect(detail.deals[0].recipients.every((r: { received: number }) => r.received > 0)).toBe(true);
    expect(detail.deals[0].status).toBe("repaid");
    expect(await creem.splitExists(record.creemApiKey, deal.splitId)).toBe(false);
  }, 240_000);
});
