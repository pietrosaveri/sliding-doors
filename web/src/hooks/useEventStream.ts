import { useEffect } from "react";
import { api } from "../api/client";
import { EVENT_TYPES, type AppEvent, type SalePayload, type SplitPayoutPayload, type Traction } from "../api/types";
import { describeEvent } from "../lib/events";
import { useStore } from "../state/store";
import { scheduleRefresh } from "./refresh";

/** Events that change what the scene shows; each one triggers a (debounced) reload. */
const REFRESHING = new Set([
  "traction_updated",
  "threshold_crossed",
  "intro_requested",
  "matched",
  "intro_declined",
  "deal_opened",
  "split_payout",
  "deal_repaid",
  "split_missing",
  "twins_found",
  "killers_found",
  "why_now_ready",
  "store_launched",
  "churn",
]);

const TOASTED = new Set(["sale", "threshold_crossed", "intro_requested", "matched", "deal_opened", "split_payout", "deal_repaid", "killer_signal", "split_missing"]);

/** Replays history quietly, then animates live events from the SSE stream. */
export function useEventStream(): void {
  useEffect(() => {
    let source: EventSource | null = null;
    let cancelled = false;
    let baseline = 0;

    const onEvent = (e: AppEvent) => {
      const s = useStore.getState();
      s.addEvents([e]);
      if (e.id <= baseline) return;
      baseline = e.id;
      handleLive(e);
    };

    (async () => {
      // Page through the history so we know which ids are old (no animations for those).
      let after = 0;
      const history: AppEvent[] = [];
      for (let page = 0; page < 50; page++) {
        const batch = await api.events(after).catch(() => [] as AppEvent[]);
        history.push(...batch);
        if (batch.length < 200) break;
        after = batch[batch.length - 1]!.id;
      }
      if (cancelled) return;
      baseline = history.length ? history[history.length - 1]!.id : 0;
      useStore.getState().addEvents(history.slice(-80));

      source = new EventSource("/api/events/stream");
      source.onopen = () => useStore.getState().set({ connected: true });
      source.onerror = () => useStore.getState().set({ connected: false });
      for (const type of EVENT_TYPES) {
        source.addEventListener(type, (msg) => onEvent(JSON.parse((msg as MessageEvent<string>).data) as AppEvent));
      }
    })();

    return () => {
      cancelled = true;
      source?.close();
    };
  }, []);
}

function handleLive(e: AppEvent): void {
  const s = useStore.getState();
  const ours = e.startupId === s.startupId;
  const now = performance.now();

  if (ours && e.type === "sale") {
    const p = e.payload as SalePayload;
    s.pushFx((fx) => ({ sales: [...fx.sales.slice(-4), { key: e.id, amount: p.amount, at: now }] }));
  }
  if (ours && e.type === "traction_updated") s.patchTraction(e.startupId!, e.payload as Traction);
  if (ours && e.type === "threshold_crossed" && e.investorId) {
    s.pushFx((fx) => ({ bells: { ...fx.bells, [e.investorId!]: now } }));
  }
  if (ours && e.type === "matched" && e.investorId) {
    s.pushFx((fx) => ({ matchedAt: { ...fx.matchedAt, [e.investorId!]: now } }));
  }
  if (ours && e.type === "split_payout") {
    const p = e.payload as SplitPayoutPayload;
    const coins = p.payouts
      .filter((x) => x.investorId)
      .map((x, i) => ({ key: `${e.id}-${i}`, investorId: x.investorId!, amount: x.amount, at: now + i * 180 }));
    s.pushFx((fx) => ({ payouts: [...fx.payouts.slice(-12), ...coins] }));
  }
  if (TOASTED.has(e.type) && (ours || e.investorId === s.investorId)) {
    const d = describeEvent(e, s);
    s.pushFx(() => ({ toast: { key: e.id, title: d.title, detail: d.detail, tone: d.tone } }));
  }
  if (REFRESHING.has(e.type)) scheduleRefresh(e.type === "traction_updated" ? 600 : 250);
}
