import { verifyWebhook, type Keenable, type MonitorRun } from "keenable";
import type { Store } from "../store.js";
import { companyKey, nameKey, sameSource, sectorMatches, sourceKey, sourceUrl } from "./market.js";

export interface NewFund {
  fund: string; size: string | null; focus: string; url: string; foundAt: number;
  matchedStartupIds: string[]; evidence: { url: string; quote: string }[];
  sectors: string[];
}
export interface FundMonitor { monitorId: string; secret: string | null; query: string; sector: string; lastRunId: string | null }
const fundIdentity = (fund: { fund: string; url: string }) => `${companyKey(fund.fund)}|${sourceKey(fund.url)}`;
export function cachedFunds(store: Store): NewFund[] {
  const startups = store.listStartups();
  const unique = new Map<string, NewFund>();
  for (const startup of startups) for (const fund of store.getResearch<NewFund[]>(startup.id, "new_funds") ?? []) {
    if (!unique.has(fundIdentity(fund))) unique.set(fundIdentity(fund), { ...fund,
      matchedStartupIds: startups.filter((s) => (fund.sectors ?? [fund.focus]).some((sector) => sectorMatches(s.sector, sector))).map((s) => s.id),
    });
  }
  return [...unique.values()].sort((a, b) => b.foundAt - a.foundAt || a.fund.localeCompare(b.fund));
}
const schema = {
  type: "object", properties: { funds: { type: "array", description: "Only newly announced investment funds, not rounds into startups. Return [] when there is no fund launch. All fields must be supported by the cited result.", items: {
    type: "object", properties: { fund: { type: "string" }, size: { type: "string", description: "Empty string when unknown" }, focus: { type: "string" }, url: { type: "string" }, quote: { type: "string", description: "Verbatim words from a result that support the fund launch" } },
    required: ["fund", "size", "focus", "url", "quote"],
  } } }, required: ["funds"],
};

/** New-fund extraction uses completed run outputs, not individual result payloads. */
export class FundWatch {
  private readonly working = new Map<string, Promise<unknown>>();
  private polling: Promise<number> | null = null;
  constructor(private readonly store: Store, private readonly sdk: Pick<Keenable, "monitors">, private readonly publicUrl?: string) {}

  monitors(startupId: string): FundMonitor[] { return this.store.getResearch<FundMonitor[]>(startupId, "fund_monitors") ?? []; }
  async watch(startupId: string): Promise<Omit<FundMonitor, "secret">[]> {
    return this.exclusive(startupId, async () => {
      const startup = this.store.getStartup(startupId);
      if (!startup) throw new Error("Unknown startup");
      const before = this.monitors(startupId);
      if (before.length) return before.map(({ secret: _secret, ...m }) => m);
      const query = `new venture capital seed fund launched announced ${startup.sector}`;
      const created = await this.sdk.monitors.create({
        type: "search", name: `New funds: ${startup.sector}`.slice(0, 200), search: { query, maxResults: 10, contentText: true },
        schedule: { type: "interval", value: "1d" }, outputSchema: schema,
        ...(this.publicUrl ? { webhook: { url: `${this.publicUrl}/api/webhooks/keenable-funds/${startupId}`, events: ["monitor.run.completed" as const] } } : {}),
        metadata: { startupId, feature: "new_funds" }, idempotencyKey: `funds:${startupId}:${this.store.getResearch<number>(startupId, "fund_watch_generation") ?? 0}`,
      });
      const monitor: FundMonitor = { monitorId: created.id, secret: created.webhook?.secret ?? null, query, sector: startup.sector, lastRunId: null };
      this.store.saveResearch(startupId, "fund_monitors", [monitor]);
      return [{ monitorId: monitor.monitorId, query, sector: startup.sector, lastRunId: null }];
    });
  }

  async unwatch(startupId: string): Promise<number> {
    return this.exclusive(startupId, async () => {
      let deleted = 0;
      for (const monitor of this.monitors(startupId)) {
        try { await this.sdk.monitors.delete(monitor.monitorId); }
        catch (error) { if ((error as { status?: number }).status !== 404) throw error; }
        this.store.saveResearch(startupId, "fund_monitors", this.monitors(startupId).filter((m) => m.monitorId !== monitor.monitorId));
        deleted++;
      }
      if (deleted) this.store.saveResearch(startupId, "fund_watch_generation", (this.store.getResearch<number>(startupId, "fund_watch_generation") ?? 0) + 1);
      return deleted;
    });
  }

  async trigger(startupId: string): Promise<number> {
    return this.exclusive(startupId, async () => {
      const last = this.store.getResearch<number>(startupId, "fund_triggered_at") ?? 0;
      if (Date.now() - last < 60_000) return 0;
      let count = 0;
      for (const m of this.monitors(startupId)) { await this.sdk.monitors.trigger(m.monitorId); count++; }
      if (count) this.store.saveResearch(startupId, "fund_triggered_at", Date.now());
      return count;
    });
  }

  list(): NewFund[] { return cachedFunds(this.store); }

  /** Shared with KillerWatch's minute poll locally; deployed monitors push signed runs. */
  pollOnce(): Promise<number> {
    if (!this.polling) this.polling = this.poll().finally(() => { this.polling = null; });
    return this.polling;
  }
  private async poll(): Promise<number> {
    let found = 0;
    const failed = new Set<string>();
    for (const startup of this.store.listStartups()) for (const monitor of this.monitors(startup.id)) {
      try {
        const fresh: MonitorRun[] = [];
        const cursors = new Set<string>();
        let cursor: string | undefined;
        do {
          const page = await this.sdk.monitors.runs(monitor.monitorId, { limit: 50, cursor });
          for (const run of page.data) {
            // Scan completed runs rather than relying on a creation-order cursor:
            // an older queued run may complete after a newer run.
            if (run.status !== "completed") continue;
            fresh.push(run);
          }
          cursor = page.hasMore ? page.nextCursor ?? undefined : undefined;
          if (cursor && cursors.has(cursor)) throw new Error("Repeated monitor cursor");
          if (cursor) cursors.add(cursor);
        } while (cursor);
        for (const run of fresh.reverse()) found += this.ingest(startup.id, monitor.monitorId, run);
      } catch {
        failed.add(startup.id);
      }
    }
    for (const s of this.store.listStartups()) if (this.monitors(s.id).length) this.store.saveResearch(s.id, "fund_watch_error", failed.has(s.id) ? "Unable to read fund monitor; retry on the next poll" : null);
    return found;
  }

  ingest(startupId: string, monitorId: string, run: MonitorRun): number {
    const monitors = this.monitors(startupId);
    const monitor = monitors.find((m) => m.monitorId === monitorId);
    if (!monitor || run.monitorId !== monitorId || run.status !== "completed" || run.output?.error) return 0;
    const seen = new Set(this.store.getResearch<string[]>(startupId, "fund_runs_seen") ?? []);
    if (seen.has(run.id)) return 0;
    const output = run.output?.structured as { funds?: unknown } | null;
    if (!output || !Array.isArray(output.funds)) return 0;
    let count = 0;
    for (const item of output.funds) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      const url = sourceUrl(r.url);
      if (!url || typeof r.fund !== "string" || !r.fund.trim() || typeof r.focus !== "string" || !r.focus.trim() || typeof r.quote !== "string" || r.quote.trim().length < 8) continue;
      const source = run.results?.find((p) => sameSource(p.url, url));
      const text = source ? [source.title, source.summary, source.text].filter(Boolean).join(" ") : "";
      if (nameKey(r.quote).length < 8 || companyKey(r.fund).length < 2 || !nameKey(text).includes(nameKey(r.quote)) || !sectorMatches(r.fund, text)) continue;
      const matched = this.store.listStartups().filter((s) => sectorMatches(s.sector, r.focus as string) && sectorMatches(s.sector, text));
      if (!matched.length) continue;
      // Deduplicate across every startup's monitor; fund II and fund III stay distinct.
      if (this.list().some((f) => fundIdentity(f) === fundIdentity({ fund: r.fund as string, url }))) continue;
      const size = typeof r.size === "string" && nameKey(r.size).length && nameKey(text).includes(nameKey(r.size)) ? r.size.trim() : null;
      const fund: NewFund = { fund: r.fund.trim(), size, focus: r.focus.trim(), url, foundAt: Date.now(), sectors: [...new Set(matched.map((s) => s.sector))],
        matchedStartupIds: matched.map((s) => s.id), evidence: [{ url, quote: r.quote.trim() }],
      };
      this.store.saveResearch(startupId, "new_funds", [...(this.store.getResearch<NewFund[]>(startupId, "new_funds") ?? []), fund]);
      this.store.emit("new_fund", fund);
      count++;
    }
    seen.add(run.id);
    this.store.saveResearch(startupId, "fund_runs_seen", [...seen]);
    monitor.lastRunId = run.id;
    this.store.saveResearch(startupId, "fund_monitors", monitors);
    this.store.saveResearch(startupId, "fund_watch_error", null);
    return count;
  }

  async handleDelivery(startupId: string, raw: string, headers: Headers): Promise<boolean> {
    for (const monitor of this.monitors(startupId).filter((m) => m.secret)) {
      let event;
      try { event = await verifyWebhook(raw, headers, monitor.secret!); } catch { continue; }
      if (event.data.monitorId !== monitor.monitorId) continue;
      if (event.type === "monitor.run.completed" && event.data.run) this.ingest(startupId, monitor.monitorId, event.data.run);
      return true;
    }
    return false;
  }

  private exclusive<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const next = (this.working.get(id) ?? Promise.resolve()).catch(() => undefined).then(fn);
    this.working.set(id, next);
    void next.finally(() => { if (this.working.get(id) === next) this.working.delete(id); }).catch(() => undefined);
    return next;
  }
}
