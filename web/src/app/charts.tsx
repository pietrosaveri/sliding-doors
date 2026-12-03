import { useEffect, useRef, useState, type ReactNode } from "react";
import { eur, eurShort } from "./kit";
import "./charts.css";

/**
 * Small SVG charts for the platform pages: real axes, gridlines, a tooltip,
 * and a draw-in animation that starts when the enclosing `.reveal` gets `.in`
 * (see kit.css). Widths follow the container, so text never stretches.
 */

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

/** 0 → a round top value, in `count` steps of 1, 2, 2.5 or 5 × 10^n. */
export function niceTicks(max: number, count = 4): number[] {
  const top = max > 0 ? max : 1;
  const raw = top / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let v = 0; v <= Math.ceil(top / step) * step + step / 2; v += step) ticks.push(v);
  return ticks;
}

const PAD = { top: 20, right: 16, bottom: 34, left: 56 };

function Tooltip({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <div className="chart-tip" style={{ left: x, top: y }}>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- bars

export interface Bar {
  key: string;
  label: string;
  value: number;
  detail?: ReactNode;
}

/** Money per period. The last bar with a value is highlighted; empty periods keep their slot. */
export function BarChart({ bars, currency = "EUR", height = 260 }: { bars: Bar[]; currency?: string; height?: number }) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const ticks = niceTicks(Math.max(0, ...bars.map((b) => b.value)));
  const top = ticks[ticks.length - 1]!;
  const w = Math.max(0, width - PAD.left - PAD.right);
  const h = height - PAD.top - PAD.bottom;
  const slot = bars.length ? w / bars.length : 0;
  const bw = Math.min(56, slot * 0.62);
  const y = (v: number) => PAD.top + h - (v / top) * h;
  let lastWithValue = -1;
  bars.forEach((b, i) => b.value > 0 && (lastWithValue = i));

  return (
    <div className="chart" ref={ref} onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Revenue by month">
          {ticks.map((t) => (
            <g key={t}>
              <line className="chart-grid" x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
              <text className="chart-axis" x={PAD.left - 10} y={y(t)} dy="0.32em" textAnchor="end">
                {eurShort(t, currency)}
              </text>
            </g>
          ))}
          {bars.map((b, i) => {
            const x = PAD.left + slot * i + (slot - bw) / 2;
            const bh = Math.max(b.value > 0 ? 3 : 0, (b.value / top) * h);
            return (
              <g key={b.key} onMouseEnter={() => setHover(i)}>
                <rect className="chart-hit" x={PAD.left + slot * i} y={PAD.top} width={slot} height={h} />
                {b.value > 0 ? (
                  <rect
                    className={`chart-bar ${i === lastWithValue ? "now" : ""} ${hover === i ? "hover" : ""}`}
                    x={x}
                    y={y(0) - bh}
                    width={bw}
                    height={bh}
                    rx={Math.min(6, bw / 4)}
                    style={{ transitionDelay: `${0.25 + i * 0.04}s` }}
                  />
                ) : (
                  <line className="chart-empty" x1={x} x2={x + bw} y1={y(0) - 1} y2={y(0) - 1} />
                )}
                <text className={`chart-axis ${i === lastWithValue ? "strong" : ""}`} x={x + bw / 2} y={height - PAD.bottom + 20} textAnchor="middle">
                  {b.label}
                </text>
              </g>
            );
          })}
          <line className="chart-base" x1={PAD.left} x2={width - PAD.right} y1={y(0)} y2={y(0)} />
        </svg>
      )}
      {hover != null && bars[hover] && (
        <Tooltip x={PAD.left + slot * hover + slot / 2} y={y(bars[hover]!.value) - 10}>
          <b>{eur(bars[hover]!.value, currency)}</b>
          {bars[hover]!.detail}
        </Tooltip>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- lines

export interface Line {
  name: string;
  color: string;
  dashed?: boolean;
  points: { x: number; y: number }[];
}
export interface Marker {
  x: number;
  label: string;
  tone: "bad" | "info";
}

/** Values over months, with vertical markers (a twin closing) and a "now" line. */
export function LineChart({
  lines,
  markers = [],
  now,
  xMax,
  currency = "EUR",
  height = 320,
  xLabel = (m: number) => `M${m}`,
}: {
  lines: Line[];
  markers?: Marker[];
  now?: number;
  xMax: number;
  currency?: string;
  height?: number;
  xLabel?: (m: number) => string;
}) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ line: number; point: number } | null>(null);
  const pad = { ...PAD, top: 44, right: 28 };
  const ticks = niceTicks(Math.max(0, ...lines.flatMap((l) => l.points.map((p) => p.y))));
  const top = ticks[ticks.length - 1]!;
  const w = Math.max(0, width - pad.left - pad.right);
  const h = height - pad.top - pad.bottom;
  const x = (m: number) => pad.left + (m / xMax) * w;
  const y = (v: number) => pad.top + h - (v / top) * h;
  const step = xMax <= 12 ? 1 : xMax <= 24 ? 3 : 6;
  const xTicks: number[] = [];
  for (let m = 0; m <= xMax; m += step) xTicks.push(m);

  return (
    <div className="chart" ref={ref} onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Revenue over months">
          {ticks.map((t) => (
            <g key={t}>
              <line className="chart-grid" x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} />
              <text className="chart-axis" x={pad.left - 10} y={y(t)} dy="0.32em" textAnchor="end">
                {eurShort(t, currency)}
              </text>
            </g>
          ))}
          {xTicks.map((m) => (
            <text key={m} className="chart-axis" x={x(m)} y={height - pad.bottom + 20} textAnchor="middle">
              {xLabel(m)}
            </text>
          ))}
          <line className="chart-base" x1={pad.left} x2={width - pad.right} y1={y(0)} y2={y(0)} />
          {markers.map((mk, i) => (
            <g key={mk.label} className={`chart-marker tone-${mk.tone}`} style={{ transitionDelay: `${0.6 + i * 0.12}s` }}>
              <line x1={x(mk.x)} x2={x(mk.x)} y1={pad.top - 6 - (i % 2) * 16} y2={y(0)} />
              <text x={x(mk.x)} y={pad.top - 12 - (i % 2) * 16} textAnchor={x(mk.x) > width - 120 ? "end" : x(mk.x) < pad.left + 60 ? "start" : "middle"}>
                {mk.label}
              </text>
            </g>
          ))}
          {now != null && (
            <g className="chart-now">
              <line x1={x(now)} x2={x(now)} y1={pad.top} y2={y(0)} />
            </g>
          )}
          {lines.map((l, li) => {
            const d = l.points.map((p, i) => `${i ? "L" : "M"}${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join(" ");
            return (
              <g key={l.name}>
                {l.dashed ? (
                  <path className="chart-line-dash" d={d} stroke={l.color} style={{ transitionDelay: `${0.3 + li * 0.15}s` }} />
                ) : (
                  <path className="chart-line" d={d} pathLength={1} stroke={l.color} style={{ transitionDelay: `${0.3 + li * 0.15}s` }} />
                )}
                {l.points.map((p, pi) => (
                  <circle
                    key={pi}
                    className="chart-dot"
                    cx={x(p.x)}
                    cy={y(p.y)}
                    r={(hover?.line === li && hover.point === pi ? 2 : 0) + (l.points.length === 1 ? 7 : 4)}
                    fill={l.color}
                    style={{ transitionDelay: `${0.5 + li * 0.15 + pi * 0.08}s` }}
                    onMouseEnter={() => setHover({ line: li, point: pi })}
                  />
                ))}
              </g>
            );
          })}
        </svg>
      )}
      {hover && lines[hover.line]?.points[hover.point] && (
        <Tooltip x={x(lines[hover.line]!.points[hover.point]!.x)} y={y(lines[hover.line]!.points[hover.point]!.y) - 12}>
          <b>{eur(lines[hover.line]!.points[hover.point]!.y, currency)}</b>
          <span>
            {lines[hover.line]!.name} · {xLabel(lines[hover.line]!.points[hover.point]!.x)}
          </span>
        </Tooltip>
      )}
    </div>
  );
}

export function Legend({ items }: { items: { name: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="chart-legend">
      {items.map((i) => (
        <span key={i.name}>
          <i style={i.dashed ? { borderTop: `3px dashed ${i.color}` } : { background: i.color }} />
          {i.name}
        </span>
      ))}
    </div>
  );
}
