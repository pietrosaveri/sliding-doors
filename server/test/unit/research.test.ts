import { beforeEach, describe, expect, it } from "vitest";
import { score } from "../../src/agents/backtest.js";
import { buildCurves, compareWithTwins, lowestPrice, monthsBetween, parsePrice } from "../../src/agents/curves.js";
import { twinPriceHistory } from "../../src/agents/launcher.js";
import { ResearchPipeline } from "../../src/agents/research.js";
import { Scout, siteMatchesName, type Twin, type TwinSnapshot } from "../../src/agents/scout.js";
import { KeenableClient } from "../../src/clients/keenable.js";
import { openDb } from "../../src/db.js";
import { createApp } from "../../src/http/app.js";
import { JobRunner, SkipStep } from "../../src/jobs.js";
import { Store } from "../../src/store.js";
import { FakeCreem, ScriptedLlm } from "./fakes.js";

const brief = { name: "Seizury Diary", oneLiner: "Seizure diary app", sector: "Digital health" };
const pear: Twin = { name: "Pear", url: "https://pear.example", status: "dead", startYear: 2013, endYear: 2023, similarity: "x", evidence: [] };
const akili: Twin = { name: "Akili", url: "https://akili.example", status: "pivoted", startYear: 2011, endYear: 2024, similarity: "x", evidence: [] };

type Route = (body: Record<string, unknown>) => unknown | Promise<unknown>;

/** A Keenable fetch stub that answers by endpoint path; a thrown error becomes an HTTP error. */
function keenableRoutes(routes: Record<string, Route>) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ path, body });
    const route = routes[path];
    if (!route) return new Response(JSON.stringify({ message: `no route ${path}` }), { status: 404 });
    try {
      return new Response(JSON.stringify(await route(body)), { status: 200 });
    } catch (err) {
      const status = (err as { status?: number }).status ?? 500;
      return new Response(JSON.stringify({ message: (err as Error).message }), { status });
    }
  }) as typeof fetch;
  return { impl, calls };
}

const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });

/** Time Machine: one capture a month for each page of a site, Jan–Jun 2021. */
function timeMachine(opts: { failAt?: string; notCaptured?: boolean; site?: string } = {}) {
  return {
    "/v1/time-machine/versions": (b: Record<string, unknown>) =>
      String(b.url).startsWith(opts.site ?? "") ? { versions: [1, 2, 3, 4, 5, 6].map((m) => ({ acquired_at: `2021-0${m}-15T00:00:00Z` })) } : { versions: [] },
    "/v1/time-machine/fetch": (b: Record<string, unknown>) => {
      if (opts.failAt && String(b.as_of).startsWith(opts.failAt)) throw httpError(500, "capture store timeout");
      return {
        results: (b.urls as string[]).map((url) =>
          opts.notCaptured
            ? { url, status: "not_captured" }
            : { url, status: "ok", acquired_at: b.as_of, content: `Track every seizure. Plans: Basic $9/month. We are a team of 12 people. (${url})` },
        ),
      };
    },
  };
}

const facts = (n = 12) => ({
  tagline: "Track every seizure.",
  priceTiers: [{ name: "Basic", price: "$9/month" }],
  teamSize: n,
  openJobs: null,
  evidence: [{ url: "https://pear.example", quote: "Track every seizure." }, { url: "https://pear.example/pricing", quote: "Basic $9/month" }],
});

describe("Why now needs evidence on both sides (B03)", () => {
  const killer = { twin: "Pear", category: "nobody_pays" as const, explanation: "Insurers didn't pay", diedAround: "2023-04-07", evidence: [] };
  const search = (results: unknown[]) => keenableRoutes({ "/v1/search/public": () => ({ results }) });
  const pearResult = { title: "Pear files for bankruptcy", url: "https://forbes.com/pear", description: "Pear blames shortfalls on insurers." };

  it("turns an unsupported verdict into 'unclear' when the results are empty", async () => {
    const llm = new ScriptedLlm([{ indicator: "q" }, { verdict: "gone", explanation: "All fixed now.", thenEvidence: [], nowEvidence: [] }]);
    const v = await new Scout(new KeenableClient(undefined, search([]).impl), llm).whyNow(killer, brief, "2023-01-01");
    expect(v).toMatchObject({ verdict: "unclear", insufficientEvidence: true });
    expect(v.explanation).not.toContain("All fixed");
  });

  it("drops invented quotes, then says 'unclear'", async () => {
    const llm = new ScriptedLlm([
      { indicator: "q" },
      { verdict: "gone", explanation: "x", thenEvidence: [{ url: "https://forbes.com/pear", quote: "insurers now pay for every app" }], nowEvidence: [{ url: "https://forbes.com/pear", quote: "shortfalls on insurers" }] },
    ]);
    const v = await new Scout(new KeenableClient(undefined, search([pearResult]).impl), llm).whyNow(killer, brief, "2023-01-01");
    expect(v.verdict).toBe("unclear");
    expect(v.then.evidence).toEqual([]);
    expect(v.now.evidence).toHaveLength(1);
  });

  it("keeps a verdict quoted on both sides", async () => {
    const llm = new ScriptedLlm([
      { indicator: "q" },
      { verdict: "still_alive", explanation: "Still no payer.", thenEvidence: [{ url: "https://forbes.com/pear", quote: "shortfalls on insurers" }], nowEvidence: [{ url: "https://forbes.com/pear", quote: "blames shortfalls" }] },
    ]);
    const v = await new Scout(new KeenableClient(undefined, search([pearResult]).impl), llm).whyNow(killer, brief, "2023-01-01");
    expect(v).toMatchObject({ verdict: "still_alive", insufficientEvidence: false, explanation: "Still no payer." });
  });

  it("pins NOW to a past date for backtests", async () => {
    const s = search([pearResult]);
    const llm = new ScriptedLlm([{ indicator: "q" }, { verdict: "unclear", explanation: "x", thenEvidence: [], nowEvidence: [] }]);
    const v = await new Scout(new KeenableClient(undefined, s.impl), llm).whyNow(killer, brief, "2023-01-01", { now: "2021-01-01" });
    // THEN can't be later than NOW.
    expect(v.then.asOf).toBe("2021-01-01");
    expect(v.now.asOf).toBe("2021-01-01");
    expect(s.calls.every((c) => c.body.published_after === undefined)).toBe(true);
    expect(s.calls.some((c) => c.body.published_before === "2021-01-01")).toBe(true);
  });
});

describe("Twin history (Time Machine)", () => {
  it("reads home, pricing, about, careers, jobs and team together: one model call per moment, with grounded facts", async () => {
    const k = keenableRoutes(timeMachine());
    const llm = new ScriptedLlm(Array.from({ length: 5 }, () => facts()));
    const history = await new Scout(new KeenableClient("key", k.impl), llm).twinHistory(pear);
    expect(history.snapshots).toHaveLength(5);
    expect(llm.calls).toHaveLength(5);
    const fetches = k.calls.filter((c) => c.path === "/v1/time-machine/fetch");
    expect(fetches[0]!.body.urls).toEqual(["", "/pricing", "/about", "/careers", "/jobs", "/team"].map((p) => `https://pear.example${p}`));
    expect(history.snapshots[0]).toMatchObject({ url: "https://pear.example", teamSize: 12, tagline: "Track every seizure." });
    expect(history.snapshots[0]!.evidence).toHaveLength(2);
    expect(history.snapshots[0]!.sources).toHaveLength(6);
  });

  it("records a failed moment and keeps the others", async () => {
    const k = keenableRoutes(timeMachine({ failAt: "2021-04" }));
    const llm = new ScriptedLlm(Array.from({ length: 4 }, () => facts()));
    const history = await new Scout(new KeenableClient("key", k.impl), llm).twinHistory(pear);
    expect(history.snapshots).toHaveLength(4);
    expect(history.skipped).toEqual([{ asOf: expect.stringMatching(/^2021-04/), reason: expect.stringContaining("capture store timeout") }]);
  });

  it("skips pages Time Machine never captured, without calling the model", async () => {
    const llm = new ScriptedLlm([]);
    const history = await new Scout(new KeenableClient("key", keenableRoutes(timeMachine({ notCaptured: true })).impl), llm).twinHistory(pear);
    expect(history.snapshots).toEqual([]);
    expect(history.skipped.every((s) => s.reason === "No page captured")).toBe(true);
  });

  it("ignores captures from after a dead twin closed: the domain belongs to someone else by then", async () => {
    const llm = new ScriptedLlm([]);
    const closed = { ...pear, endYear: 2020 }; // captures are all from 2021
    const history = await new Scout(new KeenableClient("key", keenableRoutes(timeMachine()).impl), llm).twinHistory(closed);
    expect(history.snapshots).toEqual([]);
    expect(llm.calls).toHaveLength(0);
    expect(history.skipped).toEqual([{ asOf: null, reason: expect.stringContaining("only after it closed in 2020") }]);
    // A pivoted twin's site is still its own.
    expect((await new Scout(new KeenableClient("key", keenableRoutes(timeMachine()).impl), new ScriptedLlm(Array.from({ length: 5 }, () => facts()))).twinHistory({ ...pear, status: "pivoted", endYear: 2020 })).snapshots).toHaveLength(5);
  });

  it("drops a snapshot whose facts have no quote on the page", async () => {
    const invented = { ...facts(), evidence: [{ url: "https://pear.example", quote: "Trusted by 5 million patients" }] };
    const llm = new ScriptedLlm(Array.from({ length: 5 }, () => invented));
    const history = await new Scout(new KeenableClient("key", keenableRoutes(timeMachine()).impl), llm).twinHistory(pear);
    expect(history.snapshots).toEqual([]);
    expect(history.skipped[0]!.reason).toBe("No facts stated with a quote");
  });

  it("stops at once when Time Machine isn't available", async () => {
    const k = keenableRoutes({ "/v1/time-machine/versions": () => Promise.reject(httpError(403, "time machine not enabled")) });
    await expect(new Scout(new KeenableClient("key", k.impl), new ScriptedLlm([])).twinHistory(pear)).rejects.toMatchObject({ status: 403 });
  });
});

describe("Research pipeline", () => {
  let store: Store;
  beforeEach(() => {
    store = new Store(openDb(":memory:"));
  });
  const addStartup = () => store.addStartup({ name: "Seizury Diary", oneLiner: "Seizure diary app", sector: "Digital health", country: "FI", creemStoreId: "sto", creemApiKey: "key" });

  it("saves history after each twin and resumes with only the missing ones", async () => {
    const startup = addStartup();
    store.saveResearch(startup.id, "twins", [pear, akili]);
    // Akili's site fails every moment: its history isn't stored, so the next run retries it.
    const flaky = keenableRoutes(timeMachine({ site: "https://pear" }));
    const first = new ResearchPipeline({ store, keenable: new KeenableClient("key", flaky.impl), llm: new ScriptedLlm(Array.from({ length: 5 }, () => facts())) });
    const r1 = await first.history(startup);
    expect(r1.read).toBe(2);
    expect(Object.keys(store.getResearch<Record<string, TwinSnapshot[]>>(startup.id, "history")!)).toEqual(["Pear", "Akili"]);

    // Remove Akili's (empty) entry as if it had failed, then run again: Pear is not read twice.
    store.saveResearch(startup.id, "history", { Pear: r1.history.Pear });
    const k2 = keenableRoutes(timeMachine());
    const second = new ResearchPipeline({ store, keenable: new KeenableClient("key", k2.impl), llm: new ScriptedLlm(Array.from({ length: 5 }, () => facts())) });
    const r2 = await second.history(startup);
    expect(r2).toMatchObject({ read: 1, cached: 1 });
    expect(k2.calls.every((c) => String(c.body.url ?? (c.body.urls as string[])[0]).startsWith("https://akili"))).toBe(true);
  });

  it("a failed model call loses one moment, not the twin or the run", async () => {
    const startup = addStartup();
    store.saveResearch(startup.id, "twins", [pear, akili]);
    // The model fails on Pear's first moment only; Akili is read.
    let calls = 0;
    const llm = { json: async () => (++calls === 1 ? Promise.reject(new Error("overloaded")) : facts()) } as unknown as ScriptedLlm;
    const r = await new ResearchPipeline({ store, keenable: new KeenableClient("key", keenableRoutes(timeMachine()).impl), llm }).history(startup);
    expect(r.read).toBe(2);
    expect(store.getResearch<Record<string, TwinSnapshot[]>>(startup.id, "history")!.Pear).toHaveLength(4);
  });

  it("finds the website of twins research left without one, before reading their history", async () => {
    const startup = addStartup();
    store.saveResearch(startup.id, "twins", [{ ...pear, name: "Vowel", url: null }, { ...akili, name: "Mem", url: null }]);
    const k = keenableRoutes({
      ...timeMachine(),
      "/v1/search": (b) => ({
        results:
          b.query === "Vowel official website"
            ? [{ title: "Vowel raises", url: "https://techcrunch.com/vowel" }, { title: "Vowel", url: "https://www.vowel.com/about" }]
            : [{ title: "Memrise", url: "https://www.memrise.com" }],
      }),
    });
    const llm = new ScriptedLlm(Array.from({ length: 5 }, () => ({ ...facts(), evidence: [{ url: "https://www.vowel.com", quote: "Track every seizure." }] })));
    const r = await new ResearchPipeline({ store, keenable: new KeenableClient("key", k.impl), llm }).history(startup);
    expect(r.read).toBe(1);
    const twins = store.getResearch<Twin[]>(startup.id, "twins")!;
    expect(twins.map((t) => t.url)).toEqual(["https://www.vowel.com", null]);
  });

  it("refuses to run a step before the one it needs", async () => {
    const startup = addStartup();
    const p = new ResearchPipeline({ store, keenable: new KeenableClient("key", keenableRoutes({}).impl), llm: new ScriptedLlm([]) });
    await expect(p.killers(startup)).rejects.toThrow("Run the twins step first");
  });
});

describe("Twins include startups verified on TrustMRR", () => {
  it("keeps up to three twins sourced from TrustMRR next to the fallen and the survivors, and searches TrustMRR with the short queries", async () => {
    const news = { title: "t", url: "https://news.example/a", snippet: "these companies tried it" };
    const listed = { title: "v", url: "https://trustmrr.com/startup/v1", snippet: "verified headshot startup" };
    const twin = (name: string, status: string, r = news) => ({ name, url: null, status, startYear: null, endYear: null, similarity: "x", evidence: [{ url: r.url, quote: r.snippet }] });
    const llm = new ScriptedLlm([
      { queries: ["a", "b", "c"], verifiedQueries: ["AI headshots for teams"] },
      {
        twins: [
          ...["D1", "D2", "D3", "D4"].map((n) => twin(n, "dead")),
          twin("A1", "alive"),
          ...["V1", "V2", "V3", "V4"].map((n) => twin(n, "alive", listed)),
        ],
      },
    ]);
    const routes = keenableRoutes({ "/v1/search": (b) => ({ results: b.site === "trustmrr.com" ? [listed] : [news] }) });
    const twins = await new Scout(new KeenableClient("key", routes.impl), llm).findTwins(brief, { maxTwins: 5 });
    expect(twins.map((t) => t.name)).toEqual(["D1", "D2", "D3", "A1", "V4", "V1", "V2", "V3"]);
    expect(routes.calls.filter((c) => c.body.site === "trustmrr.com").map((c) => c.body.query)).toEqual(["AI headshots for teams"]);
  });
});

describe("Twins include survivors", () => {
  it("keeps up to three operating twins even when the fallen fill the list", async () => {
    const result = { title: "t", url: "https://news.example/a", snippet: "these companies tried it" };
    const twin = (name: string, status: string) => ({ name, url: null, status, startYear: null, endYear: null, similarity: "x", evidence: [{ url: result.url, quote: "these companies tried it" }] });
    const llm = new ScriptedLlm([
      { queries: ["a", "b", "c"] },
      { twins: [...["D1", "D2", "D3", "D4", "D5", "D6"].map((n) => twin(n, "dead")), twin("A1", "alive"), twin("A2", "alive"), twin("A3", "alive"), twin("A4", "alive")] },
    ]);
    const twins = await new Scout(new KeenableClient("key", keenableRoutes({ "/v1/search": () => ({ results: [result] }) }).impl), llm).findTwins(brief, { maxTwins: 5 });
    expect(twins.map((t) => t.name)).toEqual(["D1", "D2", "A1", "A2", "A3"]);
  });
});

describe("A company's own site", () => {
  it("is a domain named after the company, not a namesake or a press page", () => {
    expect(siteMatchesName("https://www.vowel.com/pricing", "Vowel")).toBe(true);
    expect(siteMatchesName("https://get.mem.ai", "Mem")).toBe(true);
    expect(siteMatchesName("https://clarke.ai", "Clarke.ai")).toBe(true);
    expect(siteMatchesName("https://www.memrise.com", "Mem")).toBe(false);
    expect(siteMatchesName("https://techcrunch.com/vowel", "Vowel")).toBe(false);
    expect(siteMatchesName("https://ab.com", "AB")).toBe(false);
  });

  it("picks, among matching domains, the one Time Machine captured over the most months", async () => {
    const months = (n: number) => ({ versions: Array.from({ length: n }, (_, i) => ({ acquired_at: `2020-${String(i + 1).padStart(2, "0")}-01T00:00:00Z` })) });
    const k = keenableRoutes({
      "/v1/search": () => ({ results: [{ title: "a", url: "https://hasura.com/" }, { title: "b", url: "https://www.hasura.io/docs" }, { title: "c", url: "https://hasura.io/" }] }),
      "/v1/time-machine/versions": (b) => (String(b.url).includes("hasura.io") ? months(9) : months(2)),
    });
    expect(await new Scout(new KeenableClient("key", k.impl), new ScriptedLlm([])).findSite({ ...pear, name: "Hasura", url: null })).toBe("https://www.hasura.io");
    expect(k.calls.filter((c) => c.path === "/v1/time-machine/versions")).toHaveLength(2); // one per domain, www folded in
  });
});

describe("Job runner", () => {
  it("reports each step's status as events and in the job", async () => {
    const store = new Store(openDb(":memory:"));
    const jobs = new JobRunner(store);
    const job = jobs.start("research", "s1", ["a", "b", "c"], async (ctx) => {
      await ctx.step("a", async () => 3, (n) => `${n} things`);
      await ctx.step("b", async () => {
        throw new SkipStep("cached");
      });
      await ctx.step("c", async () => {
        throw new Error("boom");
      });
    });
    // Starting the same kind for the same startup while it runs returns the running job.
    expect(jobs.start("research", "s1", ["a"], async () => {}).id).toBe(job.id);
    const done = await jobs.wait(job.id);
    expect(done.status).toBe("failed");
    expect(done.error).toBe("boom");
    expect(done.steps.map((s) => [s.name, s.status, s.detail ?? s.error])).toEqual([
      ["a", "done", "3 things"],
      ["b", "skipped", "cached"],
      ["c", "failed", "boom"],
    ]);
    const types = store.listEvents().map((e) => e.type);
    expect(types.filter((t) => t === "research_step")).toHaveLength(6);
    expect(types.at(-1)).toBe("research_done");
  });
});

describe("Growth curves and us vs the twins", () => {
  it("reads prices as written on pages", () => {
    expect(parsePrice("$29/month")).toEqual({ amount: 2900, currency: "$" });
    expect(parsePrice("€9.99 per month")).toEqual({ amount: 999, currency: "€" });
    expect(parsePrice("1,299 USD/yr")).toEqual({ amount: 129900, currency: "USD" });
    expect(parsePrice("Free")).toEqual({ amount: 0, currency: null });
    expect(parsePrice("Contact sales")).toBeNull();
    expect(lowestPrice(["Free", "$29/mo", "$9/mo"])).toEqual({ amount: 900, currency: "$" });
    expect(lowestPrice(["Free"])).toEqual({ amount: 0, currency: null });
  });

  it("aligns each twin to the month of its first capture and estimates its end", () => {
    const snap = (asOf: string, teamSize: number, price: string): TwinSnapshot => ({
      url: "https://pear.example",
      asOf,
      tagline: null,
      priceTiers: [{ name: "Basic", price }],
      teamSize,
      openJobs: null,
      sources: [],
      evidence: [{ url: "https://pear.example/about", quote: "q" }],
    });
    const curves = buildCurves([pear, { ...akili, url: null }], { Pear: [snap("2022-01-20T00:00:00Z", 60, "$12/mo"), snap("2020-01-10T00:00:00Z", 20, "$9/mo")] });
    expect(curves.twins).toHaveLength(1);
    const [c] = curves.twins;
    expect(c).toMatchObject({ twin: "Pear", month0: "2020-01-01", endMonth: monthsBetween("2020-01-01", "2023-07-01"), endTrust: "estimated" });
    expect(c!.points.map((p) => [p.month, p.teamSize, p.minPrice, p.trust])).toEqual([
      [0, 20, 900, "reported"],
      [24, 60, 1200, "reported"],
    ]);

    // We had our first sale 3 months ago; Pear was at month 0 then, and lived 39 more months.
    const now = new Date("2026-12-03T00:00:00Z");
    const traction = { currency: "EUR", mrr: 0, activeSubscriptions: 0, customers: 0, totalRevenue: 0, growthPct: null, churnPct: null, series: [{ timestamp: Date.UTC(2026, 8, 1), grossRevenue: 900, netRevenue: 900 }] };
    const cmp = compareWithTwins(traction, curves, [0, 900, 1900], now)!;
    expect(cmp).toMatchObject({ ourMonth: 3, ourMinPrice: 900, closestTwin: "Pear" });
    expect(cmp.rows[0]).toMatchObject({ stillAliveAtOurAge: true, monthsLeftAtOurAge: 39, priceGapPct: 0 });
    expect(compareWithTwins({ ...traction, series: [] }, curves, [900], now)).toBeNull();
  });
});

describe("Launcher learns from the twins' past prices", () => {
  it("lists each twin's prices by month", () => {
    const s = { url: "u", asOf: "2021-03-15T00:00:00Z", tagline: null, teamSize: null, openJobs: null, sources: [], evidence: [] };
    expect(twinPriceHistory({ Pear: [{ ...s, priceTiers: [{ name: "Basic", price: "$9/mo" }, { name: "Pro", price: "$29/mo" }] }, { ...s, priceTiers: [] }] })).toBe(
      "- Pear (2021-03): Basic $9/mo; Pro $29/mo",
    );
  });
});

describe("Backtest scoring", () => {
  it("scores high risk against failure and low risk against survival", () => {
    expect(score("high", "dead")).toBe(true);
    expect(score("high", "alive")).toBe(false);
    expect(score("low", "acquired")).toBe(true);
    expect(score("low", "pivoted")).toBe(false);
    expect(score("medium", "dead")).toBeNull();
    expect(score("high", "unknown")).toBeNull();
  });

});

describe("Research API", () => {
  const setup = (llm: ScriptedLlm | null, keenable = new KeenableClient("key", keenableRoutes(timeMachine()).impl)) => {
    const store = new Store(openDb(":memory:"));
    const api = createApp({ store, creem: new FakeCreem(), keenable, llm, creemMode: "test", newSandbox: async () => ({ apiKey: "k", storeId: "s", claimToken: "", claimUrl: "", expiresAt: "" }) });
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await api.app.request(path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, json: (await res.json()) as any };
    };
    return { store, api, call };
  };

  it("runs the pipeline in the background, skipping cached steps, and serves curves", async () => {
    const { store, api, call } = setup(new ScriptedLlm(Array.from({ length: 5 }, () => facts())));
    const startup = (await call("POST", "/api/startups", { name: "Seizury Diary", oneLiner: "x", sector: "Digital health", country: "FI" })).json;
    store.saveResearch(startup.id, "twins", [pear]);

    const run = await call("POST", `/api/startups/${startup.id}/research/run`, { steps: ["twins", "history", "curves"] });
    expect(run.status).toBe(202);
    const job = await api.jobs.wait(run.json.jobId);
    expect(job.steps.map((s) => [s.name, s.status])).toEqual([
      ["twins", "skipped"],
      ["history", "done"],
      ["curves", "done"],
    ]);
    expect((await call("GET", `/api/jobs/${job.id}`)).json.status).toBe("done");

    const detail = (await call("GET", `/api/startups/${startup.id}`)).json;
    expect(detail.research.history.Pear).toHaveLength(5);
    expect(detail.research.curves.twins[0].twin).toBe("Pear");
    expect((await call("GET", `/api/startups/${startup.id}/curves`)).json.twins[0].points).toHaveLength(5);
    // No sales yet: nothing to align with.
    expect((await call("GET", `/api/startups/${startup.id}/compare`)).status).toBe(409);
    expect(store.listEvents().map((e) => e.type)).toContain("history_progress");
  });

  it("answers 409 for a step whose input is missing, 503 without Claude, 404 for an unknown job", async () => {
    const withLlm = setup(new ScriptedLlm([]));
    const s = (await withLlm.call("POST", "/api/startups", { name: "X", oneLiner: "x", sector: "SaaS", country: "FI" })).json;
    expect((await withLlm.call("POST", `/api/startups/${s.id}/research/killers`)).status).toBe(409);
    expect((await withLlm.call("GET", "/api/jobs/job_nope")).status).toBe(404);
    expect((await withLlm.call("GET", "/api/backtests")).json).toEqual([]);
    expect((await withLlm.call("POST", "/api/backtests", { name: "Teamflow", oneLiner: "x", sector: "SaaS", asOf: "2021" })).status).toBe(400);

    const noLlm = setup(null);
    const s2 = (await noLlm.call("POST", "/api/startups", { name: "X", oneLiner: "x", sector: "SaaS", country: "FI" })).json;
    expect((await noLlm.call("POST", `/api/startups/${s2.id}/research/run`)).status).toBe(503);
  });
});

describe("Keenable rate limit", () => {
  it("waits and retries a 429, and gives up after a few tries", async () => {
    let calls = 0;
    const flaky = (async () => {
      calls++;
      return calls < 3
        ? new Response(JSON.stringify({ message: "Too many requests" }), { status: 429, headers: { "Retry-After": "0.01" } })
        : new Response(JSON.stringify({ results: [{ title: "t", url: "https://a.example" }] }), { status: 200 });
    }) as typeof fetch;
    expect(await new KeenableClient("k", flaky).search({ query: "q" })).toHaveLength(1);
    expect(calls).toBe(3);

    let tries = 0;
    const always429 = (async () => (tries++, new Response("{}", { status: 429, headers: { "Retry-After": "0.01" } }))) as typeof fetch;
    await expect(new KeenableClient("k", always429).search({ query: "q" })).rejects.toMatchObject({ status: 429 });
    expect(tries).toBe(4);
  });
});
