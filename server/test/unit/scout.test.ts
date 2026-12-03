import { describe, expect, it } from "vitest";
import { KeenableClient, rfc3339 } from "../../src/clients/keenable.js";
import { KillerWatch } from "../../src/agents/monitors.js";
import { pickEvenly, Scout, type WhyNowVerdict } from "../../src/agents/scout.js";
import { openDb } from "../../src/db.js";
import { Store } from "../../src/store.js";
import { parsePreview, parseRows, sqlString, twinInvestorsQuery } from "../../src/clients/keenable-select.js";
import { keenableFetch, ScriptedLlm } from "./fakes.js";

const results = [
  {
    title: "Pear Therapeutics files for bankruptcy",
    url: "https://forbes.com/pear",
    description: "Pear Therapeutics files for bankruptcy as CEO blames shortfalls on insurers.",
    acquired_at: "2023-04-08T00:00:00Z",
  },
];

const brief = { name: "Seizury Diary", oneLiner: "Seizure diary app", sector: "Digital health" };

describe("Scout", () => {
  it("keeps twins backed by a real quote and drops invented ones", async () => {
    const fetch = keenableFetch(results);
    const llm = new ScriptedLlm([
      { queries: ["digital therapeutics shut down", "epilepsy app startup", "prescription app bankruptcy"] },
      {
        twins: [
          { name: "Pear Therapeutics", url: null, status: "dead", startYear: 2013, endYear: 2023, similarity: "Prescription apps", evidence: [{ url: "https://forbes.com/pear", quote: "CEO blames shortfalls on insurers" }] },
          { name: "Made Up Health", url: null, status: "dead", startYear: 2019, endYear: 2021, similarity: "Invented", evidence: [{ url: "https://forbes.com/pear", quote: "Made Up Health raised $50M" }] },
        ],
      },
    ]);
    const twins = await new Scout(new KeenableClient(undefined, fetch.impl), llm).findTwins(brief);
    expect(twins.map((t) => t.name)).toEqual(["Pear Therapeutics"]);
    expect(twins[0]!.evidence[0]!.capturedAt).toBe("2023-04-08T00:00:00Z");
    // Keyless: the public endpoint, one search per planned query, plus one on TrustMRR (verified revenue).
    expect(fetch.requests.every((r) => r.url.endsWith("/v1/search/public"))).toBe(true);
    expect(fetch.requests).toHaveLength(4);
    expect(fetch.requests.filter((r) => (r.body as { site?: string }).site === "trustmrr.com")).toHaveLength(1);
  });

  it("searches the web as of the death date for Why now", async () => {
    const fetch = keenableFetch(results);
    const llm = new ScriptedLlm([
      { indicator: "reimbursement for prescription digital therapeutics" },
      {
        verdict: "weaker",
        explanation: "Then insurers didn't pay. Now some do.",
        thenEvidence: [{ url: "https://forbes.com/pear", quote: "shortfalls on insurers" }],
        nowEvidence: [{ url: "https://forbes.com/pear", quote: "CEO blames shortfalls" }],
      },
    ]);
    const killer = { twin: "Pear Therapeutics", category: "nobody_pays" as const, explanation: "Insurers didn't pay", diedAround: "2023-04-07", evidence: [] };
    const verdict = await new Scout(new KeenableClient(undefined, fetch.impl), llm).whyNow(killer, brief, "2023-01-01");
    expect(verdict.verdict).toBe("weaker");
    expect(verdict.insufficientEvidence).toBe(false);
    expect(verdict.then.evidence).toHaveLength(1);
    const bodies = fetch.requests.map((r) => r.body as Record<string, unknown>);
    expect(bodies.some((b) => b.query_time === "2023-04-07")).toBe(true);
    expect(bodies.some((b) => typeof b.published_after === "string")).toBe(true);
  });

  it("spreads Time Machine snapshots across the captured versions", () => {
    expect(pickEvenly([1, 2, 3, 4, 5, 6, 7, 8, 9], 3)).toEqual([1, 5, 9]);
    expect(pickEvenly([1, 2], 5)).toEqual([1, 2]);
  });
});

describe("Keenable SELECT helpers", () => {
  it("sends Time Machine dates as RFC 3339 timestamps", () => {
    expect(rfc3339("2021-06-01")).toBe("2021-06-01T00:00:00Z");
    expect(rfc3339("2023-04-08T10:00:00Z")).toBe("2023-04-08T10:00:00Z");
  });

  it("escapes SQL strings and builds one search pair per twin", () => {
    expect(sqlString("O'Brien")).toBe("'O''Brien'");
    const sql = twinInvestorsQuery([{ name: "Pear Therapeutics", about: "prescription apps" }, { name: "Akili" }]);
    expect(sql).toContain("Pear Therapeutics (prescription apps); Akili");
    expect(sql).toContain("'Pear Therapeutics funding round investors'");
    expect(sql.match(/funding round investors/g)).toHaveLength(2);
  });

  it("parses SELECT's row output", () => {
    const text = [
      "result_set_id: rb24",
      "total_rows: 2",
      "columns[3]: company,investor,source",
      "rows[2]{company,investor,source}:",
      '  Pear,"5AM Ventures, LLC",https://a.com/x',
      '  Akili,null,"https://b.com/say ""hi"""',
      "notes[1]{text}:",
      "  Merged 2 queries",
    ].join("\n");
    expect(parseRows(text)).toEqual([
      { company: "Pear", investor: "5AM Ventures, LLC", source: "https://a.com/x" },
      { company: "Akili", investor: "", source: 'https://b.com/say "hi"' },
    ]);
    expect(parseRows("error: nothing")).toEqual([]);
    expect(parsePreview(text)).toBeNull();
  });

  it("spots a preview that must be paged through its result set", () => {
    const text = "result_set_id: raf26\ntotal_rows: 1313\ncolumns[2]: a,b\npreview:\n  sample_rows[1]{a,b}:\n    x,y\nnotes[1]{text}:\n  too large";
    expect(parsePreview(text)).toEqual({ resultSetId: "raf26", totalRows: 1313 });
    expect(parseRows(text)).toEqual([]);
  });
});

describe("Killer watch (pull mode)", () => {
  it("turns new monitor results into alerts, once each", async () => {
    const store = new Store(openDb(":memory:"));
    const startup = store.addStartup({ name: "S", oneLiner: "x", sector: "Digital health", country: "FI", creemStoreId: "sto", creemApiKey: "key" });
    let results: { id: string; url: string; title: string }[] = [];
    const sdk = {
      monitors: {
        create: async () => ({ id: "mon_1", webhook: null }),
        results: async () => ({ data: results }),
        delete: async () => ({}),
      },
    } as unknown as ConstructorParameters<typeof KillerWatch>[3];
    const watch = new KillerWatch("key", store, undefined, sdk);
    await watch.watch(startup.id, [{ twin: "Pear", category: "nobody_pays", indicator: "q" } as WhyNowVerdict]);

    expect(await watch.pollOnce()).toBe(0);
    results = [{ id: "r2", url: "https://b.com", title: "B" }, { id: "r1", url: "https://a.com", title: "A" }];
    expect(await watch.pollOnce()).toBe(2);
    expect(await watch.pollOnce()).toBe(0);
    results = [{ id: "r3", url: "https://c.com", title: "C" }, ...results];
    expect(await watch.pollOnce()).toBe(1);
    const urls = store.listEvents().filter((e) => e.type === "killer_signal").map((e) => (e.payload as { result: { url: string } }).result.url);
    expect(urls).toEqual(["https://a.com", "https://b.com", "https://c.com"]);
  });
});
