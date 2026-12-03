import { Keenable, verifyWebhook, type MonitorResult } from "keenable";
import type { WhyNowVerdict } from "./scout.js";
import type { Store } from "../store.js";

/**
 * Killer watch: one Keenable search monitor per cause that killed a twin.
 * When new pages about that cause appear, the founder (and any investor who
 * funded them) gets an alert.
 *
 * Deployed (public URL): Keenable calls our signed webhook. Locally: we pull
 * each monitor's accepted results, like CREEM's pull-mode webhooks.
 *
 * A search monitor only reports pages published after it was created, so
 * create monitors well before the demo (or `trigger` and wait for news).
 */
export interface WatchedKiller {
  monitorId: string;
  twin: string;
  category: string;
  query: string;
  secret: string | null;
  /** Newest result already turned into an alert (pull mode). */
  lastResultId?: string | null;
}

export class KillerWatch {
  private readonly sdk: Pick<Keenable, "monitors">;

  constructor(
    apiKey: string,
    private readonly store: Store,
    /** When set, Keenable pushes results to our webhook; otherwise call pollOnce(). */
    private readonly publicUrl?: string,
    sdk?: Pick<Keenable, "monitors">,
  ) {
    this.sdk = sdk ?? new Keenable({ apiKey, clientSource: "arctic-express" });
  }

  /** Creates (or, being idempotent, finds again) one monitor per verdict. */
  async watch(startupId: string, verdicts: WhyNowVerdict[]): Promise<WatchedKiller[]> {
    const before = new Map(this.watched(startupId).map((w) => [w.monitorId, w]));
    const watched: WatchedKiller[] = [];
    for (const v of verdicts) {
      const monitor = await this.sdk.monitors.create({
        name: `${v.twin}: ${v.category}`,
        search: { query: v.indicator, maxResults: 10 },
        schedule: { type: "interval", value: "1d" },
        ...(this.publicUrl ? { webhook: { url: `${this.publicUrl}/api/webhooks/keenable/${startupId}` } } : {}),
        outputSchema: {
          type: "object",
          properties: { headline: { type: "string" }, makesCauseWorse: { type: "boolean" } },
          required: ["headline", "makesCauseWorse"],
        },
        metadata: { startupId, twin: v.twin, category: v.category },
        idempotencyKey: `${startupId}:${v.twin}:${v.category}`,
      });
      watched.push({ monitorId: monitor.id, twin: v.twin, category: v.category, query: v.indicator, secret: monitor.webhook?.secret ?? before.get(monitor.id)?.secret ?? null, lastResultId: before.get(monitor.id)?.lastResultId ?? null });
    }
    this.store.saveResearch(startupId, "monitors", watched);
    return watched;
  }

  /** Runs every monitor now (for the demo; normally they run daily). */
  async triggerAll(startupId: string): Promise<number> {
    const watched = this.watched(startupId);
    await Promise.all(watched.map((w) => this.sdk.monitors.trigger(w.monitorId)));
    return watched.length;
  }

  /** Deletes the startup's monitors on Keenable (and the results they found). */
  async unwatch(startupId: string): Promise<number> {
    const watched = this.watched(startupId);
    await Promise.all(watched.map((w) => this.sdk.monitors.delete(w.monitorId)));
    this.store.saveResearch(startupId, "monitors", []);
    return watched.length;
  }

  /** Pull mode: turns results found since the last poll into alerts. Returns how many. */
  async pollOnce(): Promise<number> {
    let alerts = 0;
    for (const startup of this.store.listStartups()) {
      const watched = this.watched(startup.id);
      if (watched.length === 0) continue;
      for (const w of watched) {
        const page = await this.sdk.monitors.results(w.monitorId, { limit: 20 });
        const fresh: MonitorResult[] = [];
        for (const r of page.data) {
          if (r.id && r.id === w.lastResultId) break;
          fresh.push(r);
        }
        for (const r of fresh.reverse()) {
          this.store.emit("killer_signal", { twin: w.twin, category: w.category, type: "monitor.result.found", result: brief(r) }, { startupId: startup.id });
          alerts++;
        }
        if (page.data[0]?.id) w.lastResultId = page.data[0].id;
      }
      this.store.saveResearch(startup.id, "monitors", watched);
    }
    return alerts;
  }

  /** Push mode: verifies a Keenable webhook with the secret of the monitor it came from and records an alert. */
  async handleDelivery(startupId: string, rawBody: string, headers: Headers): Promise<boolean> {
    for (const w of this.watched(startupId).filter((x) => x.secret)) {
      try {
        const event = await verifyWebhook(rawBody, headers, w.secret!);
        if (event.data.monitorId !== w.monitorId) continue;
        this.store.emit("killer_signal", { twin: w.twin, category: w.category, type: event.type, result: event.data.result ?? null }, { startupId });
        return true;
      } catch {
        // Signed with another monitor's secret; try the next one.
      }
    }
    return false;
  }

  private watched(startupId: string): WatchedKiller[] {
    return this.store.getResearch<WatchedKiller[]>(startupId, "monitors") ?? [];
  }
}

function brief(r: MonitorResult) {
  return { url: r.url, title: r.title, summary: r.summary, importance: r.importance, publishedAt: r.publishedAt };
}
