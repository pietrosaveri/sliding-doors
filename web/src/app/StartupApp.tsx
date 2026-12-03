import { useEffect, useMemo, useRef, useState } from "react";
import { loadStory, type StoryData } from "../story/data";
import { buildNetwork } from "../story/layout";
import { StoryView } from "../story/StoryView";
import { AgentRun } from "./AgentRun";
import { Conductor, speak, useScene } from "./Conductor";
import { useDoors } from "./Doors";
import { Deals } from "./founder/Deals";
import { Investors } from "./founder/Investors";
import { Launch } from "./founder/Launch";
import { Research } from "./founder/Research";
import { Traction } from "./founder/Traction";
import { Watch } from "./founder/Watch";
import { eur, Toasts, useEventStream, useLive, useToasts, type LiveEvent } from "./kit";
import { call, go, useSession, type Session } from "./session";
import "./shell.css";

export const FOUNDER_TABS = [
  { id: "story", label: "Story" },
  { id: "research", label: "Research" },
  { id: "launch", label: "Launch" },
  { id: "traction", label: "Traction" },
  { id: "investors", label: "Investors" },
  { id: "deals", label: "Deals" },
  { id: "watch", label: "Watch" },
] as const;
type Tab = (typeof FOUNDER_TABS)[number]["id"];

/** Events the Conductor narrates (POST /voice/narrate gives the line). */
const NARRATED = new Set(["sale", "threshold_crossed", "intro_requested", "matched", "intro_declined", "deal_opened", "tranche_unlocked", "split_started", "split_payout", "deal_repaid", "killer_signal", "store_launched", "research_done", "capital_confirmed"]);

/** The founder's side: agents first (after login), then the platform, with the 3D story as its first tab. */
export function StartupApp({ session, withAgents, tab }: { session: Session; withAgents: boolean; tab: string }) {
  const [stage, setStage] = useState<"agents" | "world">(withAgents ? "agents" : "world");
  const active: Tab = (FOUNDER_TABS.find((t) => t.id === tab)?.id ?? "story") as Tab;

  useEventStream((e) => void narrate(e));

  if (stage === "agents")
    return (
      <AgentRun
        startupId={session.id}
        onDone={() => {
          history.replaceState(null, "", "#/app/story");
          setStage("world");
        }}
      />
    );

  return (
    <div className="sd shell">
      <TopBar session={session} active={active} />
      {active === "story" && <StoryTab id={session.id} />}
      {active === "research" && <Research id={session.id} />}
      {active === "launch" && <Launch id={session.id} />}
      {active === "traction" && <Traction id={session.id} />}
      {active === "investors" && <Investors id={session.id} />}
      {active === "deals" && <Deals id={session.id} />}
      {active === "watch" && <Watch id={session.id} />}
      <Conductor startupId={session.id} />
      <Toasts />
    </div>
  );
}

/** A live event: the Conductor's line if it has one, otherwise a short label. */
async function narrate(e: LiveEvent) {
  const push = useToasts.getState().push;
  if (NARRATED.has(e.type)) {
    // 204 = this event gets no line: fall through to the short label.
    const line = await call<{ say: string } | null>("/voice/narrate", { body: { eventId: e.id } }).catch(() => null);
    if (line?.say) {
      push({ title: line.say, tone: e.type === "sale" ? "sale" : "info" });
      speak(line.say);
      return;
    }
  }
  const simple: Record<string, string> = {
    sale: `Sale ${eur(Number(e.payload.amount ?? 0))}`,
    invite_sent: "Invitation sent",
    invite_declined: "Invitation declined",
    ticket_returned: "A ticket came back: no answer in time",
    tickets_earned: "You earned a ticket with your sales",
    credits_granted: `${e.payload.credits ?? ""} credits added`,
    plan_changed: `Plan: ${String(e.payload.plan ?? "")}`,
    new_fund: `New fund: ${String(e.payload.fund ?? "")}`,
    demo_sale_failed: "The test sale didn't go through",
  };
  if (simple[e.type]) push({ title: simple[e.type]!, tone: e.type === "sale" ? "sale" : "info" });
}

/** The 3D story for this founder, loaded once. */
function StoryTab({ id }: { id: string }) {
  const [data, setData] = useState<StoryData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const version = useLive((s) => s.version);
  const loaded = useRef(false);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  useEffect(() => {
    // Reload on live events, but keep the scene in place (no reset to the top).
    loadStory(id).then(
      (d) => {
        setData(d);
        loaded.current = true;
      },
      (e: Error) => setError(e.message),
    );
  }, [id, version]);
  const net = useMemo(
    () => data && buildNetwork({ curves: data.curves, ourMonth: data.compare?.ourMonth ?? 0, closestTwin: data.compare?.closestTwin ?? null, growthPct: data.growthPct, whyNow: data.whyNow }),
    [data],
  );
  if (error) return <p className="shell-error">{error}</p>;
  return data && net ? <StoryView data={data} net={net} /> : <div className="shell-loading">Laying the tracks…</div>;
}

function TopBar({ session, active }: { session: Session; active: Tab }) {
  const n = useScene((s) => s.n);
  // A Conductor scene command needs the story: bring it up.
  useEffect(() => {
    if (n > 0 && active !== "story") go("#/app/story");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n]);
  return (
    <header className="topbar">
      <a href="#/app/story" className="topbar-logo">
        <img src="/images/logo.svg" alt="Sliding Doors" />
      </a>
      <nav className="tabs" aria-label="Sections">
        {FOUNDER_TABS.map((t) => (
          <a key={t.id} className={`tab ${active === t.id ? "on" : ""}`} href={`#/app/${t.id}`}>
            {t.label}
          </a>
        ))}
      </nav>
      <Profile session={session} />
    </header>
  );
}

export function Profile({ session }: { session: Session }) {
  const [open, setOpen] = useState(false);
  const signOut = useSession((s) => s.signOut);
  const through = useDoors((s) => s.through);
  const ref = useRef<HTMLDivElement>(null);
  const founder = session.role === "startup";
  const { data } = useProfile(session);
  useEffect(() => {
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []);
  const initials = session.name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <div className="profile" ref={ref}>
      <button className={`avatar ${founder ? "" : "avatar-investor"}`} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Profile">
        {initials}
      </button>
      {open && (
        <div className="profile-menu">
          <div className="profile-head">
            <span className={`avatar big ${founder ? "" : "avatar-investor"}`}>{initials}</span>
            <div>
              <b>{session.name}</b>
              <span>{data?.line ?? (founder ? "Startup" : "Investor")}</span>
            </div>
          </div>
          {data?.quote && <p className="profile-line">“{data.quote}”</p>}
          {data?.facts && (
            <dl className="profile-facts">
              {data.facts.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="profile-demo">
            <span className="muted">Demo tools</span>
            <button className="chip" onClick={() => void call("/demo/reset", { body: {} }).then(() => useLive.setState((s) => ({ version: s.version + 1 })))}>
              Reset deals and tickets
            </button>
            {founder && (
              <button className="chip" onClick={() => void call("/demo/expire-tickets", { body: {} }).then(() => useLive.setState((s) => ({ version: s.version + 1 })))}>
                Return unanswered tickets now
              </button>
            )}
          </div>
          <button
            className="btn btn-soft btn-sm"
            onClick={() =>
              through(
                "Next stop: home",
                () => {
                  signOut();
                  go("#/");
                },
                founder ? "startup" : "investor",
              )
            }
          >
            Log out
          </button>
        </div>
      )}
    </div>
  );
}

function useProfile(session: Session) {
  const [data, setData] = useState<{ line: string; quote?: string; facts: [string, string][] } | null>(null);
  useEffect(() => {
    if (session.role === "startup") {
      call<{ sector: string; country: string; oneLiner: string | null; codename: string; traction: { mrr: number } | null }>(`/startups/${session.id}`)
        .then((s) =>
          setData({
            line: `${s.sector} · ${s.country}`,
            quote: s.oneLiner ?? undefined,
            facts: [
              ["Public name for investors", s.codename],
              ["Verified revenue", s.traction ? `${eur(s.traction.mrr)} MRR on CREEM` : "No sales yet"],
            ],
          }),
        )
        .catch(() => setData(null));
    } else {
      call<{ thesis: { sectors?: string[]; countries?: string[] } }[] & { id: string }[]>("/investors")
        .then((list) => {
          const me = (list as unknown as { id: string; thesis: { sectors?: string[]; countries?: string[] } }[]).find((i) => i.id === session.id);
          setData({ line: "Investor", facts: [["Thesis", [...(me?.thesis.sectors ?? []), ...(me?.thesis.countries ?? [])].join(", ") || "Any startup"]] });
        })
        .catch(() => setData(null));
    }
  }, [session]);
  return { data };
}
