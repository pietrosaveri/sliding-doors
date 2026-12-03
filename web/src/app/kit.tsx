import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import type { Evidence } from "../api/types";
import { call, useSession } from "./session";
import "./kit.css";

/**
 * Small shared pieces for the platform pages: loading data as the current
 * user, buttons that run an API action, formatting, sources and the live
 * event stream that keeps every page up to date.
 */

// ---------------------------------------------------------------- live data

/** Bumped by every live event: pages reload what they show when it changes. */
export const useLive = create<{ version: number; last: LiveEvent | null; bump: (e: LiveEvent) => void }>((set) => ({
  version: 0,
  last: null,
  bump: (e) => set((s) => ({ version: s.version + 1, last: e })),
}));

export interface LiveEvent {
  id: number;
  type: string;
  startupId: string | null;
  investorId: string | null;
  payload: Record<string, unknown>;
  createdAt: number;
}

/** GET as the current user; reloads on `deps` and on every live event. */
export function useLoad<T>(path: string | null, deps: unknown[] = []) {
  const version = useLive((s) => s.version);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    setLoading(true);
    call<T>(path)
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => void (alive = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, version, nonce, ...deps]);
  return { data, error, loading, reload: useCallback(() => setNonce((n) => n + 1), []) };
}

/** The live event stream for the current user (SSE can't send headers, so the actor goes in the query). */
export function useEventStream(onEvent?: (e: LiveEvent) => void) {
  const session = useSession((s) => s.session);
  const handler = useRef(onEvent);
  handler.current = onEvent;
  useEffect(() => {
    if (!session) return;
    const actor = `${session.role === "startup" ? "founder" : "investor"}:${session.id}`;
    // Start after everything already stored: only new events from now on.
    const src = new EventSource(`/api/events/stream?after=9007199254740991&actor=${encodeURIComponent(actor)}`);
    src.onmessage = (m) => receive(m.data);
    const receive = (raw: string) => {
      try {
        const e = JSON.parse(raw) as LiveEvent;
        useLive.getState().bump(e);
        handler.current?.(e);
      } catch {
        // heartbeat or malformed line
      }
    };
    // Typed events (`event: sale`) don't reach onmessage: listen to the ones we know.
    for (const t of EVENT_TYPES) src.addEventListener(t, (m) => receive((m as MessageEvent).data));
    return () => src.close();
  }, [session]);
}

const EVENT_TYPES = [
  "sale", "traction_updated", "threshold_crossed", "churn", "intro_requested", "matched", "intro_declined", "invite_sent", "invite_declined",
  "ticket_returned", "deal_opened", "tranche_unlocked", "split_started", "split_payout", "deal_repaid", "split_missing", "capital_confirmed", "demo_reset", "credits_granted",
  "plan_changed", "tickets_earned", "agent_query", "store_launched", "killer_signal", "new_fund", "real_deals_ready", "real_deals_failed",
  "research_step", "research_done", "twins_found", "killers_found", "why_now_ready", "demo_sale_failed", "startup_joined",
];

// ---------------------------------------------------------------- toasts

export const useToasts = create<{ items: { id: number; title: string; body?: string; tone?: string }[]; push: (t: { title: string; body?: string; tone?: string }) => void }>((set, get) => ({
  items: [],
  push: (t) => {
    const id = Date.now() + Math.random();
    set({ items: [...get().items.slice(-3), { ...t, id }] });
    setTimeout(() => set({ items: get().items.filter((x) => x.id !== id) }), 6000);
  },
}));

export function Toasts() {
  const items = useToasts((s) => s.items);
  return (
    <div className="toasts" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast tone-${t.tone ?? "info"}`}>
          <b>{t.title}</b>
          {t.body && <span>{t.body}</span>}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- actions

/** A button that runs an API call, shows progress and the error, and reloads the page's data. */
export function Action({
  run,
  children,
  kind = "soft",
  confirm,
  done,
  disabled,
  small,
}: {
  run: () => Promise<unknown>;
  children: ReactNode;
  kind?: "primary" | "dark" | "soft" | "outline";
  confirm?: string;
  done?: (result: unknown) => void;
  disabled?: boolean;
  small?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="action">
      <button
        className={`btn btn-${kind} ${small ? "btn-sm" : ""}`}
        disabled={busy || disabled}
        onClick={async () => {
          if (confirm && !window.confirm(confirm)) return;
          setBusy(true);
          setError(null);
          try {
            const r = await run();
            done?.(r);
            useLive.setState((s) => ({ version: s.version + 1 }));
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Working…" : children}
      </button>
      {error && <span className="action-error">{error}</span>}
    </span>
  );
}

/** Opens a CREEM checkout in a new tab. */
export async function openCheckout(path: string, body: unknown = {}) {
  const { checkoutUrl } = await call<{ checkoutUrl: string }>(path, { body });
  window.open(checkoutUrl, "_blank", "noopener");
}

// ---------------------------------------------------------------- layout

export function Page({ title, lead, actions, children }: { title: string; lead?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <main className="page">
      <header className="page-head">
        <div>
          <h1 className="display-lg">{title}</h1>
          {lead && <p className="body-lg">{lead}</p>}
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </header>
      {children}
    </main>
  );
}

/**
 * Adds `in` to the element the first time it scrolls into view, once. CSS
 * (`.reveal`) turns that into a staggered fade-and-rise of its children, and
 * charts inside use it to draw themselves.
 */
export function useReveal<T extends HTMLElement>() {
  // A callback ref: the element may only appear after its data loads.
  const [el, ref] = useState<T | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!el || shown) return;
    if (typeof IntersectionObserver === "undefined") return setShown(true);
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.08, rootMargin: "0px 0px -8% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [el, shown]);
  return { ref, shown, className: `reveal${shown ? " in" : ""}` };
}

/** A block that fades in when scrolled to (for content outside a Section). */
export function Reveal({ children, className = "" }: { children: ReactNode; className?: string }) {
  const r = useReveal<HTMLDivElement>();
  return (
    <div ref={r.ref} className={`${r.className} ${className}`}>
      {children}
    </div>
  );
}

export function Section({ title, note, actions, children }: { title: string; note?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const r = useReveal<HTMLElement>();
  return (
    <section ref={r.ref} className={`section ${r.className}`}>
      <div className="section-head">
        <div>
          <h2>{title}</h2>
          {note && <p className="section-note">{note}</p>}
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "good" | "bad" | "warn" }) {
  return (
    <div className={`stat ${tone ? `stat-${tone}` : ""}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  );
}

export type PillTone = "good" | "warn" | "bad" | "neutral" | "info" | "ours";
export function Pill({ tone = "neutral", children }: { tone?: PillTone; children: ReactNode }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

/** "Open to go deeper": collapsed details. */
export function More({ label = "Details and sources", children }: { label?: string; children: ReactNode }) {
  return (
    <details className="more">
      <summary>{label}</summary>
      <div className="more-body">{children}</div>
    </details>
  );
}

export function Quote({ e }: { e: Evidence | { url: string; quote?: string | null; capturedAt?: string | null; publishedAt?: string | null } }) {
  const when = e.publishedAt ?? e.capturedAt;
  return (
    <figure className="quote">
      {e.quote && <blockquote>“{e.quote}”</blockquote>}
      <figcaption>
        <a href={e.url} target="_blank" rel="noreferrer">
          {host(e.url)}
        </a>
        {when && <span> · {fmtDate(when)}</span>}
      </figcaption>
    </figure>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Loading({ what = "Loading" }: { what?: string }) {
  return <p className="empty">{what}…</p>;
}

export function ErrorNote({ error }: { error: string | null }) {
  return error ? <p className="action-error block">{error}</p> : null;
}

// ---------------------------------------------------------------- format

export const eur = (cents: number | null | undefined, currency = "EUR") =>
  cents == null ? "–" : new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100);

/** Axis-sized money: €1.2K, €40, €0. */
export const eurShort = (cents: number, currency = "EUR") =>
  new Intl.NumberFormat("en", { style: "currency", currency, notation: "compact", maximumFractionDigits: cents >= 100000 ? 1 : 0 }).format(cents / 100);

export const pct = (v: number | null | undefined, digits = 1) => (v == null ? "–" : `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`);

export function fmtDate(d: string | number | null | undefined, withTime = false): string {
  if (d == null || d === "") return "–";
  const date = typeof d === "number" ? new Date(d) : new Date(d.length === 7 ? `${d}-01` : d);
  if (Number.isNaN(date.getTime())) return String(d);
  return date.toLocaleDateString("en-GB", { day: typeof d === "string" && d.length === 7 ? undefined : "numeric", month: "short", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) });
}

export function host(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export const CATEGORY: Record<string, string> = {
  no_distribution_channel: "No channel to customers",
  nobody_pays: "Nobody pays",
  price: "Price",
  market_not_ready: "Market not ready",
  regulation: "Regulation",
  competition: "Competition",
  ran_out_of_money: "Ran out of money",
  technology: "Technology",
  team: "Team",
};
export const category = (c: string) => CATEGORY[c] ?? c.replace(/_/g, " ");
/** A twin's own team or money problems are lessons, not market signals (they don't count in the risk score). */
export const isLesson = (c: string) => c === "team" || c === "ran_out_of_money";

export const VERDICT: Record<string, { label: string; tone: PillTone }> = {
  gone: { label: "Gone", tone: "good" },
  weaker: { label: "Weaker", tone: "warn" },
  still_alive: { label: "Still around", tone: "bad" },
  unclear: { label: "Unclear", tone: "neutral" },
};

export const STATUS: Record<string, { label: string; tone: PillTone }> = {
  alive: { label: "Running", tone: "good" },
  acquired: { label: "Acquired", tone: "info" },
  pivoted: { label: "Pivoted", tone: "warn" },
  dead: { label: "Shut down", tone: "bad" },
  unknown: { label: "Unknown", tone: "neutral" },
};

export const RISK: Record<string, { label: string; tone: PillTone }> = {
  low: { label: "Low risk", tone: "good" },
  medium: { label: "Medium risk", tone: "warn" },
  high: { label: "High risk", tone: "bad" },
};

// ---------------------------------------------------------------- motion

/** A number that counts up from 0 the first time it scrolls into view. */
export function CountUp({ value, format = (n: number) => String(Math.round(n)), ms = 1100 }: { value: number; format?: (n: number) => string; ms?: number }) {
  const r = useReveal<HTMLSpanElement>();
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (!r.shown) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return setShown(value);
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      setShown(value * (1 - (1 - k) ** 3));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [r.shown, value, ms]);
  return (
    <span ref={r.ref} className="countup">
      {format(shown)}
    </span>
  );
}

/**
 * A vertical route of stops: the track fills as the page scrolls past it, and
 * each stop lights up and slides in when it reaches the middle of the screen.
 */
export function Route({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const box = el.getBoundingClientRect();
      const mid = window.innerHeight * 0.6;
      const p = Math.max(0, Math.min(1, (mid - box.top) / Math.max(1, box.height)));
      el.style.setProperty("--p", p.toFixed(3));
    };
    const onScroll = () => (raf ||= requestAnimationFrame(update));
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);
  return (
    <ol className="gtm-route" ref={ref}>
      {children}
    </ol>
  );
}

/** One stop of a Route. `state` marks progress through it: a done stop shows a tick, a next one stays unlit. */
export function Stop({ n, title, kicker, state, children }: { n: number; title: string; kicker?: string; state?: "done" | "now" | "next"; children: ReactNode }) {
  const r = useReveal<HTMLLIElement>();
  return (
    <li ref={r.ref} className={`route-stop ${r.shown ? "in" : ""} ${state ? `is-${state}` : ""}`}>
      <span className="stop-dot">{state === "done" ? "✓" : n}</span>
      <div className="stop-body">
        {kicker && <span className="stop-kicker">{kicker}</span>}
        <h3 className="stop-title">{title}</h3>
        {children}
      </div>
    </li>
  );
}
