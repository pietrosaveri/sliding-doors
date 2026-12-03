import { describe, expect, it } from "vitest";
import { KillerWatch } from "../../src/agents/monitors.js";
import type { WhyNowVerdict } from "../../src/agents/scout.js";
import { KeenableClient, KeenableError } from "../../src/clients/keenable.js";
import { fundDealsQuery, KeenableSelect, twinInvestorsQuery } from "../../src/clients/keenable-select.js";
import { openDb } from "../../src/db.js";
import { Store } from "../../src/store.js";

/** Runs against the real Keenable API (keyless unless KEENABLE_API_KEY is set; Time Machine needs Early Access on that key). */
const key = process.env.KEENABLE_API_KEY;
const timeMachine = Boolean(key);
const keenable = new KeenableClient(key);

describe("Keenable live", () => {
  it("searches the live web", async () => {
    const results = await keenable.search({ query: "Pear Therapeutics bankruptcy insurers", mode: "pro", maxResults: 5 });
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]).toHaveProperty("url");
  });

  it("searches the web as it stood on a past date (query_time)", async () => {
    const asOf = "2021-06-01";
    const results = await keenable.search({ query: "digital therapeutics reimbursement Germany DiGA", mode: "pro", maxResults: 6, queryTime: asOf });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      if (r.acquired_at) expect(r.acquired_at < "2021-06-02").toBe(true);
    }
  });

  it("filters recent pages for the 'now' side", async () => {
    const results = await keenable.search({ query: "DiGA reimbursement digital health apps", mode: "pro", maxResults: 5, publishedAfter: "2025-06-01" });
    for (const r of results) {
      if (r.published_at) expect(r.published_at >= "2025-06-01").toBe(true);
    }
  });

  it("fetches a page, and reports a dead site as an error entry", async () => {
    const [alive] = await keenable.fetchPages(["https://en.wikipedia.org/wiki/Digital_therapeutics"]);
    expect(alive?.content?.length ?? 0).toBeGreaterThan(500);
    const [dead] = await keenable.fetchPages(["https://peartherapeutics.com/"]);
    expect(dead?.error).toBeDefined();
  });

  it.runIf(!timeMachine)("says clearly that Time Machine isn't available", async () => {
    const err = await keenable.timeMachineSearch("x", "2021-01-01").catch((e) => e);
    expect(err).toBeInstanceOf(KeenableError);
    expect((err as KeenableError).isUnavailable).toBe(true);
  });

  it.runIf(timeMachine)("searches the past with Time Machine (as_of)", async () => {
    const results = await keenable.timeMachineSearch("Pear Therapeutics reimbursement insurers", "2022-06-01");
    expect(results.length).toBeGreaterThan(0);
  });

  it.runIf(timeMachine)("reads a page as it was with Time Machine", async () => {
    const versions = await keenable.timeMachineVersions("https://www.notion.so/pricing", { collapse: "year" });
    expect(versions.length).toBeGreaterThan(0);
    const [page] = await keenable.timeMachineFetch(["https://www.notion.so/pricing"], versions[versions.length - 1]!.acquired_at);
    expect(page?.content ?? page?.error).toBeDefined();
  });

  it.runIf(Boolean(key))("SELECT: who funded a twin, with sources", async () => {
    const select = new KeenableSelect(key!);
    try {
      const { rows, text } = await select.query(twinInvestorsQuery([{ name: "Pear Therapeutics", about: "prescription digital therapeutics" }]));
      expect(rows.length, text.slice(0, 500)).toBeGreaterThan(0);
      expect(Object.keys(rows[0]!)).toEqual(expect.arrayContaining(["company", "investor", "source"]));
      expect(rows.some((r) => /^https?:\/\//.test(r.source ?? ""))).toBe(true);
    } finally {
      await select.close();
    }
  }, 300_000);

  it.runIf(Boolean(key))("SELECT: what a fund actually invested in lately", async () => {
    const select = new KeenableSelect(key!);
    try {
      const { rows, text } = await select.query(fundDealsQuery("Lifeline Ventures"));
      expect(rows.length, text.slice(0, 500)).toBeGreaterThan(0);
      expect(Object.keys(rows[0]!)).toEqual(expect.arrayContaining(["company", "sector", "source"]));
    } finally {
      await select.close();
    }
  }, 300_000);

  // A new search monitor only reports pages published after it exists, so a fresh one has no results yet;
  // turning results into alerts is covered by the unit tests.
  it.runIf(Boolean(key))("Monitors: watch a killer without a public URL, run it, pull, delete", async () => {
    const store = new Store(openDb(":memory:"));
    const startup = store.addStartup({ name: "Watch test", oneLiner: "x", sector: "Digital health", country: "FI", creemStoreId: "sto_x", creemApiKey: "key_x" });
    const watch = new KillerWatch(key!, store);
    const verdict = { twin: "Pear Therapeutics", category: "nobody_pays", indicator: "insurers coverage prescription digital therapeutics", verdict: "still_alive" } as WhyNowVerdict;
    const [watched] = await watch.watch(startup.id, [verdict]);
    try {
      expect(watched?.monitorId).toBeTruthy();
      expect(watched?.secret).toBeNull();
      // Watching again finds the same monitor (idempotent) instead of making a second one.
      expect((await watch.watch(startup.id, [verdict]))[0]?.monitorId).toBe(watched?.monitorId);
      expect(await watch.triggerAll(startup.id)).toBe(1);
      const alerts = await watch.pollOnce();
      expect(alerts).toBeGreaterThanOrEqual(0);
      expect(store.listEvents().filter((e) => e.type === "killer_signal")).toHaveLength(alerts);
    } finally {
      expect(await watch.unwatch(startup.id)).toBe(1);
    }
  }, 300_000);
});
