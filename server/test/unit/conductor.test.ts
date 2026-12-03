import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { Conductor, snapshotNear, type ConductorEvent, type ConductorModel, type ConductorRequest } from "../../src/agents/conductor.js";
import { narrate, spokenMoney } from "../../src/agents/narration.js";
import type { Twin, TwinSnapshot, WhyNowVerdict } from "../../src/agents/scout.js";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { HttpError } from "../../src/http/helpers.js";
import { registerVoiceRoutes } from "../../src/http/routes/voice.js";
import { Store, type Startup } from "../../src/store.js";
import { keenableFetch } from "./fakes.js";

const pearQuote = { url: "https://news.example/pear", quote: "Pear Therapeutics filed for bankruptcy in April 2023" };
const pear: Twin = { name: "Pear Therapeutics", url: "https://pear.example", status: "dead", startYear: 2013, endYear: 2023, similarity: "Prescription app", evidence: [pearQuote] };
const verdict: WhyNowVerdict = {
  twin: "Pear Therapeutics",
  category: "nobody_pays",
  indicator: "reimbursement for digital therapeutics in Germany",
  then: { asOf: "2023-04-01", evidence: [{ url: "https://then.example", quote: "insurers refused to pay for prescription apps" }] },
  now: { evidence: [{ url: "https://now.example", quote: "DiGA apps are now reimbursed by statutory insurers" }] },
  verdict: "gone",
  explanation: "Germany now pays.",
  insufficientEvidence: false,
};
const snapshot = (asOf: string, price: string): TwinSnapshot => ({
  url: "https://pear.example",
  asOf,
  tagline: "Prescription digital therapeutics",
  priceTiers: [{ name: "Patient", price }],
  teamSize: 40,
  openJobs: 12,
  sources: [],
  evidence: [{ url: `https://pear.example/pricing?${asOf}`, quote: `Patient plan ${price} per month` }],
});

let n = 0;
const toolUse = (name: string, input: unknown) => ({ type: "tool_use", id: `toolu_${++n}`, name, input });
const speak = (input: unknown) => ({ content: [toolUse("speak", input)], stop_reason: "tool_use" });

/** Answers each request with the next scripted reply and records what it was sent. */
class ScriptedModel implements ConductorModel {
  requests: ConductorRequest[] = [];
  constructor(readonly replies: unknown[]) {}
  async send(request: ConductorRequest) {
    // Copy: the conversation keeps growing after the call.
    this.requests.push({ ...request, messages: structuredClone(request.messages) });
    const reply = this.replies.shift();
    if (!reply) throw new Error("No scripted reply left");
    return reply as Awaited<ReturnType<ConductorModel["send"]>>;
  }
}

describe("Conductor", () => {
  let store: Store;
  let startup: Startup;
  let investorId: string;

  beforeEach(() => {
    store = new Store(openDb(":memory:"));
    startup = store.addStartup({ name: "Seizury Diary", oneLiner: "Seizure diary", sector: "Digital health", country: "IT", creemStoreId: "sto_1", creemApiKey: "key_1" });
    store.saveResearch(startup.id, "twins", [pear]);
    store.saveResearch(startup.id, "why_now", [verdict]);
    store.saveResearch(startup.id, "history", { [pear.name]: [snapshot("2019-03-01T00:00:00Z", "$0"), snapshot("2021-06-01T00:00:00Z", "$29")] });
    const investor = store.addInvestor({ name: "Aurora Angels", creemStoreId: "sto_2", thesis: {} });
    investorId = investor.id;
    store.saveMatch({ investorId, startupId: startup.id, matches: true, check: { matches: true, reasons: [] }, status: "alerted" });
  });

  async function ask(conductor: Conductor, text: string, conversationId?: string) {
    const events: ConductorEvent[] = [];
    await conductor.turn(startup, { text, conversationId }, (e) => void events.push(e));
    return events;
  }

  it("speaks segments, keeps only scene moves that exist and sources that are grounded", async () => {
    const model = new ScriptedModel([
      speak({
        segments: [
          { say: "Pear died in 2023.", scene: [{ action: "focus_twin", twin: "pear therapeutics" }, { action: "focus_twin", twin: "Nobody Inc" }] },
          { say: "Its killer is gone.", scene: [{ action: "highlight_signal", index: 0 }, { action: "highlight_signal", index: 7 }, { action: "set_year", year: 1800 }] },
        ],
        sources: [pearQuote, { url: "https://now.example", quote: "an invented quote that appears nowhere" }],
      }),
    ]);
    const events = await ask(new Conductor(store, new KeenableClient(), model), "What killed Pear?");

    expect(events.filter((e) => e.type === "segment")).toEqual([
      { type: "segment", say: "Pear died in 2023.", scene: [{ type: "focus_twin", twin: "Pear Therapeutics" }] },
      { type: "segment", say: "Its killer is gone.", scene: [{ type: "highlight_signal", index: 0 }] },
    ]);
    expect(events.filter((e) => e.type === "source")).toEqual([{ type: "source", url: pearQuote.url, quote: pearQuote.quote, capturedAt: null }]);
    expect(events.at(-1)).toMatchObject({ type: "done" });

    // The board reached Claude, with the question wrapped as the founder's words.
    const first = model.requests[0]!.messages[0]!.content as { type: string; text?: string }[];
    expect(first.some((b) => b.text?.includes("<board>") && b.text.includes("Pear Therapeutics"))).toBe(true);
    expect(first.at(-1)!.text).toContain("<question>What killed Pear?</question>");
  });

  it("searches the live web in realtime mode and can cite what it found", async () => {
    const keenable = keenableFetch([{ title: "DiGA news", url: "https://news.example/diga", snippet: "Germany added 12 new DiGA apps this month." }]);
    const model = new ScriptedModel([
      { content: [toolUse("search_web_now", { query: "DiGA news" })], stop_reason: "tool_use" },
      speak({ segments: [{ say: "Twelve new apps this month.", scene: [] }], sources: [{ url: "https://news.example/diga", quote: "Germany added 12 new DiGA apps" }] }),
    ]);
    const events = await ask(new Conductor(store, new KeenableClient("keen_test", keenable.impl), model), "Anything new on reimbursement?");

    expect(keenable.requests[0]!.body).toMatchObject({ query: "DiGA news", mode: "realtime", max_results: 5 });
    expect(events[0]).toEqual({ type: "status", text: "Checking the web…" });
    expect(events.filter((e) => e.type === "source")).toHaveLength(1);
    const toolResult = (model.requests[1]!.messages.at(-1)!.content as { type: string; content: string }[])[0]!;
    expect(toolResult.type).toBe("tool_result");
    expect(toolResult.content).toContain("https://news.example/diga");
  });

  it("refuses a third web search in the same turn", async () => {
    const keenable = keenableFetch([]);
    const model = new ScriptedModel([
      { content: [toolUse("search_web_now", { query: "a" + 1 }), toolUse("search_web_now", { query: "a" + 2 }), toolUse("search_web_now", { query: "a" + 3 })], stop_reason: "tool_use" },
      speak({ segments: [{ say: "Nothing new.", scene: [] }], sources: [] }),
    ]);
    await ask(new Conductor(store, new KeenableClient("keen_test", keenable.impl), model), "Search a lot");

    expect(keenable.requests).toHaveLength(2);
    const results = model.requests[1]!.messages.at(-1)!.content as { is_error?: boolean; content: string }[];
    expect(results[2]).toMatchObject({ is_error: true });
    expect(results[2]!.content).toContain("Search limit");
  });

  it("reads a twin's captured pages for a year, and their quotes can be cited", async () => {
    const model = new ScriptedModel([
      { content: [toolUse("get_twin_at", { twin: "Pear Therapeutics", year: 2021 })], stop_reason: "tool_use" },
      speak({ segments: [{ say: "In 2021 they charged twenty-nine dollars.", scene: [{ action: "set_year", year: 2021 }] }], sources: [{ url: "https://pear.example/pricing?2021-06-01T00:00:00Z", quote: "Patient plan $29 per month" }] }),
    ]);
    const events = await ask(new Conductor(store, new KeenableClient(), model), "What did Pear charge in 2021?");

    const result = (model.requests[1]!.messages.at(-1)!.content as { content: string }[])[0]!.content;
    expect(JSON.parse(result)).toMatchObject({ twin: "Pear Therapeutics", priceTiers: [{ price: "$29" }] });
    expect(events).toContainEqual({ type: "segment", say: "In 2021 they charged twenty-nine dollars.", scene: [{ type: "set_year", year: 2021 }] });
    expect(events.filter((e) => e.type === "source")).toHaveLength(1);
  });

  it("continues a conversation: answers the last speak call first and doesn't resend an unchanged board", async () => {
    const model = new ScriptedModel([speak({ segments: [{ say: "Hello.", scene: [] }], sources: [] }), speak({ segments: [{ say: "Again.", scene: [] }], sources: [] })]);
    const conductor = new Conductor(store, new KeenableClient(), model);
    const first = await ask(conductor, "Hi");
    const conversationId = (first.at(-1) as { conversationId: string }).conversationId;
    const second = await ask(conductor, "And?", conversationId);

    expect(second.at(-1)).toEqual({ type: "done", conversationId });
    const messages = model.requests[1]!.messages;
    expect(messages).toHaveLength(3); // user, assistant (speak), user
    const content = messages[2]!.content as { type: string; tool_use_id?: string; text?: string }[];
    expect(content[0]).toMatchObject({ type: "tool_result", tool_use_id: (messages[1]!.content as { id: string }[])[0]!.id });
    expect(content.some((b) => b.text?.includes("<board>"))).toBe(false);
  });

  it("forbids tools on the last step, so a turn always ends with an answer", async () => {
    const lookup = () => ({ content: [toolUse("compare_with_twins", {})], stop_reason: "tool_use" });
    const model = new ScriptedModel([lookup(), lookup(), lookup(), { content: [{ type: "text", text: "We're ahead of Pear." }], stop_reason: "end_turn" }]);
    const events = await ask(new Conductor(store, new KeenableClient(), model), "How are we doing?");

    expect(model.requests.map((r) => r.toolChoice)).toEqual(["auto", "auto", "auto", "none"]);
    expect(events).toContainEqual({ type: "segment", say: "We're ahead of Pear.", scene: [] });
  });

  it("drops a conversation whose turn failed, so the next turn starts clean", async () => {
    const model = new ScriptedModel([speak({ segments: [{ say: "Hello.", scene: [] }], sources: [] })]);
    const conductor = new Conductor(store, new KeenableClient(), model);
    const first = await ask(conductor, "Hi");
    const conversationId = (first.at(-1) as { conversationId: string }).conversationId;
    await expect(ask(conductor, "And?", conversationId)).rejects.toThrow("No scripted reply left");

    model.replies.push(speak({ segments: [{ say: "Fresh start.", scene: [] }], sources: [] }));
    const third = await ask(conductor, "Hello again", conversationId);
    expect((third.at(-1) as { conversationId: string }).conversationId).not.toBe(conversationId);
    expect(model.requests.at(-1)!.messages).toHaveLength(1);
  });

  it("picks the capture at or before a year", () => {
    const snaps = [snapshot("2019-03-01T00:00:00Z", "$0"), snapshot("2021-06-01T00:00:00Z", "$29")];
    expect(snapshotNear(snaps, 2020)!.asOf).toBe("2019-03-01T00:00:00Z");
    expect(snapshotNear(snaps, 2025)!.asOf).toBe("2021-06-01T00:00:00Z");
    expect(snapshotNear(snaps, 2010)!.asOf).toBe("2019-03-01T00:00:00Z");
  });

  it("narrates live events with fixed lines", () => {
    const sale = store.emit("sale", { amount: 1900, currency: "EUR", eventType: "checkout.completed" }, { startupId: startup.id });
    expect(narrate(sale, store)).toEqual({ say: "Sale. 19 euros.", scene: [{ type: "follow_train", seconds: 3 }] });

    const crossed = store.emit("threshold_crossed", { codename: "x", sector: "y", mrr: 3700, reasons: [] }, { startupId: startup.id, investorId });
    expect(narrate(crossed, store)).toEqual({ say: "You just crossed Aurora Angels' line. They'll see you, anonymously.", scene: [{ type: "ring_station", investorId }] });

    expect(narrate(store.emit("churn", {}, { startupId: startup.id }), store)).toBeNull();
    expect(spokenMoney(950)).toBe("9.50 euros");
  });

  describe("routes", () => {
    function app(model: ConductorModel | null) {
      const hono = new Hono();
      hono.onError((err, c) => (err instanceof HttpError ? c.json({ error: err.message }, err.status) : c.json({ error: err.message }, 500)));
      registerVoiceRoutes(hono, { store, keenable: new KeenableClient(), model: () => model });
      return hono;
    }
    const post = (hono: Hono, path: string, body: unknown, headers: Record<string, string> = {}) =>
      hono.request(path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...headers } });

    it("streams a turn as Server-Sent Events", async () => {
      const res = await post(app(new ScriptedModel([speak({ segments: [{ say: "Hello.", scene: [] }], sources: [] })])), "/api/voice/turn", { startupId: startup.id, text: "Hi" });
      expect(res.headers.get("content-type")).toContain("text/event-stream");
      const body = await res.text();
      expect(body).toContain("event: segment");
      expect(body).toContain('"say":"Hello."');
      expect(body).toContain("event: done");
    });

    it("refuses investors and other founders, and answers 503 without Claude", async () => {
      const model = new ScriptedModel([]);
      expect((await post(app(model), "/api/voice/turn", { startupId: startup.id, text: "Hi" }, { "X-Actor": `investor:${investorId}` })).status).toBe(403);
      expect((await post(app(model), "/api/voice/turn", { startupId: startup.id, text: "Hi" }, { "X-Actor": "founder:someone-else" })).status).toBe(403);
      expect((await post(app(null), "/api/voice/turn", { startupId: startup.id, text: "Hi" })).status).toBe(503);
    });

    it("narrates an event by id, or 204 when there's nothing to say", async () => {
      const hono = app(null);
      const sale = store.emit("sale", { amount: 900, currency: "EUR" }, { startupId: startup.id });
      const churn = store.emit("churn", {}, { startupId: startup.id });
      expect(await (await post(hono, "/api/voice/narrate", { eventId: sale.id })).json()).toMatchObject({ say: "Sale. 9 euros." });
      expect((await post(hono, "/api/voice/narrate", { eventId: churn.id })).status).toBe(204);
      expect((await post(hono, "/api/voice/narrate", { eventId: 9999 })).status).toBe(404);
    });
  });
});
