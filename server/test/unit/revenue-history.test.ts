import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ResearchPipeline } from "../../src/agents/research.js";
import { addMeasuredVariability, addMonths, amountsIn, elapsedShare, fillFromReferenceClass, measureVariability, monthlyLevel, monthRange, parseArchivedPage, reconstruct, RevenueHistorian, throughMonth, type RevenueMonth, type TwinRevenueHistory } from "../../src/agents/revenue-history.js";
import type { Twin } from "../../src/agents/scout.js";
import { KeenableClient } from "../../src/clients/keenable.js";
import { parseProfile } from "../../src/clients/trustmrr.js";
import { openDb } from "../../src/db.js";
import { Store } from "../../src/store.js";
import { ScriptedLlm } from "./fakes.js";

/** Real pages: AI SuitUp on TrustMRR (live, 3 Dec 2026) and an archived copy of 22 May 2026 (Keenable Time Machine). */
const fixture = (name: string) => readFileSync(new URL(`../fixtures/trustmrr/${name}`, import.meta.url), "utf8");
const live = parseProfile("ai-suitup", fixture("ai-suitup.md"), "https://trustmrr.com/startup/ai-suitup");
const archivedHtml = fixture("ai-suitup-archived-2026-05-22.txt");
const aiSuitUp: Twin = { name: "AI SuitUp", url: "https://www.aisuitup.com/", status: "alive", startYear: 2023, endYear: null, similarity: "AI headshots from selfies", evidence: [] };

const sum = (months: RevenueMonth[]) => months.reduce((s, m) => s + m.revenue, 0);
const verifiedMap = (months: { month: string; revenue: number }[]) => new Map(months.map((m) => [m.month, { revenue: m.revenue, source: "https://trustmrr.com/startup/ai-suitup" }]));

describe("reading figures", () => {
  it("finds money amounts in a quote, with k / M suffixes and thousands separators", () => {
    expect(amountsIn("We just crossed $12k MRR")).toContain(12000);
    expect(amountsIn("ARR is now €1.2M")).toContain(1200000);
    expect(amountsIn("made $5,000 last month")).toContain(5000);
    expect(amountsIn("1.200 euro al mese")).toContain(1200);
  });

  it("turns a figure into a monthly revenue level", () => {
    const f = { period: "2024-03", amount: 1200000, currency: "USD", url: "u", quote: "q", used: false };
    expect(monthlyLevel({ ...f, kind: "arr" }, "USD")).toEqual({ month: "2024-03", revenue: 100000 });
    expect(monthlyLevel({ ...f, kind: "mrr" }, "USD")).toEqual({ month: "2024-03", revenue: 1200000 });
    expect(monthlyLevel({ ...f, kind: "annual_revenue", period: "2023" }, "USD")).toEqual({ month: "2023-06", revenue: 100000 });
    expect(monthlyLevel({ ...f, kind: "total_to_date" }, "USD")).toBeNull();
    expect(monthlyLevel({ ...f, kind: "mrr", currency: "EUR" }, "USD")).toBeNull();
  });
});

describe("archived TrustMRR pages", () => {
  it("reads the headline numbers from an archived HTML page", () => {
    expect(parseArchivedPage(archivedHtml, "2026-05-22T08:39:20Z", "https://trustmrr.com/startup/ai-suitup")).toMatchObject({
      allTime: 64001100,
      last30Days: 318200,
      through: "2026-05",
      months: [],
    });
  });

  it("reads the monthly table from an archived Markdown page", () => {
    const page = parseArchivedPage(fixture("ai-suitup.md"), "2026-12-03T08:36:06Z", "https://trustmrr.com/startup/ai-suitup.md");
    expect(page?.months).toHaveLength(12);
    expect(page?.allTime).toBe(64945500);
  });

  it("counts a total seen early in a month only up to the month before", () => {
    expect(throughMonth("2026-05-22T08:39:20Z")).toBe("2026-05");
    expect(throughMonth("2026-12-03T08:36:06Z")).toBe("2026-11");
  });
});

describe("reconstructing a twin's months", () => {
  const checkpoint = { through: "2026-12", cumulative: live.revenue.allTime!, observedAt: live.syncedAt, source: live.url };

  it("keeps the verified months, and spreads only the verified total over the months before them", () => {
    const notes: string[] = [];
    const months = reconstruct({ start: "2023-02", end: "2026-12", verified: verifiedMap(live.months), reported: new Map(), checkpoints: [checkpoint], declineToZero: false, notes });
    expect(months[0]!.month).toBe("2023-02");
    expect(months.filter((m) => m.trust === "verified").map((m) => m.revenue)).toEqual(live.months.map((m) => m.revenue));
    // All months add up to the all-time revenue TrustMRR shows (to the cent per month of rounding).
    expect(Math.abs(sum(months) - live.revenue.allTime!)).toBeLessThanOrEqual(months.length);
    // Before the public window only the total is known: a flat average, labelled as such.
    const before = months.filter((m) => m.month < "2026-01");
    expect(new Set(before.map((m) => m.revenue)).size).toBe(1);
    expect(before.every((m) => m.trust === "estimated" && m.basis === "average_of_total")).toBe(true);
    expect(notes.join(" ")).toMatch(/only the total is known/);
  });

  it("follows reported figures where there are some, and still adds up to the verified total", () => {
    const reported = new Map([["2023-09", { revenue: 4000000, source: "https://example.com/aisuitup-40k-mrr" }]]);
    const months = reconstruct({ start: "2023-02", end: "2026-12", verified: verifiedMap(live.months), reported, checkpoints: [checkpoint], declineToZero: false, notes: [] });
    expect(months.find((m) => m.month === "2023-09")).toMatchObject({ revenue: 4000000, trust: "reported" });
    // Between the figure and the first verified month the line runs down from $40k towards $5.4k.
    const between = months.filter((m) => m.month > "2023-09" && m.month < "2026-01").map((m) => m.revenue);
    expect(between[0]!).toBeGreaterThan(between.at(-1)!);
    expect(Math.abs(sum(months) - live.revenue.allTime!)).toBeLessThanOrEqual(months.length);
  });

  it("runs a dead twin's revenue down to zero by its end, between figures from the web", () => {
    const reported = new Map([
      ["2020-06", { revenue: 1000000, source: "a" }],
      ["2021-06", { revenue: 3000000, source: "b" }],
    ]);
    const months = reconstruct({ start: "2019-06", end: "2022-03", verified: new Map(), reported, checkpoints: [], declineToZero: true, notes: [] });
    const at = (m: string) => months.find((x) => x.month === m)!.revenue;
    expect(at("2019-12")).toBeLessThan(at("2020-06"));
    expect(at("2020-12")).toBe(2000000);
    expect(at("2021-12")).toBeLessThan(at("2021-06"));
    expect(at("2022-03")).toBe(0);
    expect(months.filter((m) => m.trust === "reported")).toHaveLength(2);
  });

  it("says so when two sources put the same month far apart", async () => {
    const twin: Twin = { name: "HeadshotPro", url: null, status: "alive", startYear: 2023, endYear: null, similarity: "AI headshots", evidence: [] };
    const page = { title: "HeadshotPro", url: "https://example.com/headshotpro", description: "HeadshotPro passed $100,000 MRR in June 2023. HeadshotPro's 2023 revenue was $96,000." };
    const k = new KeenableClient(undefined, (async () => new Response(JSON.stringify({ results: [page] }), { status: 200 })) as typeof fetch);
    const llm = new ScriptedLlm([
      {
        figures: [
          { period: "2023-06", kind: "mrr", amount: 100000, currency: "USD", url: page.url, quote: "HeadshotPro passed $100,000 MRR in June 2023" },
          { period: "2023", kind: "annual_revenue", amount: 96000, currency: "USD", url: page.url, quote: "HeadshotPro's 2023 revenue was $96,000" },
        ],
      },
    ]);
    const history = await new RevenueHistorian(k, llm).forTwin(twin, null);
    expect(history.notes.join(" ")).toMatch(/2023-06: sources disagree \(100,000 vs 8,000 USD a month\)/);
  });

  it("says so when reported figures don't fit the verified total", () => {
    const notes: string[] = [];
    const reported = new Map([["2024-01", { revenue: 90000000, source: "x" }]]);
    reconstruct({ start: "2023-02", end: "2026-12", verified: verifiedMap(live.months), reported, checkpoints: [checkpoint], declineToZero: false, notes });
    expect(notes.join(" ")).toMatch(/more than the verified total/);
  });
});

describe("RevenueHistorian", () => {
  const result = { title: "How AI SuitUp hit $40k MRR", url: "https://indiehackers.example/aisuitup", description: "Building in public", snippet: "In September 2023 AI SuitUp hit $40k MRR from selfie headshots. In February 2026 AI SuitUp made $3,363." };
  const namesake = { title: "AI Suite Revenue 2025: $440K ARR", url: "https://getlatka.example/ai-suite", description: "In 2025, AI Suite's revenue reached $440K" };
  const keenable = () => {
    const routes: Record<string, (b: Record<string, unknown>) => unknown> = {
      "/v1/search": () => ({ results: [result, namesake] }),
      "/v1/time-machine/versions": (b) => ({ versions: String(b.url).endsWith(".md") ? [] : [{ acquired_at: "2026-05-22T08:39:20Z" }] }),
      "/v1/time-machine/fetch": (b) => ({ results: (b.urls as string[]).map((url) => ({ url, status: "ok", acquired_at: "2026-05-22T08:39:20Z", content: archivedHtml })) }),
    };
    return new KeenableClient("keen_test", (async (url: string | URL | Request, init?: RequestInit) => {
      const route = routes[new URL(String(url)).pathname];
      return new Response(JSON.stringify(route ? route(init?.body ? JSON.parse(String(init.body)) : {}) : {}), { status: route ? 200 : 404 });
    }) as typeof fetch);
  };
  const figures = {
    figures: [
      { period: "2023-09", kind: "mrr", amount: 40000, currency: "USD", url: result.url, quote: "In September 2023 AI SuitUp hit $40k MRR" },
      // The number isn't in its own quote: dropped.
      { period: "2023-10", kind: "mrr", amount: 90000, currency: "USD", url: result.url, quote: "AI SuitUp hit $40k MRR" },
      // The quote isn't on any retrieved page: dropped.
      { period: "2024-01", kind: "mrr", amount: 60000, currency: "USD", url: result.url, quote: "AI SuitUp made $60k MRR in January" },
      // A namesake's figure (the page is about "AI Suite"): dropped.
      { period: "2025-06", kind: "arr", amount: 440000, currency: "USD", url: namesake.url, quote: "AI Suite's revenue reached $440K" },
      // A month the payment provider already gives: kept, but not used.
      { period: "2026-02", kind: "monthly_revenue", amount: 3363, currency: "USD", url: result.url, quote: "In February 2026 AI SuitUp made $3,363" },
    ],
  };

  it("joins the live page, an archived copy and a checked web figure into one labelled series", async () => {
    const history = await new RevenueHistorian(keenable(), new ScriptedLlm([figures]), () => new Date("2026-12-03T12:00:00Z")).forTwin(aiSuitUp, live);
    expect(history.currency).toBe("USD");
    expect(history.start).toBe("2023-02");
    expect(history.end).toBe("2026-12");
    expect(history.figures.map((f) => [f.period, f.used])).toEqual([
      ["2023-09", true],
      ["2026-02", false],
    ]);
    expect(history.figures[0]).toMatchObject({ amount: 4000000 });
    // The archived total of 22 May (verified $640,011) is pinned to the end of April by taking out
    // the 69% of May that had passed (of May's verified $3,312).
    expect(history.checkpoints.map((c) => [c.through, c.cumulative])).toEqual([
      ["2026-04", 64001100 - Math.round(331200 * elapsedShare("2026-05-22T08:39:20Z"))],
      ["2026-12", 64945500],
    ]);
    expect(history.coverage).toMatchObject({ verified: 12, reported: 1 });
    // Adds up to TrustMRR's all-time revenue within 0.1% (partial days on the archived page).
    expect(Math.abs(sum(history.months) - live.revenue.allTime!)).toBeLessThanOrEqual(live.revenue.allTime! * 0.001);
    expect(history.notes.join(" ")).toMatch(/3 figures dropped/);
  });

  it("is saved by the research pipeline as research.revenueHistory", async () => {
    const store = new Store(openDb(":memory:"));
    const startup = store.addStartup({ name: "Studiolo", oneLiner: "AI photo studio", sector: "AI", country: "IT", creemStoreId: "sto", creemApiKey: "key" });
    store.saveResearch(startup.id, "twins", [aiSuitUp]);
    store.saveResearch(startup.id, "verified_revenue", { "AI SuitUp": live });
    const pipeline = new ResearchPipeline({ store, keenable: keenable(), llm: new ScriptedLlm([figures]) });
    const { histories, failed } = await pipeline.revenueHistory(startup);
    expect(failed).toEqual([]);
    expect(store.getResearch<Record<string, unknown>>(startup.id, "revenue_history")).toEqual(histories);
    expect(histories["AI SuitUp"]!.coverage.verified).toBe(12);
    expect(store.listEvents().at(-1)).toMatchObject({ type: "revenue_history_ready", payload: { count: 1, names: ["AI SuitUp"] } });
  });
});

describe("twins with no revenue figure", () => {
  const month = (m: string, revenue: number): RevenueMonth => ({ month: m, revenue, trust: "reported", basis: "reported_figure", source: "x" });
  const known = (name: string, start: string, values: number[]): TwinRevenueHistory => ({
    twin: name, status: "alive", currency: "USD", start, end: addMonths(start, values.length - 1),
    months: values.map((v, i) => month(addMonths(start, i), v)), checkpoints: [], figures: [], coverage: { verified: 0, reported: values.length, estimated: 0 }, notes: [],
  });
  const a = known("A", "2023-01", [100, 200, 300, 400, 500, 600]);
  const b = known("B", "2024-01", [300, 400, 500, 600, 700, 800, 900, 1000]);
  const dead: Twin = { name: "Gone", url: null, status: "dead", startYear: 2024, endYear: 2024, similarity: "x", evidence: [] };
  const alive: Twin = { name: "Quiet", url: null, status: "alive", startYear: 2026, endYear: null, similarity: "x", evidence: [] };
  const twins = [{ ...dead, name: "A", status: "alive" as const }, { ...dead, name: "B", status: "alive" as const }, dead, alive];
  const now = new Date("2026-04-10T00:00:00Z");

  it("gives a closed twin the typical curve at half level, fading to zero by its closure", () => {
    const filled = fillFromReferenceClass(twins, { A: a, B: b }, [{ twin: "Gone", category: "competition", explanation: "x", diedAround: "2024-10-15", evidence: [] }], now);
    const g = filled["Gone"]!;
    expect(g.start).toBe("2024-01");
    expect(g.end).toBe("2024-10");
    expect(g.months.every((m) => m.trust === "estimated" && m.basis === "reference_class" && m.source === null)).toBe(true);
    // Age 0: median of A (100) and B (300) = 200, at half level.
    expect(g.months[0]!.revenue).toBe(100);
    expect(g.months.at(-1)!.revenue).toBe(0);
    expect(g.months[8]!.revenue).toBeLessThan(g.months[5]!.revenue);
    expect(g.notes.join(" ")).toMatch(/estimated from the typical curve of the 2 twins with data/);
  });

  it("gives a twin still operating the typical curve up to today, and leaves twins with data alone", () => {
    const filled = fillFromReferenceClass(twins, { A: a, B: b }, [], now);
    expect(filled["Quiet"]!.end).toBe("2026-04");
    expect(filled["Quiet"]!.months.map((m) => m.revenue)).toEqual([200, 300, 400, 500]);
    expect(filled["A"]).toBe(a);
  });

  it("recomputes its estimates instead of building on them", () => {
    const once = fillFromReferenceClass(twins, { A: a, B: b }, [], now);
    const twice = fillFromReferenceClass(twins, once, [], now);
    expect(twice["Quiet"]!.months).toEqual(once["Quiet"]!.months);
    expect(twice["Quiet"]!.notes).toHaveLength(1);
  });
});

describe("variability of estimated months", () => {
  const now = new Date("2026-12-03T00:00:00Z");
  const real = (m: string, revenue: number): RevenueMonth => ({ month: m, revenue, trust: "verified", basis: "payment_provider", source: "x" });
  const est = (m: string, revenue: number): RevenueMonth => ({ month: m, revenue, trust: "estimated", basis: "average_of_total", source: null });
  const h = (months: RevenueMonth[], checkpoints: TwinRevenueHistory["checkpoints"] = []): TwinRevenueHistory => ({
    twin: "T", status: "alive", currency: "USD", start: months[0]!.month, end: months.at(-1)!.month, months, checkpoints, figures: [], coverage: { verified: 0, reported: 0, estimated: 0 }, notes: [],
  });

  it("measures sigma on real consecutive months (AI SuitUp's verified months), leaving out the partial current month", () => {
    const v = measureVariability({ "AI SuitUp": h(live.months.map((m) => real(m.month, m.revenue))) }, now);
    // January to November (December is partial): 11 consecutive months, 9 runs of three.
    expect(v.samples).toBe(9);
    // AI SuitUp's months swing more than estimates may: measured high, capped at 30% for estimates.
    expect(v.measuredSigma!).toBeGreaterThan(0.3);
    expect(v).toMatchObject({ sigma: 0.3, basis: "capped" });
  });

  it("falls back to the default with too few real months, and says so", () => {
    expect(measureVariability({ T: h([real("2026-01", 100), real("2026-02", 120), real("2026-03", 110)]) }, now)).toEqual({ sigma: 0.2, measuredSigma: null, samples: 0, basis: "default" });
  });

  it("keeps a calm market's measured spread as it is", () => {
    const calm = monthRange("2025-01", "2025-12").map((m, i) => real(m, 100000 + (i % 2 ? 8000 : -8000)));
    const v = measureVariability({ T: h(calm) }, now);
    expect(v.basis).toBe("measured");
    expect(v.sigma).toBe(v.measuredSigma);
    expect(v.sigma).toBeLessThan(0.3);
  });

  it("varies only estimated months, keeps zeros, keeps each verified stretch's total, and gives the same result twice", () => {
    const months = [...monthRange("2024-01", "2025-12").map((m) => est(m, 100000)), real("2026-01", 50000), est("2026-02", 0)];
    const total = 24 * 100000 + 50000;
    const before = { T: h(months, [{ through: "2026-01", cumulative: total, observedAt: null, source: "x" }]) };
    const once = addMeasuredVariability(before, { sigma: 0.25, measuredSigma: 0.25, samples: 30, basis: "measured" });
    const t = once["T"]!;
    expect(t.months.find((m) => m.month === "2026-01")).toEqual(real("2026-01", 50000));
    expect(t.months.at(-1)!.revenue).toBe(0);
    expect(Math.abs(t.months.filter((m) => m.month <= "2026-01").reduce((s, m) => s + m.revenue, 0) - total)).toBeLessThanOrEqual(24);
    const varied = t.months.filter((m) => m.month < "2026-01").map((m) => m.revenue);
    expect(new Set(varied).size).toBeGreaterThan(20);
    // The spread is about sigma (log scale), not wild.
    const logs = varied.map(Math.log);
    const mean = logs.reduce((a, b) => a + b, 0) / logs.length;
    const sd = Math.sqrt(logs.reduce((a, b) => a + (b - mean) ** 2, 0) / (logs.length - 1));
    expect(sd).toBeGreaterThan(0.12);
    expect(sd).toBeLessThan(0.4);
    expect(t.months[0]!.smooth).toBe(100000);
    expect(t.variability).toEqual({ sigma: 0.25, measuredSigma: 0.25, samples: 30, basis: "measured" });
    expect(addMeasuredVariability(once, { sigma: 0.25, measuredSigma: 0.25, samples: 30, basis: "measured" })).toEqual(once);
  });
});
