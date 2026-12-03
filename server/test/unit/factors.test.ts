import { describe, expect, it } from "vitest";
import { FactorScout, isMarketFavor, type Favor } from "../../src/agents/factors.js";
import { ResearchPipeline } from "../../src/agents/research.js";
import { addMonths } from "../../src/agents/revenue-history.js";
import type { Twin } from "../../src/agents/scout.js";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { computeTraction } from "../../src/domain/traction.js";
import { createApp } from "../../src/http/app.js";
import { Store } from "../../src/store.js";
import { FakeCreem, ScriptedLlm } from "./fakes.js";

const brief = { name: "Studiolo", oneLiner: "AI photo studio for companies", sector: "AI", country: "IT" };
const photoAi: Twin = { name: "Photo AI", url: "https://photoai.com", status: "alive", startYear: 2023, endYear: null, similarity: "AI photos of yourself", evidence: [] };
const result = { title: "How Photo AI grew", url: "https://example.com/photoai", description: "Photo AI grew by building in public on X. Customers paid $29 a month for AI photos." };
const keenable = (results: unknown[] = [result]) => new KeenableClient(undefined, (async () => new Response(JSON.stringify({ results }), { status: 200 })) as typeof fetch);

describe("favors", () => {
  it("keeps favors with a quote from the results and drops invented ones", async () => {
    const llm = new ScriptedLlm([
      {
        favors: [
          { category: "distribution_channel", explanation: "Built in public on X.", helpedAround: "2023-03-01", evidence: [{ url: result.url, quote: "Photo AI grew by building in public on X" }] },
          { category: "funding", explanation: "Raised a big round.", helpedAround: null, evidence: [{ url: result.url, quote: "Photo AI raised $20M from top VCs" }] },
        ],
      },
    ]);
    const favors = await new FactorScout(keenable(), llm).findFavors(photoAi, brief);
    expect(favors.map((f) => f.category)).toEqual(["distribution_channel"]);
    expect(favors[0]!.twin).toBe("Photo AI");
  });

  it("separates market favors from the twin's own", () => {
    expect(isMarketFavor("distribution_channel")).toBe(true);
    expect(isMarketFavor("funding")).toBe(false);
    expect(isMarketFavor("team")).toBe(false);
  });
});

describe("favor now", () => {
  const favor: Favor = { twin: "Photo AI", category: "distribution_channel", explanation: "Built in public on X.", helpedAround: "2023-03-01", evidence: [] };

  it("keeps a supported verdict with quotes on both sides", async () => {
    const llm = new ScriptedLlm([
      { indicator: "building in public on X customers" },
      { verdict: "weaker", explanation: "Then it worked. Now reach is lower.", thenEvidence: [{ url: result.url, quote: "Photo AI grew by building in public on X" }], nowEvidence: [{ url: result.url, quote: "Customers paid $29 a month for AI photos" }] },
    ]);
    const v = await new FactorScout(keenable(), llm).favorNow(favor, brief, "2023-06-01");
    expect(v).toMatchObject({ verdict: "weaker", insufficientEvidence: false, indicator: "building in public on X customers" });
    expect(v.then.asOf).toBe("2023-03-01");
  });

  it("turns a verdict without quotes on both sides into 'unclear'", async () => {
    const llm = new ScriptedLlm([{ indicator: "q" }, { verdict: "still_available", explanation: "Works great.", thenEvidence: [], nowEvidence: [] }]);
    const v = await new FactorScout(keenable([]), llm).favorNow(favor, brief, "2023-06-01");
    expect(v).toMatchObject({ verdict: "unclear", insufficientEvidence: true });
    expect(v.explanation).not.toContain("Works great");
  });
});

describe("new factors", () => {
  it("keeps sourced new killers and favors", async () => {
    const recent = { title: "EU AI Act labels", url: "https://example.com/ai-act", description: "From 2026 AI-generated images must be labelled under the EU AI Act." };
    const llm = new ScriptedLlm([
      { queries: ["AI headshots 2026", "EU AI Act image labelling", "AI photo app prices 2026"] },
      {
        factors: [
          { kind: "killer", category: "regulation", explanation: "Images must be labelled.", evidence: [{ url: recent.url, quote: "AI-generated images must be labelled under the EU AI Act" }] },
          { kind: "favor", category: "technology", explanation: "Models are cheaper.", evidence: [{ url: recent.url, quote: "Image models cost 90% less than in 2023" }] },
        ],
      },
    ]);
    const found = await new FactorScout(keenable([recent]), llm).newFactors(brief, { killers: [], favors: [] });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: "killer", category: "regulation" });
  });
});

describe("pipeline and forecast endpoint", () => {
  it("stores favors, verdicts and new factors, then serves a forecast to the founder only", async () => {
    const store = new Store(openDb(":memory:"));
    const { app } = createApp({
      store,
      creem: new FakeCreem(),
      keenable: keenable(),
      llm: null,
      creemMode: "test",
      newSandbox: async () => ({ apiKey: "key_1", storeId: "sto_1", claimToken: "", claimUrl: "", expiresAt: "" }),
    });
    const post = async (path: string, body: unknown) => (await app.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<{ id: string }>;
    const s = store.getStartup((await post("/api/startups", { ...brief })).id)!;
    const investor = await post("/api/investors", { name: "Angel", thesis: {} });
    store.saveResearch(s.id, "twins", [photoAi]);

    const llm = new ScriptedLlm([
      { favors: [{ category: "distribution_channel", explanation: "Built in public.", helpedAround: "2023-03-01", evidence: [{ url: result.url, quote: "Photo AI grew by building in public on X" }] }] },
      { indicator: "building in public" },
      { verdict: "still_available", explanation: "Still works.", thenEvidence: [{ url: result.url, quote: "Photo AI grew by building in public on X" }], nowEvidence: [{ url: result.url, quote: "Customers paid $29 a month for AI photos" }] },
      { queries: ["a", "b", "c"] },
      { factors: [] },
    ]);
    const pipeline = new ResearchPipeline({ store, keenable: keenable(), llm });
    await pipeline.favors(s);
    await pipeline.favorsNow(s);
    await pipeline.newFactors(s);
    expect(store.getResearch<unknown[]>(s.id, "favors")).toHaveLength(1);
    expect(store.getResearch<{ verdict: string }[]>(s.id, "favors_now")![0]!.verdict).toBe("still_available");
    expect(store.getResearch(s.id, "new_factors")).toEqual([]);

    const get = (actor?: string) => app.request(`/api/startups/${s.id}/forecast`, { headers: actor ? { "X-Actor": actor } : {} });
    expect((await get(`founder:${s.id}`)).status).toBe(409); // no revenue history yet

    // Photo AI: two years doubling yearly from €1,000 a month; we sell €1,000 a month.
    const months = Array.from({ length: 30 }, (_, i) => ({ month: addMonths("2023-01", i), revenue: Math.round(100000 * 2 ** (i / 12)), trust: "reported" as const, basis: "reported_figure" as const, source: null }));
    store.saveResearch(s.id, "revenue_history", { "Photo AI": { twin: "Photo AI", status: "alive", currency: "EUR", start: "2023-01", end: months.at(-1)!.month, months, checkpoints: [], figures: [], coverage: { verified: 0, reported: 30, estimated: 0 }, notes: [] } });
    const lastMonth = new Date();
    lastMonth.setUTCDate(1);
    lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1);
    store.saveTraction(s.id, computeTraction({ currency: "EUR", monthlyRecurringRevenue: 100000, netMonthlyRecurringRevenue: 100000, activeSubscriptions: 1, totalCustomers: 1, totalRevenue: 100000, periods: [{ timestamp: lastMonth.getTime(), grossRevenue: 100000, netRevenue: 100000 }] }));

    const res = await get(`founder:${s.id}`);
    expect(res.status).toBe(200);
    const f = (await res.json()) as { ourLevel: number; analogs: { twin: string; reasons: string[] }[]; bands: unknown[] };
    expect(f.ourLevel).toBe(100000);
    expect(f.analogs[0]!.reasons.join(" ")).toMatch(/Distribution channel, which helped it, is still available/);
    expect(f.bands).toHaveLength(12);
    expect((await get(`investor:${investor.id}`)).status).toBe(403);
  });
});
