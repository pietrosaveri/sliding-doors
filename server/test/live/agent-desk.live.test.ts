import { describe, expect, it } from "vitest";
import { AgentDesk, CREDITS_PER_PACK } from "../../src/agents/agent-desk.js";
import { FARES } from "../../src/domain/ticket.js";
import { creemClient } from "../../src/clients/creem.js";
import { SdkCreemGateway } from "../../src/clients/creem-gateway.js";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { createApp } from "../../src/http/app.js";
import { ensurePlatformStore } from "../../src/platform.js";
import { Store } from "../../src/store.js";
import { testPurchase } from "../../scripts/test-purchase.js";

/** An investor buys a credit pack on the platform's CREEM store, pays the intro fare on their ticket to a startup's train, and their agent pays per query. */
describe("Agent desk live (CREEM test mode)", () => {
  it("credit pack → credits account → intro ticket (refunded on decline) → paid agent queries", async () => {
    const store = new Store(openDb(":memory:"));
    const creem = new SdkCreemGateway("test");
    const platform = await ensurePlatformStore(store, creem, { mode: "test" });
    const desk = new AgentDesk(store, creem, (key) => creemClient(key, "test"), platform);
    const { app } = createApp({ store, creem, keenable: new KeenableClient(), llm: null, creemMode: "test", agentDesk: desk });
    const call = async (method: string, path: string, body?: unknown, token?: string) => {
      const res = await app.request(path, {
        method,
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, json: (await res.json()) as any };
    };

    const investor = (await call("POST", "/api/investors", { name: "Agentic Fund", thesis: {} })).json;
    const startup = store.addStartup({ name: "Ticketed", oneLiner: "x", sector: "SaaS", country: "FI", creemStoreId: "sto_x", creemApiKey: "key_x" });
    store.saveMatch({ investorId: investor.id, startupId: startup.id, matches: true, check: { matches: true, reasons: [] }, status: "alerted" });
    const intro = () => call("POST", `/api/investors/${investor.id}/intro`, { startupId: startup.id });
    const respond = (accept: boolean) => call("POST", `/api/startups/${startup.id}/intro/respond`, { investorId: investor.id, accept });
    const credits = async () => (await call("GET", `/api/investors/${investor.id}/wallet`)).json.credits;
    const ticket = async () => (await call("GET", `/api/investors/${investor.id}/tickets`)).json[0];

    // No credits: no agent key, no intro, no ticket.
    expect((await call("POST", `/api/investors/${investor.id}/agent-key`)).status).toBe(402);
    expect((await intro()).status).toBe(402);
    expect(await credits()).toBeNull();
    expect(await ticket()).toBeUndefined();

    const { checkoutUrl } = (await call("POST", `/api/investors/${investor.id}/credits/checkout`)).json;
    await testPurchase(checkoutUrl, { email: "agent-owner@example.com", name: "Fund Ops" });
    for (let i = 0; i < 20 && !store.listEvents().some((e) => e.type === "credits_granted"); i++) {
      await desk.pollOnce();
      await new Promise((r) => setTimeout(r, 1500));
    }
    expect(store.listEvents().some((e) => e.type === "credits_granted")).toBe(true);

    expect(await credits()).toBe(CREDITS_PER_PACK);

    // The intro issues one ticket and charges its fare once; a decline refunds it.
    expect((await intro()).json.ticket.status).toBe("requested");
    expect((await intro()).status).toBe(200);
    expect(await credits()).toBe(CREDITS_PER_PACK - FARES.intro);
    expect((await ticket()).value.credits).toBe(FARES.intro);
    expect((await respond(false)).json.ticket.status).toBe("returned");
    expect(await credits()).toBe(CREDITS_PER_PACK);
    expect((await ticket()).value.credits).toBe(0);

    // Asked again and accepted: the startup stamps the same ticket, its fare stays paid.
    const again = (await intro()).json.ticket;
    const accepted = (await respond(true)).json;
    expect(accepted.match.status).toBe("matched");
    expect(accepted.ticket.id).toBe(again.id);
    expect(accepted.ticket.status).toBe("boarded");
    expect(accepted.ticket.stamps.map((s: { action: string }) => s.action)).toEqual(["intro", "return", "intro", "accept"]);
    let left = CREDITS_PER_PACK - FARES.intro;
    expect(await credits()).toBe(left);

    const { token } = (await call("POST", `/api/investors/${investor.id}/agent-key`)).json;
    expect((await call("GET", "/api/agent/balance", undefined, token)).json.credits).toBe(left);

    const query = await call("POST", "/api/agent/startups", { minMrr: 0 }, token);
    expect(query.status).toBe(200);
    expect(query.json.creditsUsed).toBe(1);
    left -= FARES.agentQuery;
    expect((await call("GET", "/api/agent/balance", undefined, token)).json.credits).toBe(left);
    expect((await call("POST", "/api/agent/startups", {}, "ax_wrong")).status).toBe(401);
  }, 180_000);
});
