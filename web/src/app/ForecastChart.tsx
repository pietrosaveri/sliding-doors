import { useEffect, useRef, useState } from "react";
import { eur, eurShort } from "./kit";
import type { RevenueForecast } from "./types";

/**
 * The 12-month forecast: every twin's path from our size today (thin lines),
 * the 10–90% range they span (shaded) and the median (bold), on a log scale so
 * a €1K start and an €80K outlier both stay readable. Lines draw in and the
 * range fills once the section is revealed (`.reveal.in`, kit.css).
 */
export function ForecastChart({ f, height = 360 }: { f: RevenueForecast; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const level = f.ourLevel ?? 0;
  const H = f.bands.length;
  const pad = { top: 16, right: 120, bottom: 34, left: 60 };
  const w = Math.max(0, width - pad.left - pad.right);
  const h = height - pad.top - pad.bottom;

  // Log scale between powers of ten around the data (zero sits on the floor).
  const values = [level, ...f.bands.flatMap((b) => [b.p10, b.p90]), ...f.analogs.flatMap((a) => a.path)].filter((v) => v > 0);
  const lo = 10 ** Math.floor(Math.log10(Math.min(...values) / 1.5));
  const hi = 10 ** Math.ceil(Math.log10(Math.max(...values)));
  const x = (m: number) => pad.left + (m / H) * w;
  const y = (v: number) => pad.top + h - ((Math.log10(Math.max(lo, v)) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo))) * h;
  const ticks: number[] = [];
  for (let v = lo; v <= hi * 1.001; v *= 10) ticks.push(v);

  const month = (k: number) => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() + k);
    const m = d.toLocaleDateString("en-GB", { month: "short" });
    return k === 0 ? "Now" : d.getMonth() === 0 ? `${m} ’${String(d.getFullYear()).slice(2)}` : m;
  };

  const band = f.bands.length
    ? [`M${x(0)},${y(level)}`, ...f.bands.map((b) => `L${x(b.monthsAhead)},${y(b.p90)}`), ...[...f.bands].reverse().map((b) => `L${x(b.monthsAhead)},${y(b.p10)}`), `L${x(0)},${y(level)}Z`].join(" ")
    : "";
  const median = [`M${x(0)},${y(level)}`, ...f.bands.map((b) => `L${x(b.monthsAhead)},${y(b.p50)}`)].join(" ");
  const pathOf = (p: number[], closes: number | null) => {
    const end = closes ?? p.length;
    return [`M${x(0)},${y(level)}`, ...p.slice(0, end).map((v, i) => `L${x(i + 1)},${y(v)}`)].join(" ");
  };
  const last = f.bands[H - 1];
  const hb = hover != null && hover > 0 ? f.bands[hover - 1] : null;

  return (
    <div className="chart fc" ref={ref} onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Revenue forecast for the next 12 months">
          {ticks.map((t) => (
            <g key={t}>
              <line className="chart-grid" x1={pad.left} x2={pad.left + w} y1={y(t)} y2={y(t)} />
              <text className="chart-axis" x={pad.left - 10} y={y(t)} dy="0.32em" textAnchor="end">
                {eurShort(t)}
              </text>
            </g>
          ))}
          {Array.from({ length: H + 1 }, (_, k) => k)
            .filter((k) => k % 2 === 0 || H <= 6)
            .map((k) => (
              <text key={k} className={`chart-axis ${k === 0 ? "strong" : ""}`} x={x(k)} y={height - pad.bottom + 20} textAnchor="middle">
                {month(k)}
              </text>
            ))}
          <line className="chart-base" x1={pad.left} x2={pad.left + w} y1={pad.top + h} y2={pad.top + h} />

          <path className="fc-band" d={band} />
          {f.analogs.map((a, i) => (
            <g key={a.twin}>
              <path className={`fc-twin ${a.closesAfter != null ? "closed" : ""}`} d={pathOf(a.path, a.closesAfter)} pathLength={1} style={{ opacity: 0.25 + Math.min(0.55, a.weight * 2.5), transitionDelay: `${0.2 + i * 0.05}s` }} />
              {a.closesAfter != null && (
                <text className="fc-cross" x={x(a.closesAfter)} y={y(a.path[a.closesAfter - 1] ?? lo)} dy="0.35em" textAnchor="middle">
                  ✕
                </text>
              )}
            </g>
          ))}
          <path className="fc-median chart-line" d={median} pathLength={1} />
          {last && (
            <g className="fc-labels">
              <text x={x(H) + 10} y={y(last.p90)} dy="0.32em">
                High {eurShort(last.p90)}
              </text>
              <text className="strong" x={x(H) + 10} y={y(last.p50)} dy="0.32em">
                Likely {eurShort(last.p50)}
              </text>
              <text x={x(H) + 10} y={Math.max(y(last.p10), y(last.p50) + 18)} dy="0.32em">
                Low {last.p10 > 0 ? eurShort(last.p10) : "€0"}
              </text>
            </g>
          )}
          <circle className="fc-you" cx={x(0)} cy={y(level)} r={7} />

          {hover != null && <line className="fc-cursor" x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + h} />}
          {Array.from({ length: H + 1 }, (_, k) => (
            <rect key={k} className="chart-hit" x={x(k) - w / H / 2} y={pad.top} width={w / H} height={h} onMouseEnter={() => setHover(k)} />
          ))}
        </svg>
      )}
      {hover != null && (
        <div className="chart-tip" style={{ left: x(hover), top: pad.top + 8, transform: "translate(-50%, 0)" }}>
          <b>{hover === 0 ? `Today · ${eur(level)} a month` : `${month(hover)} · likely ${eur(Math.round(hb!.p50 / 100) * 100)}`}</b>
          {hb && (
            <span>
              Range {eur(Math.round(hb.p10 / 100) * 100)} – {eur(Math.round(hb.p90 / 100) * 100)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
