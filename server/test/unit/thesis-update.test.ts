import { beforeEach, describe, expect, it } from "vitest";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { createApp } from "../../src/http/app.js";
import { Store } from "../../src/store.js";
import { FakeCreem, paidEvent } from "./fakes.js";

/** An investor changes their thesis: matches are checked again (and a live threshold can be re-armed for the demo). */
describe("PATCH /investors/:id/thesis", () => {
  let creem: FakeCreem;
  let store: Store;
  let api: ReturnType<typeof createApp>;
  let sandboxes = 0;

  const call = async (method: string, path: string, body?: unknown, actor?: string) => {
    const headers: Record<string, string> = { "Content-Type": "application/json", ...(actor ? { "X-Actor": actor } : {}) };
    const res = await api.app.request(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  const sell = async (startupId: string, tx: string, amount: number) => {
    const apiKey = store.getStartup(startupId)!.creemApiKey;
    creem.sell(apiKey, amount);
    creem.queued.set(apiKey, [{ id: `evt_${tx}`, body: paidEvent(`evt_${tx}`, tx, amount) }]);
    await api.watcher.pollOnce();
  };
  const crossings = (investorId: string) => store.listEvents().filter((e) => e.type === "threshold_crossed" && e.investorId === investorId).length;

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

  it("withdraws an untouched alert, then alerts again when a sale crosses the new threshold", async () => {
    const s = (await call("POST", "/api/startups", { name: "Seizury", oneLiner: "x", sector: "Digital health", country: "IT" })).json;
    const angel = (await call("POST", "/api/investors", { name: "Brera Seed", thesis: { minMrr: 500 } })).json;
    await sell(s.id, "tran_1", 900);
    const mrr = store.getTraction(s.id)!.mrr;
    expect(store.getMatch(angel.id, s.id)?.status).toBe("alerted");
    expect(crossings(angel.id)).toBe(1);

    const res = await call("PATCH", `/api/investors/${angel.id}/thesis`, { minMrr: mrr + 1 }, `investor:${angel.id}`);
    expect(res.status).toBe(200);
    expect(res.json.thesis).toEqual({ minMrr: mrr + 1 });
    expect(store.getMatch(angel.id, s.id)).toMatchObject({ status: "none", matches: false });

    await sell(s.id, "tran_2", 900);
    expect(store.getMatch(angel.id, s.id)).toMatchObject({ status: "alerted", matches: true });
    expect(crossings(angel.id)).toBe(2);
  });

  it("keeps intros already requested, and only the investor may change their thesis", async () => {
    const s = (await call("POST", "/api/startups", { name: "Seizury", oneLiner: "x", sector: "Digital health", country: "IT" })).json;
    const angel = (await call("POST", "/api/investors", { name: "Navigli", thesis: { minMrr: 500 } })).json;
    const other = (await call("POST", "/api/investors", { name: "Other", thesis: {} })).json;
    await sell(s.id, "tran_1", 900);
    store.saveMatch({ ...store.getMatch(angel.id, s.id)!, status: "intro_requested" });

    expect((await call("PATCH", `/api/investors/${angel.id}/thesis`, { minMrr: 1 }, `investor:${other.id}`)).status).toBe(403);
    expect((await call("PATCH", `/api/investors/${angel.id}/thesis`, { minMrr: 10_000_000 }, `investor:${angel.id}`)).status).toBe(200);
    expect(store.getMatch(angel.id, s.id)?.status).toBe("intro_requested");
    expect((await call("PATCH", "/api/investors/nobody/thesis", { minMrr: 1 })).status).toBe(404);
  });
});
