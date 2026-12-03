import { beforeEach, describe, expect, it } from "vitest";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { eventFor } from "../../src/http/auth.js";
import { createApp } from "../../src/http/app.js";
import { Store } from "../../src/store.js";
import { FakeCreem, paidEvent } from "./fakes.js";

/**
 * B09: an opened split is not money received. Investors' capital is paid to the
 * startup outside the platform and stays "pledged" until the founder confirms it;
 * payouts are our computation, so they are always labelled estimated.
 */
describe("capital and estimated payouts (B09)", () => {
  let creem: FakeCreem;
  let store: Store;
  let api: ReturnType<typeof createApp>;
  let sandboxes = 0;

  const call = async (method: string, path: string, body?: unknown, actor?: string) => {
    const headers: Record<string, string> = { "Content-Type": "application/json", ...(actor ? { "X-Actor": actor } : {}) };
    const res = await api.app.request(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  const events = (type: string) => store.listEvents().filter((e) => e.type === type);

  /** A startup with a two-investor deal open (75% / 25% of 1000 cents). */
  const openDeal = async () => {
    const s = (await call("POST", "/api/startups", { name: "Seizury Diary", oneLiner: "x", sector: "Digital health", country: "FI" })).json as { id: string };
    const a = (await call("POST", "/api/investors", { name: "Angel A", thesis: {} })).json as { id: string };
    const b = (await call("POST", "/api/investors", { name: "Angel B", thesis: {} })).json as { id: string };
    const deal = (
      await call("POST", `/api/startups/${s.id}/deals`, {
        terms: { amount: 1000, sharePct: 8, capMultiple: 1.2 },
        participants: [{ investorId: a.id, weight: 0.75 }, { investorId: b.id, weight: 0.25 }],
        requireMatch: false,
      })
    ).json;
    return { s, a, b, deal };
  };

  beforeEach(() => {
    creem = new FakeCreem();
    store = new Store(openDb(":memory:"));
    sandboxes = 0;
    api = createApp({
      store,
      creem,
      keenable: new KeenableClient(undefined, (() => Promise.reject(new Error("offline"))) as typeof fetch),
      llm: null,
      creemMode: "test",
      newSandbox: async () => ({ apiKey: `key_${++sandboxes}`, storeId: `sto_${sandboxes}`, claimToken: "", claimUrl: "", expiresAt: "" }),
    });
  });

  it("presents an opened split as pledged capital, not money received", async () => {
    const { s, a, deal } = await openDeal();
    expect(deal.splitId).toBeTruthy();
    expect(deal.estimated).toBe(true);
    for (const r of deal.recipients) expect(r).toMatchObject({ capital: "pledged", capitalConfirmedAt: null });

    const detail = (await call("GET", `/api/startups/${s.id}`)).json;
    expect(detail.deals[0].recipients.every((r: { capital: string }) => r.capital === "pledged")).toBe(true);

    const [position] = (await call("GET", `/api/investors/${a.id}/deals`)).json;
    expect(position).toMatchObject({ invested: 750, capital: "pledged", estimated: true });
  });

  it("labels payouts and the cap as estimated", async () => {
    const { s } = await openDeal();
    const apiKey = store.getStartup(s.id)!.creemApiKey;
    creem.sell(apiKey, 100000);
    creem.queued.set(apiKey, [{ id: "evt_1", body: paidEvent("evt_1", "tran_1", 100000) }]);
    await api.watcher.pollOnce();
    expect(events("split_payout")[0]!.payload).toMatchObject({ estimated: true });
    expect(events("deal_repaid")[0]!.payload).toMatchObject({ estimated: true });
  });

  it("lets the founder confirm an investor's capital, once", async () => {
    const { s, a, b, deal } = await openDeal();
    const res = await call("POST", `/api/startups/${s.id}/deals/${deal.id}/capital`, { investorId: a.id }, `founder:${s.id}`);
    expect(res.status).toBe(200);
    const byInvestor = (id: string) => res.json.recipients.find((r: { investorId: string }) => r.investorId === id);
    expect(byInvestor(a.id)).toMatchObject({ capital: "confirmed" });
    expect(byInvestor(a.id).capitalConfirmedAt).toEqual(expect.any(Number));
    expect(byInvestor(b.id)).toMatchObject({ capital: "pledged" });
    expect((await call("GET", `/api/investors/${a.id}/deals`)).json[0].capital).toBe("confirmed");

    await call("POST", `/api/startups/${s.id}/deals/${deal.id}/capital`, { investorId: a.id }, `founder:${s.id}`);
    expect(events("capital_confirmed")).toHaveLength(1);
    expect(events("capital_confirmed")[0]!.payload).toMatchObject({ dealId: deal.id, investorId: a.id, amount: 750, confirmedBy: "founder" });
  });

  it("keeps the confirmation to the founder and the event to the two parties", async () => {
    const { s, a, b, deal } = await openDeal();
    const path = `/api/startups/${s.id}/deals/${deal.id}/capital`;
    expect((await call("POST", path, { investorId: a.id }, `investor:${a.id}`)).status).toBe(403);
    expect((await call("POST", path, { investorId: "nobody" }, `founder:${s.id}`)).status).toBe(404);
    expect((await call("POST", `/api/startups/${s.id}/deals/nope/capital`, { investorId: a.id }, `founder:${s.id}`)).status).toBe(404);

    await call("POST", path, { investorId: a.id }, `founder:${s.id}`);
    const event = events("capital_confirmed")[0]!;
    expect(eventFor(store, { role: "investor", id: a.id }, event)).not.toBeNull();
    expect(eventFor(store, { role: "founder", id: s.id }, event)).not.toBeNull();
    expect(eventFor(store, { role: "investor", id: b.id }, event)).toBeNull();
  });

  it("forgets confirmations on a rehearsal reset", async () => {
    const { s, a, deal } = await openDeal();
    await call("POST", `/api/startups/${s.id}/deals/${deal.id}/capital`, { investorId: a.id });
    // Deleting the deal would break the receipts' foreign key if they weren't removed first.
    expect((await call("POST", `/api/startups/${s.id}/reset-deals`)).status).toBe(200);
    expect(store.listDeals(s.id)).toHaveLength(0);
  });
});
