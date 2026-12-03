import { describe, expect, it } from "vitest";
import { Conductor, type ConductorEvent } from "../../src/agents/conductor.js";
import type { Twin, TwinSnapshot, WhyNowVerdict } from "../../src/agents/scout.js";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { claudeConductorFromEnv } from "../../src/http/routes/voice.js";
import { Store } from "../../src/store.js";

/**
 * The Conductor against real Claude (and Keenable realtime search for one turn).
 * The board is made-up test data about a fictional startup: it checks the API
 * accepts our request and measures how long a spoken turn takes, not research quality.
 * About 5 model calls.
 */
const hasClaude = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

const quote = { url: "https://example.com/postmortem", quote: "TestTwin shut down in 2022 after insurers refused to pay" };
const twin: Twin = { name: "TestTwin", url: "https://testtwin.example", status: "dead", startYear: 2017, endYear: 2022, similarity: "Same diary app idea (test data)", evidence: [quote] };
const verdict: WhyNowVerdict = {
  twin: "TestTwin",
  category: "nobody_pays",
  indicator: "insurers paying for health apps",
  then: { asOf: "2022-01-01", evidence: [{ url: "https://example.com/then", quote: "insurers refused to pay for health apps" }] },
  now: { evidence: [{ url: "https://example.com/now", quote: "health apps are now reimbursed in Germany" }] },
  verdict: "gone",
  explanation: "Germany now reimburses health apps (test data).",
  insufficientEvidence: false,
};
const snap = (asOf: string, price: string): TwinSnapshot => ({ url: "https://testtwin.example", asOf, tagline: "Track every seizure", priceTiers: [{ name: "Pro", price }], teamSize: 9, openJobs: 2, sources: [], evidence: [{ url: "https://testtwin.example/pricing", quote: `Pro ${price} per month` }] });

describe.runIf(hasClaude)("Conductor live", () => {
  it("answers spoken questions with segments, scene moves and grounded sources", async () => {
    const store = new Store(openDb(":memory:"));
    const startup = store.addStartup({ name: "Test Diary (test data)", oneLiner: "Seizure diary app", sector: "Digital health", country: "IT", creemStoreId: "sto_test", creemApiKey: "key_test" });
    store.saveResearch(startup.id, "twins", [twin]);
    store.saveResearch(startup.id, "why_now", [verdict]);
    store.saveResearch(startup.id, "history", { TestTwin: [snap("2018-05-01T00:00:00Z", "$4"), snap("2021-05-01T00:00:00Z", "$12")] });

    const conductor = new Conductor(store, new KeenableClient(process.env.KEENABLE_API_KEY), claudeConductorFromEnv());
    let conversationId: string | undefined;
    const ask = async (text: string) => {
      const events: (ConductorEvent & { ms: number })[] = [];
      const start = Date.now();
      await conductor.turn(startup, { text, conversationId }, (e) => void events.push({ ...e, ms: Date.now() - start }));
      conversationId = (events.at(-1) as { conversationId?: string }).conversationId;
      console.log(`\nQ: ${text}\n${events.map((e) => `  +${e.ms}ms ${JSON.stringify({ ...e, ms: undefined })}`).join("\n")}`);
      return events;
    };

    const first = await ask("What killed TestTwin, and is that still a problem?");
    expect(first.some((e) => e.type === "segment")).toBe(true);
    expect(first.flatMap((e) => (e.type === "segment" ? e.scene : [])).length).toBeGreaterThan(0);

    const second = await ask("What were they charging in 2021?");
    expect(second.some((e) => e.type === "segment" && /12|twelve/i.test(e.say))).toBe(true);

    const third = await ask("Anything in the news this week about health app reimbursement in Germany?");
    expect(third.some((e) => e.type === "segment")).toBe(true);
  }, 180_000);
});
