import { createHash } from "node:crypto";
import { Keenable, verifyWebhook, type MonitorResult } from "keenable";
import type { WhyNowVerdict } from "./scout.js";
import type { Store } from "../store.js";
import { FundWatch } from "./funds.js";
import { sourceUrl } from "./market.js";

export interface WatchedKiller {
  monitorId: string; twin: string; category: string; query: string; secret: string | null;
  lastResultId?: string | null;
  lastTriggeredAt?: number | null;
}
export interface KillerIndicator { twin: string; category: string; indicator: string }
export class MonitorLimitError extends Error {}
export interface KillerSignal {
  twin: string; category: string; at: number;
  result: { url: string; title: string | null; summary: string | null; importance: number | null; publishedAt: string | null };
}

/** Durable local inventory; a result is an observation, not proof a risk worsened. */
export class KillerWatch {
  private readonly sdk: Pick<Keenable, "monitors">;
  readonly funds: FundWatch;
  private readonly working = new Map<string, Promise<unknown>>();
  private polling: Promise<number> | null = null;

  constructor(apiKey: string, private readonly store: Store, private readonly publicUrl?: string, sdk?: Pick<Keenable, "monitors">) {
    this.sdk = sdk ?? new Keenable({ apiKey, clientSource: "sliding-doors" });
    this.funds = new FundWatch(store, this.sdk, publicUrl);
  }

  /** Merge indicators; checkpoint each create so a later failure can resume. */
  watch(startupId: string, verdicts: (KillerIndicator | WhyNowVerdict)[]): Promise<WatchedKiller[]> {
    return this.exclusive(startupId, async () => {
      if (new Set([...this.watched(startupId).map((w) => `${w.twin}:${w.category}`), ...verdicts.map((w) => `${w.twin}:${w.category}`)]).size > 12) throw new MonitorLimitError("At most 12 killer monitors per startup");
      for (const v of verdicts) {
        const watched = this.watched(startupId);
        const prior = watched.find((w) => w.twin === v.twin && w.category === v.category);
        if (prior?.query === v.indicator) continue;
        if (prior) {
          await this.sdk.monitors.update(prior.monitorId, { search: { query: v.indicator } });
          prior.query = v.indicator;
        } else {
          const monitor = await this.sdk.monitors.create({
            type: "search", name: `${v.twin}: ${v.category}`.slice(0, 200), search: { query: v.indicator, maxResults: 10 },
            schedule: { type: "interval", value: "1d" },
            ...(this.publicUrl ? { webhook: { url: `${this.publicUrl}/api/webhooks/keenable/${startupId}`, events: ["monitor.result.found" as const, "monitor.result.changed" as const] } } : {}),
            metadata: { startupId, twin: v.twin, category: v.category },
            idempotencyKey: `killer:${startupId}:${this.store.getResearch<number>(startupId, "killer_watch_generation") ?? 0}:${createHash("sha256").update(`${v.twin}:${v.category}`).digest("hex")}`,
          });
          watched.push({ monitorId: monitor.id, twin: v.twin, category: v.category, query: v.indicator, secret: monitor.webhook?.secret ?? null, lastResultId: null });
        }
        this.store.saveResearch(startupId, "monitors", watched);
      }
      return this.watched(startupId);
    });
  }

  snapshot(startupId: string) {
    return { monitors: this.watched(startupId).map(({ secret: _secret, ...m }) => m), signals: this.store.getResearch<KillerSignal[]>(startupId, "killer_signals") ?? [], error: this.store.getResearch<string>(startupId, "killer_watch_error") };
  }

  triggerAll(startupId: string): Promise<number> {
    return this.exclusive(startupId, async () => {
      let count = 0;
      for (const w of this.watched(startupId)) {
        if (Date.now() - (w.lastTriggeredAt ?? 0) < 60_000) continue;
        await this.sdk.monitors.trigger(w.monitorId);
        const current = this.watched(startupId);
        const active = current.find((m) => m.monitorId === w.monitorId);
        if (active) { active.lastTriggeredAt = Date.now(); this.store.saveResearch(startupId, "monitors", current); }
        count++;
      }
      return count;
    });
  }

  unwatch(startupId: string): Promise<number> {
    return this.exclusive(startupId, async () => {
      let deleted = 0;
      for (const w of this.watched(startupId)) {
        try { await this.sdk.monitors.delete(w.monitorId); }
        catch (error) { if ((error as { status?: number }).status !== 404) throw error; }
        this.store.saveResearch(startupId, "monitors", this.watched(startupId).filter((m) => m.monitorId !== w.monitorId));
        this.store.saveResearch(startupId, "killer_watch_generation", (this.store.getResearch<number>(startupId, "killer_watch_generation") ?? 0) + 1);
        deleted++;
      }
      return deleted;
    });
  }

  pollOnce(): Promise<number> {
    if (!this.polling) this.polling = this.poll().finally(() => { this.polling = null; });
    return this.polling;
  }
  private async poll(): Promise<number> {
    let alerts = 0;
    const failed = new Set<string>();
    for (const startup of this.store.listStartups()) for (const w of this.watched(startup.id)) {
      try {
        const results: MonitorResult[] = [];
        let cursor: string | undefined;
        const cursors = new Set<string>();
        let stop = false;
        do {
          const page = await this.sdk.monitors.results(w.monitorId, { limit: 50, cursor });
          for (const r of page.data) {
            if (r.id && r.id === w.lastResultId) { stop = true; break; }
            results.push(r);
          }
          cursor = !stop && page.hasMore ? page.nextCursor ?? undefined : undefined;
          if (cursor && cursors.has(cursor)) throw new Error("Repeated monitor cursor");
          if (cursor) cursors.add(cursor);
        } while (cursor);
        const newestId = results[0]?.id;
        for (const r of results.reverse()) if (this.record(startup.id, w.monitorId, r, "monitor.result.found")) alerts++;
        // Re-read inventory so a concurrent delete/update is never overwritten.
        const current = this.watched(startup.id);
        const active = current.find((m) => m.monitorId === w.monitorId);
        if (active && newestId) { active.lastResultId = newestId; this.store.saveResearch(startup.id, "monitors", current); }
      } catch {
        failed.add(startup.id);
      }
    }
    for (const s of this.store.listStartups()) if (this.watched(s.id).length) this.store.saveResearch(s.id, "killer_watch_error", failed.has(s.id) ? "Unable to read one or more killer monitors; retry on the next poll" : null);
    return alerts + await this.funds.pollOnce();
  }

  /** Verify first; lifecycle notifications never become false risk alerts. */
  async handleDelivery(startupId: string, rawBody: string, headers: Headers): Promise<boolean> {
    for (const w of this.watched(startupId).filter((x) => x.secret)) {
      let event;
      try { event = await verifyWebhook(rawBody, headers, w.secret!); } catch { continue; }
      if (event.data.monitorId !== w.monitorId) continue;
      if (["monitor.result.found", "monitor.result.changed"].includes(event.type) && event.data.result) this.record(startupId, w.monitorId, event.data.result, event.type);
      return true;
    }
    return false;
  }

  private record(startupId: string, monitorId: string, result: MonitorResult, type: string): boolean {
    const w = this.watched(startupId).find((m) => m.monitorId === monitorId);
    const url = sourceUrl(result.url);
    if (!w || !url) return false;
    const fingerprint = createHash("sha256").update(JSON.stringify([monitorId, url, result.title ?? null, result.summary ?? null])).digest("hex");
    const seen = new Set(this.store.getResearch<string[]>(startupId, "killer_signal_keys") ?? []);
    if (seen.has(fingerprint)) return false;
    const brief = { url: result.url, title: result.title ?? null, summary: result.summary ?? null, importance: result.importance ?? null, publishedAt: result.publishedAt ?? null };
    const signal: KillerSignal = { twin: w.twin, category: w.category, at: Date.now(), result: brief };
    seen.add(fingerprint);
    this.store.saveResearch(startupId, "killer_signal_keys", [...seen]);
    this.store.saveResearch(startupId, "killer_signals", [signal, ...(this.store.getResearch<KillerSignal[]>(startupId, "killer_signals") ?? [])].slice(0, 200));
    this.store.emit("killer_signal", { twin: w.twin, category: w.category, type, result: brief }, { startupId });
    return true;
  }

  private watched(startupId: string): WatchedKiller[] { return this.store.getResearch<WatchedKiller[]>(startupId, "monitors") ?? []; }
  private exclusive<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const next = (this.working.get(id) ?? Promise.resolve()).catch(() => undefined).then(fn);
    this.working.set(id, next);
    void next.finally(() => { if (this.working.get(id) === next) this.working.delete(id); }).catch(() => undefined);
    return next;
  }
}
