import { describe, expect, it } from "vitest";
import { AgentDesk, CREDITS_PER_PACK } from "../../src/agents/agent-desk.js";
import { FARES } from "../../src/domain/ticket.js";
import { createSandbox, creemClient } from "../../src/clients/creem.js";
import { SdkCreemGateway } from "../../src/clients/creem-gateway.js";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { createApp } from "../../src/http/app.js";
import { ensurePlatformStore } from "../../src/platform.js";
import { Store } from "../../src/store.js";
import { testPurchase } from "../../scripts/test-purchase.js";

type Wallet = { plan: string; credits: number | null; allowance: { included: number } };

async function setup(upgrade = false) {
  const store = new Store(openDb(":memory:"));
  const creem = new SdkCreemGateway("test");
  if (upgrade) {
    const { apiKey, storeId } = await createSandbox();
    const sdk = creemClient(apiKey);
    const creditsProductId = await AgentDesk.ensureProduct(sdk);
    await sdk.products.update({ id: creditsProductId, updateProductRequestEntity: { description: "Refunded on decline" } });
    const hook = await creem.createWebhook(apiKey, { cli: true });
    store.setSetting("platform_store", { apiKey, storeId, webhookId: hook.id, webhookSecret: hook.secret, creditsProductId });
  }
  const platform = await ensurePlatformStore(store, creem, { mode: "test" });
  const desk = new AgentDesk(store, creem, (key) => creemClient(key, "test"), platform);
  const { app } = createApp({ store, creem, keenable: new KeenableClient(), llm: null, creemMode: "test", agentDesk: desk });
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const res = await app.request(path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  const investor = store.addInvestor({ name: "Agentic Fund", thesis: {}, creemStoreId: "sto_investor" });
  const wallet = async (): Promise<Wallet> => (await call("GET", `/api/investors/${investor.id}/wallet`)).json;
  const waitForWallet = async (check: (wallet: Wallet) => boolean) => {
    for (let i = 0; i < 30; i++) {
      await desk.pollOnce();
      const current = await wallet();
      if (check(current)) return current;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    throw new Error("CREEM did not update the wallet before the deadline");
  };
  return { store, platform, desk, investor, call, wallet, waitForWallet };
}

describe("Agent desk live (CREEM test mode)", () => {
  it("keeps the credit fare on decline, refunds an unanswered ticket, and charges for agent queries", async () => {
    const { store, platform, desk, investor, call, wallet, waitForWallet } = await setup();
    const startup = (name: string) => {
      const row = store.addStartup({ name, oneLiner: "x", sector: "SaaS", country: "FI", creemStoreId: "sto_x", creemApiKey: "key_x" });
      store.saveTraction(row.id, { currency: "EUR", mrr: 900, activeSubscriptions: 1, customers: 1, totalRevenue: 900, growthPct: null, churnPct: 0, series: [] });
      return row.id;
    };
    const intro = (startupId: string) => call("POST", `/api/investors/${investor.id}/intro`, { startupId });
    const respond = (id: string, accept: boolean) => call("POST", `/api/startups/${id}/intro/respond`, { investorId: investor.id, accept });

    expect((await call("POST", `/api/investors/${investor.id}/agent-key`)).status).toBe(402);
    for (const name of ["Free slot 1", "Free slot 2"]) {
      const target = startup(name);
      expect((await intro(target)).json.ticket.paidWith).toBe("allowance");
      expect((await respond(target, false)).status).toBe(200);
    }
    const target = startup("Ticketed");
    expect((await intro(target)).status).toBe(402);
    expect((await wallet()).credits).toBeNull();

    const { checkoutUrl } = (await call("POST", `/api/investors/${investor.id}/credits/checkout`)).json;
    await testPurchase(checkoutUrl, { email: "agent-owner@example.com", name: "Fund Ops" });
    await waitForWallet((current) => current.credits === CREDITS_PER_PACK);

    const sent = (await intro(target)).json.ticket;
    expect(sent).toMatchObject({ status: "requested", paidWith: "credits", value: { credits: FARES.ticket } });
    expect((await intro(target)).json.ticket.id).toBe(sent.id);
    expect((await wallet()).credits).toBe(CREDITS_PER_PACK - FARES.ticket);
    expect((await respond(target, false)).json.ticket).toMatchObject({ status: "declined", value: { credits: FARES.ticket } });
    expect((await wallet()).credits).toBe(CREDITS_PER_PACK - FARES.ticket);
    expect((await intro(target)).status).toBe(409);

    const unanswered = (await intro(startup("Unanswered"))).json.ticket;
    expect((await wallet()).credits).toBe(CREDITS_PER_PACK - 2 * FARES.ticket);
    expect((await call("POST", "/api/demo/expire-tickets")).json).toEqual({ returned: 1 });
    expect((await call("POST", "/api/demo/expire-tickets")).json).toEqual({ returned: 0 });
    const listed = (await call("GET", `/api/investors/${investor.id}/tickets`)).json;
    expect(listed.find((ticket: { id: string }) => ticket.id === unanswered.id)).toMatchObject({ status: "returned", value: { credits: 0 } });
    const left = CREDITS_PER_PACK - FARES.ticket;
    await desk.refundTicket(investor.id, FARES.ticket, unanswered.id); // replay the remote refund with the same id
    expect((await wallet()).credits).toBe(left);

    const { token } = (await call("POST", `/api/investors/${investor.id}/agent-key`)).json;
    expect((await call("GET", "/api/agent/balance", undefined, token)).json.credits).toBe(left);
    expect((await call("POST", "/api/agent/startups", { minMrr: 0 }, token)).json.creditsUsed).toBe(FARES.agentQuery);
    expect((await call("GET", "/api/agent/balance", undefined, token)).json.credits).toBe(left - FARES.agentQuery);
    expect((await call("POST", "/api/agent/startups", {}, "ax_wrong")).status).toBe(401);

    const accountId = store.getSetting<string>(`credits_account:${investor.id}`)!;
    await creemClient(platform.apiKey).customerCredits.debitAccount({
      id: accountId, debitRequestDto: { amount: String(left - FARES.agentQuery - 9), reference: "insufficient-credit-test", idempotencyKey: "insufficient-credit-test" },
    });
    expect((await wallet()).credits).toBe(9);
    expect((await intro(startup("Insufficient credits"))).status).toBe(402);
  }, 180_000);

  it("buys a monthly investor season and returns to free after immediate cancellation", async () => {
    const { platform, investor, call, wallet, waitForWallet } = await setup(true);
    const sdk = creemClient(platform.apiKey);
    expect((await sdk.webhooks.get({ id: platform.webhookId })).events).toContain("subscription.active");
    expect((await sdk.products.get({ id: platform.creditsProductId })).result.description).toContain("unanswered");
    const productId = platform.seasonProductIds?.investor;
    expect(productId).toBeTruthy();
    expect((await wallet()).plan).toBe("free");

    const checkout = await call("POST", `/api/investors/${investor.id}/plan/checkout`, { plan: "season" });
    expect(checkout.status).toBe(200);
    await testPurchase(checkout.json.checkoutUrl, { email: "season-owner@example.com", name: "Season Buyer" });
    try {
      expect(await waitForWallet((current) => current.plan === "season")).toMatchObject({ allowance: { included: 20 } });
    } finally {
      // The subscription can take a few seconds to appear after the checkout redirects.
      const subscriptions = await sdk.subscriptions.search({ productId });
      const subscription = subscriptions.result.items[0];
      if (subscription) await sdk.subscriptions.cancel({ id: subscription.id, cancelSubscriptionRequestEntity: { mode: "immediate" } });
    }
    expect(await waitForWallet((current) => current.plan === "free")).toMatchObject({ allowance: { included: 2 } });
  }, 180_000);
});
