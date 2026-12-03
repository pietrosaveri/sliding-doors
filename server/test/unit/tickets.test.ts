import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Creem } from "creem";
import { CreemError } from "creem/models/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentDesk, type PlatformStore } from "../../src/agents/agent-desk.js";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb, type Db } from "../../src/db.js";
import { DECLINE_COOLDOWN_MS, FARES, HOUR_MS, stampTicket } from "../../src/domain/ticket.js";
import { createApp } from "../../src/http/app.js";
import { Store, type InvestorRecord, type Startup } from "../../src/store.js";
import { FakeCreem, paidEvent } from "./fakes.js";

const platform: PlatformStore = {
  apiKey: "key", storeId: "platform", webhookId: "hook", webhookSecret: null,
  creditsProductId: "pack", seasonProductIds: { founder: "founder_season", investor: "investor_season" },
};

describe("ticket model v2", () => {
  let db: Db;
  let store: Store;
  let gateway: FakeCreem;
  let credits: FakeCredits;
  let desk: AgentDesk;
  let api: ReturnType<typeof createApp>;
  let startup: Startup;
  let investor: InvestorRecord;

  const addStartup = (name = "Ticketed") => store.addStartup({ name, oneLiner: "Private brief", sector: "SaaS", country: "FI", creemStoreId: "store", creemApiKey: name });
  const addInvestor = (thesis = {}) => store.addInvestor({ name: "Fund", creemStoreId: "fund", thesis });
  const actor = (who: Startup | InvestorRecord) => `${"oneLiner" in who ? "founder" : "investor"}:${who.id}`;
  const call = async (path: string, who: Startup | InvestorRecord, body?: unknown) => {
    const res = await api.app.request(`/api${path}`, {
      method: body === undefined ? "GET" : "POST", headers: { "Content-Type": "application/json", "X-Actor": actor(who) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };
  const intro = (target: Startup = startup) => call(`/investors/${investor.id}/intro`, investor, { startupId: target.id });
  const invite = (target: InvestorRecord = investor) => call(`/startups/${startup.id}/invite`, startup, { investorId: target.id });
  const answerIntro = (accept: boolean, target: Startup = startup) => call(`/startups/${target.id}/intro/respond`, target, { investorId: investor.id, accept });
  const answerInvite = (accept: boolean, target: InvestorRecord = investor) => call(`/investors/${target.id}/invite/respond`, target, { startupId: startup.id, accept });
  const wallet = async (owner: Startup | InvestorRecord) => (await call(`/${"oneLiner" in owner ? "startups" : "investors"}/${owner.id}/wallet`, owner)).json;
  const events = (type: string) => store.listEvents().filter((event) => event.type === type);
  async function sendAndDeclineAllowances() {
    for (const name of ["First", "Second"]) {
      const other = addStartup(name);
      await api.watcher.refreshTraction(other);
      expect((await intro(other)).json.ticket.paidWith).toBe("allowance");
      expect((await answerIntro(false, other)).status).toBe(200);
    }
  }
  async function deliver(id: string, eventType: string, object: unknown, at = Date.now()) {
    await desk.handle(JSON.stringify({ id, eventType, object, created_at: at }), id);
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T10:00:00Z"));
    db = openDb(":memory:");
    store = new Store(db);
    credits = new FakeCredits();
    gateway = new FakeCreem();
    desk = new AgentDesk(store, gateway, () => ({
      customerCredits: credits,
      checkouts: { create: async (checkout: unknown) => {
        credits.checkout = checkout;
        return { checkoutUrl: "https://checkout.test" };
      } },
    }) as unknown as Creem, platform);
    startup = addStartup();
    investor = addInvestor();
    api = createApp({ store, creem: gateway, keenable: new KeenableClient(), llm: null, creemMode: "test", requireActor: true, agentDesk: desk, ticketTtlHours: 2 });
    await api.watcher.refreshTraction(startup);
  });

  afterEach(() => {
    db.close();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("boards an invite and reveals only the name to the invited investor before boarding", async () => {
    store.saveResearch(startup.id, "twins", [{ name: "Private research" }]);
    const rival = addInvestor();
    const res = await invite();
    expect(res.status).toBe(200);
    expect(res.json.ticket).toMatchObject({
      status: "requested", direction: "startup_to_investor", paidWith: "allowance", expiresAt: Date.now() + 2 * HOUR_MS,
      stamps: [{ action: "invite", by: "startup" }], value: { credits: 0, invested: 0 },
    });
    const path = `/startups/${startup.id}`;
    expect((await call(path, investor)).json).toMatchObject({ name: startup.name, oneLiner: null, creemStoreId: null, research: { twins: null } });
    expect((await call(path, rival)).json.name).toBeNull();
    expect((await call(`/investors/${investor.id}/feed`, investor)).json[0].profile.name).toBe(startup.name);
    expect((await call("/events", investor)).json).toContainEqual(expect.objectContaining({ type: "invite_sent", payload: { ticketId: res.json.ticket.id, startupName: startup.name } }));
    expect((await call("/events", rival)).json.map((event: { type: string }) => event.type)).not.toContain("invite_sent");
    expect((await call(`${path}/tickets`, startup)).json[0].investorName).toBe(investor.name);

    const accepted = await answerInvite(true);
    expect(accepted.json.match.status).toBe("matched");
    expect(accepted.json.ticket).toMatchObject({ status: "boarded", expiresAt: null, stamps: [{ action: "invite" }, { action: "accept", by: "investor" }] });
    expect((await call(path, investor)).json.research.twins).toEqual([{ name: "Private research" }]);
    expect(events("matched")).toHaveLength(1);
    expect(await api.ticketDesk.sweep(true)).toBe(0);
    expect(stampTicket(accepted.json.ticket, "invest", Date.now(), { id: "deal", amount: 500 }).stamps.at(-1)).toMatchObject({ action: "invest", by: "investor", amount: 500 });
    expect(() => stampTicket(res.json.ticket, "invest", Date.now(), { id: "deal", amount: 500 })).toThrow(/boarded/);
  });

  it("accepts an invite for the investor at once with autoAcceptInvites, spending the fare", async () => {
    api = createApp({ store, creem: gateway, keenable: new KeenableClient(), llm: null, creemMode: "test", requireActor: true, agentDesk: desk, ticketTtlHours: 2, autoAcceptInvites: true });
    const res = await invite();
    expect(res.status).toBe(200);
    expect(res.json.match.status).toBe("matched");
    expect(res.json.ticket).toMatchObject({ status: "boarded", direction: "startup_to_investor", paidWith: "allowance" });
    expect(res.json.ticket.stamps.map((s: { action: string }) => s.action)).toEqual(["invite", "accept"]);
    expect(events("matched")).toHaveLength(1);
    expect((await answerInvite(true)).status).toBe(409);
    expect((await invite()).status).toBe(409);
  });

  it("checks the actor, direction, verified traction and thesis before spending", async () => {
    const picky = addInvestor({ minMrr: 500 });
    expect((await invite(picky)).status).toBe(409);
    expect((await intro(addStartup("Unverified"))).status).toBe(409);
    expect((await call(`/startups/${startup.id}/invite`, investor, { investorId: investor.id })).status).toBe(403);
    expect((await call(`/startups/${startup.id}/wallet`, investor)).status).toBe(403);
    expect((await call(`/startups/${startup.id}/tickets`, investor)).status).toBe(403);
    expect((await intro()).status).toBe(200);
    expect((await call(`/investors/${investor.id}/invite/respond`, startup, { startupId: startup.id, accept: true })).status).toBe(403);
    expect((await answerInvite(true)).status).toBe(409);
    expect((await answerIntro(true)).json.ticket.stamps.at(-1)).toMatchObject({ action: "accept", by: "startup" });
  });

  it("shares one open ticket across both directions and keeps repeat intros idempotent", async () => {
    const [first, second] = await Promise.all([intro(), intro()]);
    expect(first.json.ticket.id).toBe(second.json.ticket.id);
    expect((await wallet(investor)).allowance.used).toBe(1);
    expect(await invite()).toMatchObject({ status: 409, json: { ticket: { id: first.json.ticket.id } } });
    await answerIntro(false);
    const outgoing = await invite();
    expect(await intro()).toMatchObject({ status: 409, json: { ticket: { id: outgoing.json.ticket.id } } });
    expect((await invite()).status).toBe(409);
  });

  it("keeps a declined invite spent, enforces cooldown per sender and retains ticket history", async () => {
    const first = await invite();
    const answer = await answerInvite(false);
    expect(answer.json.ticket).toMatchObject({ status: "declined", expiresAt: null, stamps: [{ action: "invite" }, { action: "decline", by: "investor" }] });
    expect(events("invite_declined")[0]?.payload).toEqual({ direction: "startup_to_investor" });
    expect((await wallet(startup)).allowance.used).toBe(1);
    expect((await invite()).status).toBe(409);
    expect((await intro()).status).toBe(200);
    await answerIntro(false);
    vi.setSystemTime(Date.now() + DECLINE_COOLDOWN_MS - 1);
    expect((await invite()).status).toBe(409);
    vi.setSystemTime(Date.now() + 1);
    const next = await invite();
    expect(next.json.ticket.id).not.toBe(first.json.ticket.id);
    expect((await call(`/startups/${startup.id}/tickets`, startup)).json).toHaveLength(3);
  });

  it("debits credits only after allowance, leaves the fare spent on decline, and returns 402 when empty", async () => {
    expect(await wallet(investor)).toMatchObject({ credits: null, earned: 0, plan: "free", fares: FARES, ticketTtlHours: 2 });
    await sendAndDeclineAllowances();
    expect((await intro()).status).toBe(402);
    credits.bind(store, investor.id, FARES.ticket);
    const [first, second] = await Promise.all([intro(), intro()]);
    expect(first.json.ticket).toMatchObject({ paidWith: "credits", value: { credits: FARES.ticket } });
    expect(second.json.ticket.id).toBe(first.json.ticket.id);
    expect((await wallet(investor)).credits).toBe(0);
    expect((await answerIntro(false)).json.ticket).toMatchObject({ status: "declined", value: { credits: FARES.ticket } });
    expect((await wallet(investor)).credits).toBe(0);
    expect(events("intro_declined").at(-1)?.payload).toEqual({ refundedCredits: 0, direction: "investor_to_startup" });
    expect((await intro()).status).toBe(409);
    const other = addStartup("Third");
    await api.watcher.refreshTraction(other);
    expect((await intro(other)).status).toBe(402);
  });

  it("resumes a credit debit after a lost response and starts the TTL when the ticket is issued", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await sendAndDeclineAllowances();
    credits.bind(store, investor.id, FARES.ticket);
    credits.loseDebitAnswer = true;
    expect((await intro()).status).toBe(500);
    expect(store.getTicket(investor.id, startup.id)).toBeNull();
    vi.setSystemTime(Date.now() + 3 * HOUR_MS);
    expect(await api.ticketDesk.sweep()).toBe(0);
    expect(store.getTicket(investor.id, startup.id)?.expiresAt).toBe(Date.now() + 2 * HOUR_MS);
    expect((await wallet(investor)).credits).toBe(0);
    expect(events("intro_requested")).toHaveLength(3);
  });

  it("returns expired credits exactly once and resumes a forced expiry after a lost response", async () => {
    await sendAndDeclineAllowances();
    credits.bind(store, investor.id, FARES.ticket);
    const sent = (await intro()).json.ticket;
    credits.loseCreditAnswer = true;
    await expect(api.ticketDesk.sweep(true)).rejects.toThrow("Lost credit response");
    expect((await wallet(investor)).credits).toBe(FARES.ticket);
    expect((await answerIntro(true)).status).toBe(409);
    expect(await api.ticketDesk.sweep()).toBe(1); // resumes even before the original expiry time
    expect(await api.ticketDesk.sweep()).toBe(0);
    expect(credits.appliedCredits).toEqual([sent.id]);
    expect(store.getTicket(investor.id, startup.id)).toMatchObject({
      id: sent.id, status: "returned", expiresAt: null, stamps: [{ action: "intro" }, { action: "return", by: "platform", credits: -FARES.ticket }],
    });
    expect(events("ticket_returned")).toHaveLength(1);
    expect(events("ticket_returned")[0]?.payload).toEqual({ ticketId: sent.id, paidWith: "credits", direction: "investor_to_startup" });
    const next = (await intro()).json.ticket;
    expect(next.id).not.toBe(sent.id);
    expect(await api.ticketDesk.sweep()).toBe(0);
    vi.setSystemTime(next.expiresAt);
    expect((await answerIntro(false)).status).toBe(409);
    expect(await api.ticketDesk.sweep()).toBe(1);
    expect(credits.appliedCredits).toEqual([sent.id, next.id]);
  });

  it("restores the allowance in its original month and rolls usage over on the first", async () => {
    vi.setSystemTime(new Date("2026-12-31T23:00:00Z"));
    const old = (await intro()).json.ticket;
    expect((await wallet(investor)).allowance).toEqual({ included: 2, used: 1, resetsAt: Date.parse("2027-01-01T00:00:00Z") });
    vi.setSystemTime(new Date("2027-01-01T00:01:00Z"));
    const other = addStartup("New month");
    await api.watcher.refreshTraction(other);
    await intro(other);
    vi.setSystemTime(old.expiresAt);
    expect(await api.ticketDesk.sweep()).toBe(1);
    expect((await wallet(investor)).allowance).toEqual({ included: 2, used: 1, resetsAt: Date.parse("2027-02-01T00:00:00Z") });
    expect(await call("/demo/expire-tickets", investor, {})).toMatchObject({ status: 403 });
    expect(await call("/demo/expire-tickets", startup, {})).toMatchObject({ status: 200, json: { returned: 1 } });
    expect((await wallet(investor)).allowance.used).toBe(0);
  });

  it("grants each verified MRR milestone only once and returns earned tickets to the founder", async () => {
    gateway.sell(startup.creemApiKey, 2_000_000);
    const body = paidEvent("evt_sale", "txn", 2_000_000);
    await api.watcher.handleDelivery(startup, body, undefined);
    await api.watcher.handleDelivery(startup, body, undefined);
    await api.watcher.handleDelivery(startup, paidEvent("evt_duplicate_sale", "txn", 2_000_000), undefined);
    expect(events("tickets_earned").map((event) => event.payload)).toEqual([
      { earned: 1, milestone: 100_000 }, { earned: 2, milestone: 500_000 },
      { earned: 3, milestone: 1_000_000 }, { earned: 4, milestone: 2_000_000 },
    ]);
    gateway.sales.set(startup.creemApiKey, [0]);
    await api.watcher.refreshTraction(startup);
    gateway.sell(startup.creemApiKey, 2_000_000);
    await api.watcher.refreshTraction(startup);
    expect(events("tickets_earned")).toHaveLength(4);
    expect((await invite()).json.ticket.paidWith).toBe("earned");
    expect(await wallet(startup)).toMatchObject({ earned: 3, allowance: { used: 0 } });
    await api.ticketDesk.sweep(true);
    expect(await wallet(startup)).toMatchObject({ earned: 4, allowance: { used: 0 } });
  });

  it("credits founder packs privately, with checkout metadata and a separate account per side", async () => {
    expect((await call(`/startups/${startup.id}/credits/checkout`, startup, {})).json).toEqual({ checkoutUrl: "https://checkout.test" });
    expect(credits.checkout).toEqual({ productId: "pack", metadata: { startupId: startup.id } });
    const pack = { product: "pack", customer: "same_customer" };
    await deliver("pack_started", "checkout.completed", { ...pack, id: "founder_pack", metadata: { startupId: startup.id }, order: { status: "pending" } });
    expect((await wallet(startup)).credits).toBeNull();
    const founderPack = { ...pack, id: "founder_pack", metadata: { startupId: startup.id }, order: { status: "paid" } };
    await deliver("pack_founder", "checkout.completed", founderPack);
    await deliver("pack_redelivery", "checkout.completed", founderPack);
    await deliver("pack_investor", "checkout.completed", { ...pack, id: "investor_pack", metadata: { investorId: investor.id } });
    expect((await wallet(startup)).credits).toBe(100);
    expect((await wallet(investor)).credits).toBe(100);
    expect(credits.accounts.size).toBe(2);
    expect((await call("/events", investor)).json.filter((event: { type: string }) => event.type === "credits_granted")).toHaveLength(1);
  });

  it("uses founder credits after earned tickets and both allowance slots are spent", async () => {
    credits.bind(store, startup.id, FARES.ticket);
    for (const _ of [1, 2]) {
      const target = addInvestor();
      expect((await invite(target)).json.ticket.paidWith).toBe("allowance");
      await answerInvite(false, target);
    }
    const sent = (await invite()).json.ticket;
    expect(sent.paidWith).toBe("credits");
    expect((await wallet(startup)).credits).toBe(0);
    expect(await api.ticketDesk.sweep(true)).toBe(1);
    expect((await wallet(startup)).credits).toBe(FARES.ticket);
  });

  it("activates a season after the checkout and payment correlate, cancels and ignores late older events", async () => {
    const plans = (await call("/plans", investor)).json;
    expect(plans).toHaveLength(4);
    expect(plans).toContainEqual(expect.objectContaining({ side: "investor", plan: "season", price: 14900, ticketsPerMonth: 20 }));
    const path = `/investors/${investor.id}/plan/checkout`;
    expect((await call(path, investor, { plan: "free" })).status).toBe(400);
    expect((await call(path, investor, { plan: "season" })).status).toBe(200);
    expect(credits.checkout).toEqual({ productId: "investor_season", metadata: { investorId: investor.id } });
    const sub = { id: "subscription", product: "investor_season", current_period_end_date: new Date(Date.now() + HOUR_MS).toISOString() };
    await deliver("paid", "subscription.paid", sub); // subscription event has no checkout metadata
    expect((await wallet(investor)).plan).toBe("free");
    await deliver("checkout_season", "checkout.completed", { product: "investor_season", subscription: sub, metadata: { investorId: investor.id } });
    expect(await wallet(investor)).toMatchObject({ plan: "season", allowance: { included: 20 } });
    await deliver("canceled", "subscription.canceled", sub, Date.now() + 1);
    await deliver("late_active", "subscription.active", sub);
    expect(await wallet(investor)).toMatchObject({ plan: "free", allowance: { included: 2 } });
    expect(events("plan_changed").map((event) => event.payload)).toEqual([{ plan: "season" }, { plan: "free" }]);
  });

  it("expires founder season at the period end without requiring a cancellation webhook", async () => {
    const end = Date.now() + HOUR_MS;
    await deliver("active_founder", "subscription.active", {
      id: "founder_sub", product: "founder_season", current_period_end_date: new Date(end).toISOString(), metadata: { startupId: startup.id },
    });
    expect(await wallet(startup)).toMatchObject({ plan: "season", allowance: { included: 5 } });
    vi.setSystemTime(end);
    expect(await wallet(startup)).toMatchObject({ plan: "free", allowance: { included: 2 } });
    desk.expireSeasons();
    desk.expireSeasons();
    expect(events("plan_changed").map((event) => event.payload)).toEqual([{ plan: "season" }, { plan: "free" }]);
  });
});

it("migrates existing requested, boarded and historically returned tickets", () => {
  const directory = mkdtempSync(join(tmpdir(), "legacy-tickets-"));
  const file = join(directory, "test.db");
  try {
    const db = openDb(file);
    const store = new Store(db);
    const startup = store.addStartup({ name: "Old", oneLiner: "Old", sector: "SaaS", country: "FI", creemStoreId: "store", creemApiKey: "key" });
    db.exec(`DROP TABLE tickets;
      CREATE TABLE tickets (id TEXT PRIMARY KEY, investor_id TEXT, startup_id TEXT, status TEXT, stamps TEXT, updated_at INTEGER, UNIQUE(investor_id, startup_id));`);
    const ids = ["requested", "boarded", "returned"].map((status) => {
      const investor = store.addInvestor({ name: status, creemStoreId: status, thesis: {} });
      const stamps = [{ action: "intro", by: "investor", credits: 10, ref: "legacy", amount: 0, at: 1000 }];
      if (status === "boarded") stamps.push({ action: "accept", by: "startup", credits: 0, ref: "", amount: 0, at: 2000 });
      if (status === "returned") stamps.push({ action: "return", by: "startup", credits: -10, ref: "legacy", amount: 0, at: 2000 });
      db.prepare("INSERT INTO tickets VALUES (?, ?, ?, ?, ?, ?)").run(status, investor.id, startup.id, status, JSON.stringify(stamps), 2000);
      return investor.id;
    });
    db.close();
    const updated = openDb(file, 5);
    const migrated = new Store(updated);
    expect(migrated.getTicket(ids[0]!, startup.id)).toMatchObject({ direction: "investor_to_startup", status: "requested", paidWith: "credits", expiresAt: 1000 + 5 * HOUR_MS });
    expect(migrated.getTicket(ids[1]!, startup.id)).toMatchObject({ direction: "investor_to_startup", status: "boarded", paidWith: "credits", expiresAt: null });
    expect(migrated.getTicket(ids[2]!, startup.id)).toMatchObject({ direction: "investor_to_startup", status: "returned", paidWith: "credits", expiresAt: null });
    updated.close();
    openDb(file).close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

class FakeCredits {
  accounts = new Map<string, { balance: number; customerId: string; name: string }>();
  appliedCredits: string[] = [];
  private debitKeys = new Set<string>();
  loseCreditAnswer = false;
  loseDebitAnswer = false;
  checkout: unknown;

  bind(store: Store, ownerId: string, balance: number): void {
    this.accounts.set(ownerId, { balance, customerId: ownerId, name: ownerId });
    store.setSetting(`credits_account:${ownerId}`, ownerId);
  }
  async *listAccounts({ customerId }: { customerId: string }) {
    yield { result: { data: [...this.accounts].filter(([, account]) => account.customerId === customerId).map(([id, account]) => ({ id, name: account.name })) } };
  }
  async createAccount({ customerId, name }: { customerId: string; name: string }) {
    const id = `account_${this.accounts.size + 1}`;
    this.accounts.set(id, { balance: 0, customerId, name });
    return { id };
  }
  async getAccountBalance({ id }: { id: string }) {
    return { balance: String(this.accounts.get(id)!.balance) };
  }
  async debitAccount({ id, debitRequestDto: dto }: { id: string; debitRequestDto: { amount: string; idempotencyKey: string } }) {
    if (this.debitKeys.has(dto.idempotencyKey)) throw providerError("Duplicate idempotency key", 409);
    const account = this.accounts.get(id)!;
    if (account.balance < Number(dto.amount)) throw providerError("Insufficient balance", 422);
    this.debitKeys.add(dto.idempotencyKey);
    account.balance -= Number(dto.amount);
    if (this.loseDebitAnswer) {
      this.loseDebitAnswer = false;
      throw new Error("Lost debit response");
    }
  }
  async creditAccount({ id, creditDebitRequestDto: dto }: { id: string; creditDebitRequestDto: { amount: string; idempotencyKey: string } }) {
    if (this.appliedCredits.includes(dto.idempotencyKey)) throw providerError("Duplicate idempotency key", 409);
    this.appliedCredits.push(dto.idempotencyKey);
    this.accounts.get(id)!.balance += Number(dto.amount);
    if (this.loseCreditAnswer) {
      this.loseCreditAnswer = false;
      throw new Error("Lost credit response");
    }
  }
}
function providerError(message: string, status: number): CreemError {
  return new CreemError(message, { request: new Request("https://test-api.creem.io"), response: new Response("{}", { status }), body: "{}" });
}
