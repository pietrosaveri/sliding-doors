import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Evidence, Repayment } from "../api/types";
import { easeOutCubic } from "../lib/easing";
import { euros, hostOf } from "../lib/format";
import { refreshAll } from "../hooks/refresh";

/** Animated number that eases toward its value (used for the MRR counter). */
export function useTweened(value: number, ms = 1400): number {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  const current = useRef(value);
  useEffect(() => {
    from.current = current.current;
    const start = performance.now();
    let raf = 0;
    const tick = () => {
      const k = easeOutCubic((performance.now() - start) / ms);
      current.current = from.current + (value - from.current) * k;
      setShown(current.current);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

/** Runs an API action, then reloads the world. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      const out = await fn();
      await refreshAll();
      return out;
    } catch (err) {
      setError((err as Error).message);
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export function EvidenceList({ items, empty = "No sources" }: { items: Evidence[]; empty?: string }) {
  if (!items.length) return <p className="muted small">{empty}</p>;
  return (
    <ul className="evidence">
      {items.map((e, i) => (
        <li key={i}>
          <blockquote>“{e.quote}”</blockquote>
          <a href={e.url} target="_blank" rel="noreferrer">
            {hostOf(e.url)}
            {e.capturedAt ? ` · captured ${e.capturedAt.slice(0, 10)}` : e.publishedAt ? ` · ${e.publishedAt.slice(0, 10)}` : ""} ↗
          </a>
        </li>
      ))}
    </ul>
  );
}

export function Gauge({ repayment, color = "var(--accent)", label }: { repayment: Repayment; color?: string; label?: string }) {
  return (
    <div className="gauge-big">
      <div className="gauge-head">
        <span>{label ?? "Repaid"}</span>
        <strong>
          {euros(repayment.repaid)} <span className="muted">/ {euros(repayment.cap)} cap</span>
        </strong>
      </div>
      <div className="gauge-track">
        <div className="gauge-bar" style={{ width: `${Math.round(repayment.progress * 100)}%`, background: color }} />
      </div>
      {repayment.capReached && <div className="small ok">Cap reached: split removed</div>}
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="stat" title={hint}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </div>
  );
}

export function Sparkline({ values, width = 120, height = 30 }: { values: number[]; width?: number; height?: number }) {
  if (values.length === 0) return null;
  const vs = values.length === 1 ? [0, values[0]!] : values;
  const max = Math.max(...vs, 1);
  const pts = vs.map((v, i) => `${(i / (vs.length - 1)) * width},${height - (v / max) * (height - 4) - 2}`);
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <polyline points={`0,${height} ${pts.join(" ")} ${width},${height}`} className="spark-fill" />
      <polyline points={pts.join(" ")} className="spark-line" />
    </svg>
  );
}
