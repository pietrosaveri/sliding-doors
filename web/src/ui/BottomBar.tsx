import { useEffect, useRef, useState } from "react";
import { describeEvent } from "../lib/events";
import { timeAgo } from "../lib/format";
import { yearRange } from "../scene/Ghosts";
import { CURRENT_YEAR, useResearch, useStore } from "../state/store";

export function BottomBar() {
  const view = useStore((s) => s.view);
  return (
    <footer className="bottombar">
      {view === "founder" && <TimeSlider />}
      <EventFeed />
    </footer>
  );
}

function TimeSlider() {
  const { research, sample } = useResearch();
  const year = useStore((s) => s.year);
  const set = useStore((s) => s.set);
  const twins = research?.twins ?? null;
  const [y0, y1] = yearRange(twins);
  const [playing, setPlaying] = useState(false);
  const raf = useRef(0);
  const disabled = !twins?.length;

  useEffect(() => {
    if (!playing) return;
    const start = performance.now();
    const from = y0;
    const dur = 9000;
    const tick = () => {
      const k = Math.min(1, (performance.now() - start) / dur);
      set({ year: from + (y1 - from) * k });
      if (k < 1) raf.current = requestAnimationFrame(tick);
      else setPlaying(false);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [playing, y0, y1, set]);

  return (
    <div className={`timeslider card ${disabled ? "disabled" : ""}`}>
      <button className="play" disabled={disabled} onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause" : "Play history"}>
        {playing ? "❚❚" : "▶"}
      </button>
      <div className="ts-main">
        <div className="ts-head">
          <span>Twins' timeline{sample ? " · sample" : ""}</span>
          <strong>{disabled ? "No twins yet" : Math.floor(year) >= CURRENT_YEAR ? "Today" : Math.floor(year)}</strong>
        </div>
        <input
          type="range"
          min={y0}
          max={y1}
          step={0.01}
          value={Math.min(y1, Math.max(y0, year))}
          disabled={disabled}
          onChange={(e) => {
            setPlaying(false);
            set({ year: Number(e.target.value) });
          }}
        />
        <div className="ts-ticks">
          {Array.from({ length: y1 - y0 + 1 }, (_, i) => (
            <span key={i}>{String(y0 + i).slice(2)}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

const TONE_ICON: Record<string, string> = { sale: "€", alert: "!", match: "♥", deal: "⇄", info: "•", warn: "▲" };

function EventFeed() {
  const events = useStore((s) => s.events);
  const investors = useStore((s) => s.investors);
  const startups = useStore((s) => s.startups);
  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force((n) => n + 1), 15000);
    return () => clearInterval(id);
  }, []);
  const recent = events.filter((e) => e.type !== "traction_updated").slice(-12).reverse();
  return (
    <div className="feed card">
      <div className="feed-title">Live</div>
      <ol className="feed-list">
        {recent.length === 0 && <li className="muted small">Waiting for events…</li>}
        {recent.map((e) => {
          const d = describeEvent(e, { investors, startups });
          return (
            <li key={e.id} className={`ev tone-${d.tone}`}>
              <span className="ev-icon">{TONE_ICON[d.tone]}</span>
              <span className="ev-text">
                <strong>{d.title}</strong>
                {d.detail && <span>{d.detail}</span>}
              </span>
              <span className="ev-time">{timeAgo(e.createdAt)}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
