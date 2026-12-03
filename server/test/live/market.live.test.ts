import { describe, expect, it } from "vitest";
import { KillerWatch } from "../../src/agents/monitors.js";
import { openDb } from "../../src/db.js";
import { Store } from "../../src/store.js";

/** Temporary schema/lifecycle check, unrelated to the eventual demo startup. */
describe("Matteo new-fund monitors live", () => {
  it.runIf(Boolean(process.env.KEENABLE_API_KEY))("creates a structured fund monitor, triggers, polls and removes it", async () => {
    const db = openDb(":memory:");
    const store = new Store(db);
    const startup = store.addStartup({ name: "Market live check", oneLiner: "Temporary monitor schema check", sector: "SaaS", country: "FI", creemApiKey: "unused", creemStoreId: "unused" });
    const watch = new KillerWatch(process.env.KEENABLE_API_KEY!, store);
    try {
      const [monitor] = await watch.funds.watch(startup.id);
      expect(monitor?.monitorId).toBeTruthy();
      expect(monitor).not.toHaveProperty("secret");
      expect((await watch.funds.watch(startup.id))[0]?.monitorId).toBe(monitor!.monitorId);
      expect(await watch.funds.trigger(startup.id)).toBe(1);
      expect(await watch.funds.trigger(startup.id)).toBe(0);
      // Fresh search monitors may have no news; no invented fund is required.
      expect(await watch.funds.pollOnce()).toBeGreaterThanOrEqual(0);
      expect(store.getResearch(startup.id, "fund_watch_error")).toBeNull();
    } finally {
      await watch.funds.unwatch(startup.id);
      expect(watch.funds.monitors(startup.id)).toEqual([]);
      db.close();
    }
  }, 180_000);
});
