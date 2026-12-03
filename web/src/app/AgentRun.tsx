import { useEffect, useRef, useState } from "react";
import { AssetIcon } from "./AssetIcon";
import { call } from "./session";
import { LOCO_ONLY, TrainSide } from "./TrainSide";
import "./agents.css";

/**
 * The Scout run, shown between login and the train world. It first reads what
 * is already stored (GET /startups/:id): when every step's result is there, it
 * replays the steps quickly from that, with no job and no API calls. Only when
 * something is missing does it start the research job (minutes the first
 * time, live progress from GET /jobs/:id). Re-running on purpose is the
 * Research tab's "Fill missing steps".
 */
type StepStatus = "queued" | "running" | "done" | "skipped" | "failed";
interface Job {
  id: string;
  status: "queued" | "running" | "done" | "failed";
  steps: { name: string; status: StepStatus; detail: string | null; error: string | null }[];
  error: string | null;
}

const agentAssets = {
  Scout: { model: "props", name: "milestone_flag", from: [0, 0.5, 7] },
  Curves: { model: "tracks", name: "track_curve_left", from: [1, 8, 3] },
  Market: { model: "props", name: "coin", from: [0, 0, 7] },
} satisfies Record<string, React.ComponentProps<typeof AssetIcon>>;

export const STEPS: Record<string, { agent: keyof typeof agentAssets; title: string; tool: string }> = {
  twins: { agent: "Scout", title: "Finding startups that tried your idea", tool: "Keenable search · Claude" },
  killers: { agent: "Scout", title: "Reading why they stopped", tool: "Keenable search · Claude" },
  why_now: { agent: "Scout", title: "Checking if those causes are still around", tool: "The web then vs now" },
  history: { agent: "Scout", title: "Travelling back through their websites", tool: "Keenable Time Machine" },
  curves: { agent: "Curves", title: "Laying their tracks", tool: "From their history" },
  twin_investors: { agent: "Market", title: "Finding who funded them", tool: "Keenable SELECT" },
};
const ORDER = Object.keys(STEPS);
/** Where each step's result lives in GET /startups/:id `research`. Market (SELECT) is optional: without a key it never fills. */
const STORED: Record<string, string | null> = { twins: "twins", killers: "killers", why_now: "whyNow", history: "history", curves: "curves", twin_investors: null };
const REPLAY_MS = 750;
/** A run that finishes this fast had everything cached. */
const QUICK_MS = 3500;

export function AgentRun({ startupId, onDone }: { startupId: string; onDone: () => void }) {
  const [rows, setRows] = useState<{ name: string; status: StepStatus; detail: string | null }[]>(ORDER.map((name) => ({ name, status: "queued", detail: null })));
  const [cached, setCached] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const alive = useRef(true);
  const linear = useRef<{ start: number; duration: number } | null>(null);

  useEffect(() => {
    alive.current = true;
    (async () => {
      try {
        // Everything already stored: show it, start nothing.
        const stored = await call<{ research: Record<string, unknown> }>(`/startups/${startupId}`).then((s) => s.research).catch(() => null);
        if (stored && ORDER.every((n) => STORED[n] === null || stored[STORED[n]!] != null)) {
          setCached(true);
          await replay(ORDER);
          if (alive.current) setFinished(true);
          return;
        }
        const started = Date.now();
        const { job } = await call<{ jobId: string; job: Job }>(`/startups/${startupId}/research/run`, { body: {} });
        // Cached steps are skipped in the background within a second or two: watch closely at first.
        let last = job;
        while (Date.now() - started < QUICK_MS && last.status !== "done" && last.status !== "failed") {
          await sleep(300);
          last = await call<Job>(`/jobs/${job.id}`);
        }
        if (last.status === "done") {
          setCached(true);
          await replay(last.steps.map((s) => s.name));
        } else {
          await follow(job.id);
        }
        if (alive.current) setFinished(true);
      } catch (e) {
        if (alive.current) setError((e as Error).message);
      }
    })();
    return () => void (alive.current = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startupId]);

  async function replay(names: string[]) {
    const steps = ORDER.filter((n) => names.includes(n));
    setRows(steps.map((name) => ({ name, status: "queued", detail: null })));
    linear.current = { start: performance.now(), duration: steps.length * REPLAY_MS };
    for (let i = 0; i < steps.length; i++) {
      if (!alive.current) return;
      setRows((r) => r.map((x, j) => ({ ...x, status: j < i ? "done" : j === i ? "running" : "queued" })));
      await sleep(REPLAY_MS);
    }
    setRows((r) => r.map((x) => ({ ...x, status: "done", detail: "Ready" })));
  }

  async function follow(jobId: string) {
    for (;;) {
      if (!alive.current) return;
      const job = await call<Job>(`/jobs/${jobId}`);
      setRows(ORDER.filter((n) => job.steps.some((s) => s.name === n)).map((n) => {
        const s = job.steps.find((x) => x.name === n)!;
        return { name: n, status: s.status, detail: s.error ?? s.detail };
      }));
      if (job.status === "done") return;
      if (job.status === "failed") throw new Error(job.error ?? "The research run failed");
      await sleep(1500);
    }
  }

  // Live run: a running step creeps forward while it works (up to 90% of its share), so the train
  // never stands still; replay: the bar follows the clock (see `linear`).
  const runningSince = useRef(new Map<string, number>());
  for (const r of rows) if (r.status === "running" && !runningSince.current.has(r.name)) runningSince.current.set(r.name, performance.now());
  const creep = (name: string) => Math.min(0.9, (performance.now() - (runningSince.current.get(name) ?? performance.now())) / 60_000 + 0.15);
  const done = rows.reduce((n, r) => n + (r.status === "done" || r.status === "skipped" ? 1 : r.status === "running" ? creep(r.name) : 0), 0);
  const progress = finished ? 1 : rows.length ? done / rows.length : 0;
  const track = useGlide(progress, linear, finished);

  return (
    <div className="sd agents">
      <div className="agents-card">
        <span className="badge">{cached ? "Your research is ready" : "First run · this takes a few minutes"}</span>
        <h1 className="display-lg">{finished ? "All aboard." : "Your agents are on it."}</h1>
        <p className="body-lg">{finished ? "Follow the tracks to explore the startups that came before yours." : "Your agents are searching current and archived sources for startups that tried your idea."}</p>

        <div className="agents-track" ref={track} aria-label={`${Math.round(progress * 100)}% done`}>
          <div className="agents-rail" />
          <div className="agents-fill" />
          <div className="agents-train">
            <TrainSide cars={LOCO_ONLY} rails={false} className="agents-train-canvas" />
          </div>
        </div>

        <ol className="agents-steps">
          {rows.map((r) => {
            const s = STEPS[r.name]!;
            return (
              <li key={r.name} className={`step step-${r.status}`}>
                <AssetIcon {...agentAssets[s.agent]} className="step-asset" />
                <b className="step-agent">{s.agent} Agent</b>
                <div className="step-copy">
                  <span>{s.title}</span>
                  {r.detail && r.detail !== "Ready" && r.status !== "queued" && <small>{r.detail}</small>}
                </div>
                <span className="step-status" title={s.tool}>
                  <i className="step-dot" aria-hidden="true" />
                  {r.status === "done" || r.status === "skipped" ? "Ready" : r.status}
                </span>
              </li>
            );
          })}
        </ol>

        {error && <p className="auth-error">{error}</p>}
        <div className="agents-actions">
          <button className="btn btn-primary" disabled={!finished && !error} onClick={onDone}>
            {error ? "Continue with what's ready" : "Show me the tracks"}
          </button>
        </div>
      </div>
    </div>
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Drives the bar every frame through a CSS variable (--p, 0–1).
 * - Replay (`linear` set): position = elapsed / duration, a steady run with no stops.
 * - Live run: moves towards the target at a steady minimum speed, faster when far behind.
 * - Finished: lands exactly on 1 (bar full, train at the end).
 */
function useGlide(target: number, linear: React.RefObject<{ start: number; duration: number } | null>, finished: boolean) {
  const el = useRef<HTMLDivElement>(null);
  const goal = useRef(target);
  goal.current = finished ? 1 : target;
  useEffect(() => {
    let shown = 0;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const lin = linear.current;
      if (lin) {
        shown = Math.min(1, Math.max(shown, (now - lin.start) / lin.duration));
      } else {
        const gap = goal.current - shown;
        const step = Math.max(0.08 * dt, Math.abs(gap) * 1.5 * dt);
        shown = gap > 0 ? Math.min(goal.current, shown + step) : shown;
      }
      el.current?.style.setProperty("--p", shown.toFixed(4));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [linear]);
  return el;
}
