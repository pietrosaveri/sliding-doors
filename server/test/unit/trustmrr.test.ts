import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCurves, compareWithTwins } from "../../src/agents/curves.js";
import { ResearchPipeline } from "../../src/agents/research.js";
import type { Twin } from "../../src/agents/scout.js";
import { KeenableClient } from "../../src/clients/keenable.js";
import { dollarsToCents, parseProfile, sameCompany, slugify, slugsIn, TrustMrrClient } from "../../src/clients/trustmrr.js";
import { openDb } from "../../src/db.js";
import { Store } from "../../src/store.js";
import { ScriptedLlm } from "./fakes.js";

/** Real public TrustMRR pages, saved on 3 Dec 2026. */
const page = (slug: string) => readFileSync(new URL(`../fixtures/trustmrr/${slug}.md`, import.meta.url), "utf8");

/** TrustMRR serving the saved pages; anything else is a 404. */
const trustmrr = (pages: Record<string, string>) => {
  const asked: string[] = [];
  const impl = (async (url: string | URL | Request) => {
    const slug = /\/startup\/([^/]+)\.md$/.exec(String(url))?.[1] ?? "";
    asked.push(slug);
    return pages[slug] ? new Response(pages[slug], { status: 200 }) : new Response("Not found", { status: 404 });
  }) as typeof fetch;
  return { client: new TrustMrrClient(impl), asked };
};

const suitup: Twin = { name: "AI SuitUp", url: "https://www.aisuitup.com", status: "alive", startYear: 2023, endYear: null, similarity: "x", evidence: [] };

describe("a TrustMRR profile", () => {
  it("reads verified revenue, the monthly timeline and the provider from the public page", () => {
    const p = parseProfile("ai-suitup", page("ai-suitup"), "https://trustmrr.com/startup/ai-suitup");
    expect(p).toMatchObject({
      name: "AI SuitUp",
      website: "https://www.aisuitup.com/",
      country: "US",
      foundedDate: "2023-02-16",
      provider: "Stripe",
      currency: "USD",
      revenue: { last30Days: 71_200, last12Months: 2_901_800, allTime: 64_945_500 },
      mrr: 0,
      activeSubscriptions: 0,
    });
    expect(p.months).toHaveLength(12);
    expect(p.months[0]).toEqual({ month: "2026-01", revenue: 542_700 });
    expect(p.months.at(-1)).toEqual({ month: "2026-12", revenue: 7_400 });
  });

  it("names CREEM when CREEM verified the revenue", () => {
    expect(parseProfile("gptimage", page("gptimage"), "u").provider).toBe("Creem");
  });

  it("turns dollar amounts into cents", () => {
    expect([dollarsToCents("$1,234"), dollarsToCents(" $74.00 "), dollarsToCents("$0.5"), dollarsToCents("n/a")]).toEqual([123_400, 7_400, 50, null]);
  });

  it("is null for a slug TrustMRR doesn't have", async () => {
    expect(await trustmrr({}).client.profile("nobody")).toBeNull();
  });
});

describe("matching a twin to its TrustMRR page", () => {
  it("guesses slugs, reads them from links, and accepts the same website or name only", () => {
    expect(slugify("AI SuitUp")).toBe("ai-suitup");
    expect(slugify("GPTImage.ai")).toBe("gptimage-ai");
    expect(slugsIn(["https://trustmrr.com/startup/ai-suitup", "https://trustmrr.com/startup/gptimage.md", "https://x.com/startup/no"])).toEqual(["ai-suitup", "gptimage"]);
    expect(sameCompany({ name: "AI SuitUp", website: "https://www.aisuitup.com/" }, { name: "Suit Up", url: "aisuitup.com" })).toBe(true);
    expect(sameCompany({ name: "Headshot Pro", website: null }, { name: "HeadshotPro", url: null })).toBe(true);
    expect(sameCompany({ name: "AI Headshot Generator", website: "https://other.app" }, { name: "AI SuitUp", url: "https://aisuitup.com" })).toBe(false);
  });
});

describe("the verified revenue step", () => {
  it("finds the twins listed on TrustMRR and marks the others null", async () => {
    const store = new Store(openDb(":memory:"));
    const startup = store.addStartup({ name: "Studiolo", oneLiner: "AI team photos", sector: "AI", country: "IT", creemStoreId: "sto", creemApiKey: "key" });
    const gone: Twin = { ...suitup, name: "GenPic", url: "https://genpic.com", status: "dead" };
    store.saveResearch(startup.id, "twins", [suitup, gone]);
    // Keenable finds the AI SuitUp page; GenPic isn't on TrustMRR.
    const search = (async (_url: string | URL | Request, init?: RequestInit) => {
      const q = JSON.parse(String(init?.body)).query as string;
      const results = q === "AI SuitUp" ? [{ title: "AI SuitUp", url: "https://trustmrr.com/startup/ai-suitup" }] : [];
      return new Response(JSON.stringify({ results }), { status: 200 });
    }) as typeof fetch;
    const t = trustmrr({ "ai-suitup": page("ai-suitup") });
    const p = new ResearchPipeline({ store, keenable: new KeenableClient("key", search), llm: new ScriptedLlm([]), trustmrr: t.client });

    const found = await p.verifiedRevenue(startup);
    expect(found["AI SuitUp"]?.provider).toBe("Stripe");
    expect(found.GenPic).toBeNull();
    expect(store.getResearch(startup.id, "verified_revenue")).toEqual(found);
    expect(store.listEvents().some((e) => e.type === "verified_revenue_found")).toBe(true);
  });
});

describe("curves with verified revenue", () => {
  const profile = parseProfile("ai-suitup", page("ai-suitup"), "https://trustmrr.com/startup/ai-suitup");
  const curves = buildCurves([suitup], {}, { "AI SuitUp": profile });

  it("adds one verified point a month, counted from the founding month", () => {
    const c = curves.twins[0]!;
    expect(c.month0).toBe("2023-02-01");
    expect(c.verifiedRevenue).toMatchObject({ source: "TrustMRR", provider: "Stripe", allTime: 64_945_500 });
    expect(c.points).toHaveLength(12);
    expect(c.points[0]).toMatchObject({ month: 35, revenue: 542_700, revenueCurrency: "USD", trust: "verified", source: "https://trustmrr.com/startup/ai-suitup" });
  });

  it("puts their revenue next to ours at the same age", () => {
    // Our first sale in Feb 2026: on 3 Dec 2027 our last completed month is month 21 (Nov 2027).
    const ours = (month: number) => ({ timestamp: Date.UTC(2026, 1 + month, 1), grossRevenue: 100_000, netRevenue: 100_000 });
    const traction = { currency: "EUR", mrr: 0, activeSubscriptions: 0, customers: 0, totalRevenue: 0, growthPct: null, churnPct: null, series: Array.from({ length: 23 }, (_, i) => ours(i)) };
    const young = buildCurves([{ ...suitup, name: "Young" }], {}, { Young: { ...profile, foundedDate: "2025-02-01", months: [{ month: "2026-10", revenue: 50_000 }, { month: "2026-11", revenue: 60_000 }] } });
    const cmp = compareWithTwins(traction, young, [], new Date(Date.UTC(2027, 11, 3)))!;
    expect(cmp.ourMonth).toBe(22);
    expect(cmp.ourRevenue).toEqual({ month: 21, revenue: 100_000, currency: "EUR" });
    expect(cmp.rows[0]!.theirRevenueAtSameMonth).toEqual({ month: 21, revenue: 60_000, currency: "USD", source: "https://trustmrr.com/startup/ai-suitup", trust: "verified" });
    expect(cmp.rows[0]!.theirsAtSameMonth).toBeNull();
  });
});
