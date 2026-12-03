import { readFileSync } from "node:fs";
import type { Creem } from "creem";
import { CreemError } from "creem/models/errors";
import { beforeEach, describe, expect, it } from "vitest";
import { AgentDesk, CREDITS_PER_PACK, type PlatformStore } from "../../src/agents/agent-desk.js";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { payoutFor } from "../../src/domain/deal.js";
import { createApp } from "../../src/http/app.js";
import { Store } from "../../src/store.js";
import { FakeCreem, paidEvent } from "./fakes.js";

/**
 * B01: a CREEM event whose processing fails halfway resumes on redelivery,
 * without losing a step or counting anything twice.
 */

const fixture = (name: string, eventId: string) => {
  const body = JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), "utf8"));
  body.id = eventId;
  return JSON.stringify(body);
};
const tick = () => new Promise((r) => setTimeout(r, 5));

describe("sale events resume after a failure", () => {
  let creem: FakeCreem;
  let store: Store;
  let api: ReturnType<typeof createApp>;
  let sandboxes = 0;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await api.app.request(path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  const events = (type: string) => store.listEvents().filter((e) => e.type === type);
  const newStartup = async (name = "Seizury Diary") => {
    const s = (await call("POST", "/api/startups", { name, oneLiner: "Seizure diary app", sector: "Digital health", country: "FI" })).json;
    return { id: s.id as string, apiKey: store.getStartup(s.id)!.creemApiKey };
  };
  /** One investor taking the whole 8% share, repaid at 1.2× €10. */
  const openDeal = async (startupId: string) => {
    const investor = (await call("POST", "/api/investors", { name: "Angel", thesis: {} })).json;
    const res = await call("POST", `/api/startups/${startupId}/deals`, {
      terms: { amount: 1000, sharePct: 8, capMultiple: 1.2 },
      participants: [{ investorId: investor.id, weight: 1 }],
      requireMatch: false,
    });
    expect(res.status).toBe(201);
    return res.json as { id: string; splitId: string };
  };
  const deal = (startupId: string) => store.listDeals(startupId)[0]!;

  beforeEach(() => {
    creem = new FakeCreem();
    store = new Store(openDb(":memory:"));
    sandboxes = 0;
    api = createApp({
      store,
      creem,
      keenable: new KeenableClient(undefined, (() => Promise.reject(new Error("no network in unit tests"))) as typeof fetch),
      llm: null,
      creemMode: "test",
      newSandbox: async () => ({ apiKey: `key_${++sandboxes}`, storeId: `sto_${sandboxes}`, claimToken: "", claimUrl: "", expiresAt: "" }),
    });
  });

  it("retries the traction refresh when CREEM stats fails, counting the sale once", async () => {
    const s = await newStartup();
    creem.sell(s.apiKey, 900);
    creem.queued.set(s.apiKey, [{ id: "evt_1", body: paidEvent("evt_1", "tran_1", 900) }]);

    creem.failNext("stats");
    expect(await api.watcher.pollOnce()).toBe(0);
    expect(creem.queued.get(s.apiKey)).toHaveLength(1); // not acknowledged: CREEM keeps it
    expect(store.getTraction(s.id)).toBeNull();
    expect(store.isProcessed("evt_1")).toBe(false);

    expect(await api.watcher.pollOnce()).toBe(1);
    expect(creem.queued.get(s.apiKey)).toHaveLength(0);
    expect(store.getTraction(s.id)?.mrr).toBe(900);
    expect(events("sale")).toHaveLength(1);
    expect(creem.calls.stats).toBe(2);
  });

  it("retries removing the split at the cap without paying the investors twice", async () => {
    const s = await newStartup();
    const opened = await openDeal(s.id);
    const perSale = payoutFor({ amountPaid: 10000, taxAmount: 0 }, 8);

    creem.queued.set(s.apiKey, [{ id: "evt_a", body: paidEvent("evt_a", "tran_a", 10000) }]);
    await api.watcher.pollOnce();
    expect(deal(s.id).recipients[0]!.received).toBe(perSale);

    // The second sale reaches the €12 cap, but CREEM fails to delete the split.
    creem.failNext("deleteSplit");
    creem.queued.set(s.apiKey, [{ id: "evt_b", body: paidEvent("evt_b", "tran_b", 10000) }]);
    expect(await api.watcher.pollOnce()).toBe(0);
    expect(deal(s.id).status).toBe("active");
    expect(creem.splits.has(opened.splitId)).toBe(true);
    expect(deal(s.id).recipients[0]!.received).toBe(2 * perSale);

    // Redelivery: the payout isn't counted again; the split is removed and the deal closes.
    expect(await api.watcher.pollOnce()).toBe(1);
    expect(deal(s.id).recipients[0]!.received).toBe(2 * perSale);
    expect(deal(s.id).status).toBe("repaid");
    expect(creem.deletedSplits).toEqual([opened.splitId]);
    expect(events("split_payout")).toHaveLength(2);
    expect(events("deal_repaid")).toHaveLength(1);
  });

  it("treats a split that is already gone as removed when settling the cap", async () => {
    const s = await newStartup();
    const opened = await openDeal(s.id);
    creem.splits.delete(opened.splitId); // e.g. a previous attempt deleted it, then crashed
    creem.queued.set(s.apiKey, [
      { id: "evt_a", body: paidEvent("evt_a", "tran_a", 10000) },
      { id: "evt_b", body: paidEvent("evt_b", "tran_b", 10000) },
    ]);
    expect(await api.watcher.pollOnce()).toBe(2);
    expect(deal(s.id).status).toBe("repaid");
    expect(creem.deletedSplits).toEqual([]);
  });

  it("counts checkout.completed and subscription.paid for one transaction as one sale and one payout", async () => {
    const s = await newStartup();
    await openDeal(s.id);
    creem.queued.set(s.apiKey, [
      { id: "evt_checkout", body: fixture("checkout-completed", "evt_checkout") },
      { id: "evt_paid", body: fixture("subscription-paid", "evt_paid") },
    ]);
    expect(await api.watcher.pollOnce()).toBe(2);
    expect(events("sale")).toHaveLength(1);
    expect(events("split_payout")).toHaveLength(1);
    // The real €9.00 test sale with €1.83 VAT.
    expect(deal(s.id).recipients[0]!.received).toBe(payoutFor({ amountPaid: 900, taxAmount: 183 }, 8));
  });

  it("ignores an event delivered again after it was fully processed", async () => {
    const s = await newStartup();
    await openDeal(s.id);
    const body = paidEvent("evt_1", "tran_1", 900);
    creem.queued.set(s.apiKey, [{ id: "evt_1", body }]);
    await api.watcher.pollOnce();
    const statsCalls = creem.calls.stats;

    creem.queued.set(s.apiKey, [{ id: "evt_1", body }]);
    expect(await api.watcher.pollOnce()).toBe(1); // acknowledged
    expect(creem.calls.stats).toBe(statsCalls);
    expect(events("sale")).toHaveLength(1);
    expect(events("split_payout")).toHaveLength(1);
  });

  it("does not credit a deal opened after the sale when that sale is retried", async () => {
    const s = await newStartup();
    creem.failNext("stats");
    creem.queued.set(s.apiKey, [{ id: "evt_1", body: paidEvent("evt_1", "tran_1", 10000) }]);
    await api.watcher.pollOnce();
    await tick();

    await openDeal(s.id);
    await api.watcher.pollOnce();
    expect(store.isProcessed("evt_1")).toBe(true);
    expect(deal(s.id).recipients[0]!.received).toBe(0);
    expect(events("split_payout")).toHaveLength(0);
  });

  it("answers 500 to a webhook whose processing failed, so CREEM delivers it again", async () => {
    const s = await newStartup();
    creem.failNext("stats");
    const body = paidEvent("evt_1", "tran_1", 900);
    const first = await api.app.request(`/api/webhooks/creem/${s.id}`, { method: "POST", body });
    expect(first.status).toBe(500);
    const second = await api.app.request(`/api/webhooks/creem/${s.id}`, { method: "POST", body });
    expect(second.status).toBe(200);
    expect(store.getTraction(s.id)).not.toBeNull();
    expect(events("sale")).toHaveLength(1);
  });

  it("drops unreadable events and keeps polling other startups when one fails", async () => {
    const a = await newStartup("A");
    const b = await newStartup("B");
    creem.queued.set(a.apiKey, [{ id: "evt_bad", body: "not json" }]);
    creem.queued.set(b.apiKey, [{ id: "evt_b", body: paidEvent("evt_b", "tran_b", 900) }]);
    expect(await api.watcher.pollOnce()).toBe(2);
    expect(creem.queued.get(a.apiKey)).toHaveLength(0);

    creem.queued.set(b.apiKey, [{ id: "evt_b2", body: paidEvent("evt_b2", "tran_b2", 900) }]);
    creem.failNext("pendingEvents"); // A's store can't be reached
    expect(await api.watcher.pollOnce()).toBe(1);
    expect(events("sale")).toHaveLength(2);
  });
});

describe("credit packs resume after a failure", () => {
  const platform: PlatformStore = { apiKey: "key_platform", storeId: "sto_platform", webhookId: "wh_platform", webhookSecret: null, creditsProductId: "prod_pack" };
  let creem: FakeCreem;
  let store: Store;
  let credits: FakeCredits;
  let desk: AgentDesk;
  let investorId: string;

  const packEvent = (eventId: string, checkoutId = "ch_1") =>
    JSON.stringify({ id: eventId, eventType: "checkout.completed", created_at: Date.now(), object: { id: checkoutId, product: { id: "prod_pack" }, customer: { id: "cust_1" }, metadata: { investorId } } });
  const queue = (...events: { id: string; body: string }[]) => creem.queued.set(platform.apiKey, events);
  const granted = () => store.listEvents().filter((e) => e.type === "credits_granted");

  beforeEach(() => {
    creem = new FakeCreem();
    store = new Store(openDb(":memory:"));
    credits = new FakeCredits();
    desk = new AgentDesk(store, creem, () => ({ customerCredits: credits }) as unknown as Creem, platform);
    investorId = store.addInvestor({ name: "Angel", creemStoreId: "sto_angel", thesis: {} }).id;
  });

  it("retries a failed grant and credits the pack once", async () => {
    queue({ id: "evt_1", body: packEvent("evt_1") });
    credits.failNext = 1;
    expect(await desk.pollOnce()).toBe(0);
    expect(creem.queued.get(platform.apiKey)).toHaveLength(1);
    expect(granted()).toHaveLength(0);

    expect(await desk.pollOnce()).toBe(1);
    expect(await desk.credits(investorId)).toBe(CREDITS_PER_PACK);
    expect(credits.accounts).toHaveLength(1);
    expect(granted()).toHaveLength(1);
  });

  it("doesn't credit twice when CREEM applied the credit but the answer was lost", async () => {
    queue({ id: "evt_1", body: packEvent("evt_1") });
    credits.loseNextAnswer = true;
    await desk.pollOnce();
    expect(await desk.pollOnce()).toBe(1); // the retry gets 409 for the same idempotency key
    expect(await desk.credits(investorId)).toBe(CREDITS_PER_PACK);
    expect(granted()).toHaveLength(1);
  });

  it("finds the account CREEM already has instead of opening a second one", async () => {
    credits.accounts.push({ id: "acc_existing", customerId: "cust_1", name: `Tickets investor ${investorId}`, balance: 0 });
    queue({ id: "evt_1", body: packEvent("evt_1") });
    await desk.pollOnce();
    expect(credits.accounts).toHaveLength(1);
    expect(await desk.credits(investorId)).toBe(CREDITS_PER_PACK);
  });

  it("grants one pack per checkout, however many times or ways it is delivered", async () => {
    queue({ id: "evt_1", body: packEvent("evt_1") }, { id: "evt_1", body: packEvent("evt_1") }, { id: "evt_2", body: packEvent("evt_2") });
    await desk.pollOnce();
    // Pushed over HTTP too.
    await desk.handle(packEvent("evt_1"), "evt_1");
    expect(await desk.credits(investorId)).toBe(CREDITS_PER_PACK);
    expect(granted()).toHaveLength(1);

    queue({ id: "evt_3", body: packEvent("evt_3", "ch_2") });
    await desk.pollOnce();
    expect(await desk.credits(investorId)).toBe(2 * CREDITS_PER_PACK);
  });
});

/** In-memory CREEM Customer Credits with idempotency keys. */
class FakeCredits {
  accounts: { id: string; customerId: string; name: string; balance: number }[] = [];
  failNext = 0;
  loseNextAnswer = false;
  private applied = new Set<string>();

  async *listAccounts({ customerId }: { customerId: string }) {
    yield { result: { data: this.accounts.filter((a) => a.customerId === customerId) } };
  }
  async createAccount({ customerId, name }: { customerId: string; name: string }) {
    const account = { id: `acc_${this.accounts.length + 1}`, customerId, name, balance: 0 };
    this.accounts.push(account);
    return { id: account.id };
  }
  async creditAccount({ id, creditDebitRequestDto: dto }: { id: string; creditDebitRequestDto: { amount: string; idempotencyKey: string } }) {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error("CREEM credits temporarily unavailable");
    }
    if (this.applied.has(dto.idempotencyKey)) {
      const response = new Response("{}", { status: 409 });
      throw new CreemError("Duplicate idempotency key", { response, request: new Request("https://test-api.creem.io"), body: "{}" });
    }
    this.applied.add(dto.idempotencyKey);
    this.accounts.find((a) => a.id === id)!.balance += Number(dto.amount);
    if (this.loseNextAnswer) {
      this.loseNextAnswer = false;
      throw new Error("socket hang up");
    }
    return {};
  }
  async getAccountBalance({ id }: { id: string }) {
    return { balance: String(this.accounts.find((a) => a.id === id)!.balance) };
  }
}
