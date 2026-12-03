import { beforeEach, describe, expect, it } from "vitest";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { createApp } from "../../src/http/app.js";
import { Store } from "../../src/store.js";
import { FakeCreem, paidEvent } from "./fakes.js";

/**
 * The whole money path through the HTTP API, with CREEM faked in memory:
 * sale → verified traction → investor alert → double-consent match →
 * syndicate split → payouts → split removed at the cap.
 */
describe("startup to repaid deal", () => {
  let creem: FakeCreem;
  let store: Store;
  let api: ReturnType<typeof createApp>;
  let sandboxes = 0;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await api.app.request(path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };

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

  it("runs end to end", async () => {
    const startup = (await call("POST", "/api/startups", { name: "Seizury Diary", oneLiner: "Seizure diary app", sector: "Digital health", country: "FI" })).json;
    expect(startup).not.toHaveProperty("creemApiKey");

    const angels = [];
    for (const name of ["Angel A", "Angel B", "Angel C"]) {
      angels.push((await call("POST", "/api/investors", { name, thesis: { sectors: ["digital health"], minMrr: 1500 } })).json);
    }

    // First sale: below every investor's bar.
    const apiKey = store.getStartup(startup.id)!.creemApiKey;
    creem.sell(apiKey, 900);
    creem.queued.set(apiKey, [{ id: "evt_1", body: paidEvent("evt_1", "tran_1", 900) }]);
    await api.watcher.pollOnce();
    expect((await call("GET", `/api/investors/${angels[0].id}/feed`)).json).toEqual([]);

    // Second sale crosses €15 MRR; the same transaction delivered twice counts once.
    creem.sell(apiKey, 900);
    creem.queued.set(apiKey, [
      { id: "evt_2", body: paidEvent("evt_2", "tran_2", 900) },
      { id: "evt_3", body: paidEvent("evt_3", "tran_2", 900) },
    ]);
    await api.watcher.pollOnce();
    const sales = store.listEvents().filter((e) => e.type === "sale");
    expect(sales).toHaveLength(2);
    expect(store.listEvents().filter((e) => e.type === "threshold_crossed")).toHaveLength(3);

    // The investor sees an anonymous profile until the founder accepts.
    const [card] = (await call("GET", `/api/investors/${angels[0].id}/feed`)).json;
    expect(card.status).toBe("alerted");
    expect(card.profile.name).toBeUndefined();
    expect(card.profile.traction.mrr).toBe(1800);

    // Each intro issues the investor's ticket to this train; the founder stamps it and the investor boards.
    for (const a of angels) {
      expect((await call("POST", `/api/investors/${a.id}/intro`, { startupId: startup.id })).json.ticket.status).toBe("requested");
      expect((await call("POST", `/api/startups/${startup.id}/intro/respond`, { investorId: a.id, accept: true })).json.ticket.status).toBe("boarded");
    }
    const [revealed] = (await call("GET", `/api/investors/${angels[0].id}/feed`)).json;
    expect(revealed.profile.name).toBe("Seizury Diary");

    // Three angels fund together through one split.
    const offer = (await call("POST", `/api/startups/${startup.id}/offer`, {})).json;
    expect(offer.risk).toBe("high"); // no Why-now research yet: unknown risk is priced as high (B04)
    const terms = { amount: 1000, sharePct: 8, capMultiple: 1.2 };
    const deal = await call("POST", `/api/startups/${startup.id}/deals`, {
      terms,
      participants: [
        { investorId: angels[0].id, weight: 0.5 },
        { investorId: angels[1].id, weight: 0.25 },
        { investorId: angels[2].id, weight: 0.25 },
      ],
    });
    expect(deal.status).toBe(201);
    const split = creem.splits.get(deal.json.splitId)!;
    expect(split.storeId).toBe(store.getStartup(startup.id)!.creemStoreId);
    expect(split.recipients.map((r) => r.amount)).toEqual([4, 2, 2]);

    // The money put in is stamped on each investor's ticket.
    const [ticket] = (await call("GET", `/api/investors/${angels[0].id}/tickets`)).json;
    expect(ticket.stamps.map((s: { action: string }) => s.action)).toEqual(["intro", "accept", "invest"]);
    expect(ticket.stamps.map((s: { by: string }) => s.by)).toEqual(["investor", "startup", "investor"]);
    expect(ticket.value).toEqual({ credits: 0, invested: 500 });

    // Big sales repay the €12 cap; the split is then removed from CREEM.
    creem.queued.set(apiKey, [
      { id: "evt_4", body: paidEvent("evt_4", "tran_4", 10000) },
      { id: "evt_5", body: paidEvent("evt_5", "tran_5", 10000) },
    ]);
    await api.watcher.pollOnce();
    const detail = (await call("GET", `/api/startups/${startup.id}`)).json;
    expect(detail.deals[0].status).toBe("repaid");
    expect(detail.deals[0].repayment.capReached).toBe(true);
    expect(creem.deletedSplits).toEqual([deal.json.splitId]);
    expect(store.listEvents().map((e) => e.type)).toContain("deal_repaid");
    expect(detail.deals[0].recipients.map((r: { cap: number }) => r.cap)).toEqual([600, 300, 300]);

    // Rehearsal reset: deals gone, matches back to "alerted", ready to run the demo again.
    await call("POST", `/api/startups/${startup.id}/reset-deals`);
    const after = (await call("GET", `/api/startups/${startup.id}`)).json;
    expect(after.deals).toEqual([]);
    expect(after.matches.every((m: { status: string }) => m.status === "alerted")).toBe(true);
    expect(after.tickets).toEqual([]);
  });

  it("refuses a deal before the founder accepted the intro", async () => {
    const startup = (await call("POST", "/api/startups", { name: "X", oneLiner: "x", sector: "SaaS", country: "FI" })).json;
    const investor = (await call("POST", "/api/investors", { name: "A", thesis: {} })).json;
    const res = await call("POST", `/api/startups/${startup.id}/deals`, { terms: { amount: 100, sharePct: 5, capMultiple: 1.2 }, participants: [{ investorId: investor.id, weight: 1 }] });
    expect(res.status).toBe(409);
  });

  it("answers 503 for research when Claude isn't configured", async () => {
    const startup = (await call("POST", "/api/startups", { name: "X", oneLiner: "x", sector: "SaaS", country: "FI" })).json;
    expect((await call("POST", `/api/startups/${startup.id}/research/twins`)).status).toBe(503);
  });
});
