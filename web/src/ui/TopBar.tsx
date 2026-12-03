import { investorColor } from "../lib/palette";
import { useResearch, useStore, type View } from "../state/store";

/** Placeholder until the product has a name. */
export const WORDMARK = "Working title";

export function TopBar() {
  const view = useStore((s) => s.view);
  const investors = useStore((s) => s.investors);
  const investorId = useStore((s) => s.investorId);
  const startups = useStore((s) => s.startups);
  const startupId = useStore((s) => s.startupId);
  const connected = useStore((s) => s.connected);
  const set = useStore((s) => s.set);
  const { sample } = useResearch();
  const fixtureEnabled = useStore((s) => s.fixtureEnabled);
  const idx = investors.findIndex((i) => i.id === investorId);

  const setView = (v: View) => set({ view: v, selection: null });

  return (
    <header className="topbar">
      <div className="brand">
        <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden>
          <rect x="3" y="4" width="20" height="14" rx="4" fill="var(--accent)" />
          <rect x="6" y="7" width="14" height="5" rx="1.5" fill="#f2ecdc" />
          <circle cx="8.5" cy="21" r="2.5" fill="#2b3440" />
          <circle cx="17.5" cy="21" r="2.5" fill="#2b3440" />
        </svg>
        <span className="wordmark">{WORDMARK}</span>
      </div>

      <div className="seg" role="tablist">
        {(["founder", "investor"] as const).map((v) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? "on" : ""} onClick={() => setView(v)}>
            {v === "founder" ? "Founder" : "Investor"}
          </button>
        ))}
      </div>

      {view === "founder" && startups.length > 1 && (
        <label className="picker">
          <span>Startup</span>
          <select value={startupId ?? ""} onChange={(e) => set({ startupId: e.target.value, selection: null, detail: null })}>
            {startups.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="picker">
        <span className="dot" style={{ background: idx >= 0 ? investorColor(idx) : "#999" }} />
        <span>{view === "founder" ? "Seen by" : "Investor"}</span>
        <select value={investorId ?? ""} onChange={(e) => set({ investorId: e.target.value })}>
          {investors.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </select>
      </label>

      <div className="spacer" />
      {fixtureEnabled && <span className={`sample-badge ${sample ? "" : "loading"}`}>Sample data: twins, killers, why-now</span>}
      <span className={`live ${connected ? "on" : ""}`}>
        <span className="live-dot" />
        {connected ? "Live" : "Offline"}
      </span>
    </header>
  );
}
