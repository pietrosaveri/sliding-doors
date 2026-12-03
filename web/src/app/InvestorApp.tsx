import { useEffect, useMemo, useState } from "react";
import { loadStory, type StoryData } from "../story/data";
import { buildNetwork } from "../story/layout";
import { StoryView } from "../story/StoryView";
import { WalletStrip } from "./founder/Investors";
import { Action, Empty, ErrorNote, eur, fmtDate, Loading, Page, pct, Pill, Quote, Section, Stat, Toasts, useEventStream, useLoad, useToasts, type PillTone } from "./kit";
import { call, go, type Session } from "./session";
import { Profile } from "./StartupApp";
import { TicketCard } from "./TicketCard";
import type { FeedItem, Investor, NewFund, Position, RealDeals, Ticket, Wallet } from "./types";
import { nextFare, reasonText, thesisChips } from "./wallet";
import "./shell.css";

const TABS = [
  { id: "flow", label: "Deal flow" },
  { id: "tickets", label: "Tickets" },
  { id: "portfolio", label: "Portfolio" },
  { id: "market", label: "Market" },
  { id: "wallet", label: "Wallet & API" },
  { id: "thesis", label: "Thesis" },
] as const;

const LABELS: Record<string, string> = {
  threshold_crossed: "A startup just crossed your bar",
  invite_sent: "A startup invited you on board",
  matched: "Match: you're on board",
  intro_declined: "Your intro was declined",
  ticket_returned: "A ticket came back: no answer in time",
  deal_opened: "Deal opened: the CREEM split is live",
  tranche_unlocked: "A milestone was reached: a tranche unlocked",
  split_started: "The CREEM split is live: payouts begin",
  split_payout: "Payout from a sale (estimated)",
  deal_repaid: "Cap reached: deal repaid",
  credits_granted: "Credits added",
  plan_changed: "Plan changed",
  real_deals_ready: "Your fund's deals are ready",
  new_fund: "New fund spotted",
};

/** The investor's side: verified deal flow, tickets, positions, market intelligence, wallet and agent API. */
export function InvestorApp({ session, tab, sub }: { session: Session; withAgents: boolean; tab: string; sub: string }) {
  useEventStream((e) => LABELS[e.type] && useToasts.getState().push({ title: LABELS[e.type]! }));
  const active = TABS.find((t) => t.id === tab)?.id ?? (tab === "startup" ? "startup" : "flow");
  return (
    <div className="sd shell">
      <header className="topbar">
        <a href="#/app/flow" className="topbar-logo">
          <img src="/images/logo.svg" alt="Sliding Doors" />
        </a>
        <nav className="tabs" aria-label="Sections">
          {TABS.map((t) => (
            <a key={t.id} className={`tab ${active === t.id ? "on" : ""}`} href={`#/app/${t.id}`}>
              {t.label}
            </a>
          ))}
        </nav>
        <Profile session={session} />
      </header>
      {active === "flow" && <Flow id={session.id} />}
      {active === "tickets" && <Tickets id={session.id} />}
      {active === "portfolio" && <Portfolio id={session.id} />}
      {active === "market" && <Market id={session.id} name={session.name} />}
      {active === "wallet" && <WalletApi id={session.id} />}
      {active === "thesis" && <ThesisEdit id={session.id} />}
      {active === "startup" && sub && <StartupStory startupId={sub} />}
      <Toasts />
    </div>
  );
}

const STATUS: Record<string, { label: string; tone: PillTone }> = {
  none: { label: "Watching", tone: "neutral" },
  alerted: { label: "Crossed your bar", tone: "info" },
  intro_requested: { label: "Ticket open", tone: "warn" },
  matched: { label: "On board", tone: "good" },
  declined: { label: "Declined", tone: "bad" },
};

function Flow({ id }: { id: string }) {
  const { data: feed, error } = useLoad<FeedItem[]>(`/investors/${id}/feed`);
  const { data: wallet } = useLoad<Wallet>(`/investors/${id}/wallet`);
  if (error) return <ErrorNote error={error} />;
  return (
    <Page title="Deal flow" lead="Startups whose revenue, verified sale by sale on CREEM, matches your thesis. Anonymous until both sides say yes.">
      {!feed ? (
        <Loading />
      ) : !feed.length ? (
        <Empty>No startup matches your thesis yet. You'll get an alert the day one crosses your bar.</Empty>
      ) : (
        <div className="grid grid-wide">
          {feed.map((f) => {
            const p = f.profile;
            const t = p.traction;
            const open = f.ticket?.status === "requested" ? f.ticket : null;
            return (
              <article key={p.startupId} className="tile">
                <div className="tile-row">
                  <h3 className="grow">{p.name ?? p.codename}</h3>
                  <Pill tone={STATUS[f.status]!.tone}>{STATUS[f.status]!.label}</Pill>
                </div>
                <span className="muted">
                  {p.sector} · {p.country} {p.name ? `· ${p.codename}` : "· name hidden until you're on board"}
                </span>
                {t && (
                  <div className="stats">
                    <Stat label="MRR" value={eur(t.mrr)} hint="Verified by CREEM" />
                    <Stat label="Growth" value={pct(t.growthPct)} />
                    <Stat label="Churn" value={t.churnPct == null ? "–" : `${t.churnPct.toFixed(1)}%`} />
                    <Stat label="Subscribers" value={t.activeSubscriptions} />
                  </div>
                )}
                <ul className="checks">
                  {f.check.reasons.map((r) => (
                    <li key={r.rule} className={r.ok ? "ok" : "no"}>
                      <span>{r.ok ? "✓" : "✕"}</span> {reasonText(r.rule, r.detail)}
                    </li>
                  ))}
                </ul>
                <div className="tile-row">
                  {open?.direction === "startup_to_investor" ? (
                    <>
                      <span className="muted grow">They invited you · answer by {fmtDate(open.expiresAt)}</span>
                      <Action small kind="dark" run={() => call(`/investors/${id}/invite/respond`, { body: { startupId: p.startupId, accept: true } })}>
                        Board
                      </Action>
                      <Action small run={() => call(`/investors/${id}/invite/respond`, { body: { startupId: p.startupId, accept: false } })}>
                        Decline
                      </Action>
                    </>
                  ) : open ? (
                    <span className="muted">Ticket sent · they answer by {fmtDate(open.expiresAt)}</span>
                  ) : f.status === "matched" ? (
                    <button className="btn btn-dark btn-sm" onClick={() => go(`#/app/startup/${p.startupId}`)}>
                      Open their story
                    </button>
                  ) : f.check.matches ? (
                    <>
                      <Action small kind="dark" run={() => call(`/investors/${id}/intro`, { body: { startupId: p.startupId } })}>
                        Request an intro
                      </Action>
                      {wallet && <span className="muted">Uses {nextFare(wallet, false)}</span>}
                    </>
                  ) : (
                    <span className="muted">Doesn't meet your thesis yet.</span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </Page>
  );
}

function Tickets({ id }: { id: string }) {
  const { data: tickets, error } = useLoad<Ticket[]>(`/investors/${id}/tickets`);
  const { data: feed } = useLoad<FeedItem[]>(`/investors/${id}/feed`);
  const { data: investors } = useLoad<Investor[]>("/investors");
  const me = investors?.find((i) => i.id === id)?.name ?? "You";
  const nameOf = (startupId: string, codename?: string) => feed?.find((f) => f.profile.startupId === startupId)?.profile.name ?? codename ?? "Startup";
  return (
    <Page title="Tickets" lead="Each ticket buys an answer within 7 days. A no keeps the fare spent; silence gives it back.">
      {error ? (
        <ErrorNote error={error} />
      ) : !tickets ? (
        <Loading />
      ) : !tickets.length ? (
        <Empty>No tickets yet. Request an intro from your deal flow.</Empty>
      ) : (
        <div className="tickets">
          {tickets.map((t) => (
            <TicketCard key={t.id} ticket={t} startupName={nameOf(t.startupId, t.codename)} investorName={me} />
          ))}
        </div>
      )}
    </Page>
  );
}

function Portfolio({ id }: { id: string }) {
  const { data, error } = useLoad<Position[]>(`/investors/${id}/deals`);
  return (
    <Page title="Portfolio" lead="Your share of each startup's sales, repaid through a CREEM split until your cap. Payouts are estimated from recorded sales.">
      {error ? (
        <ErrorNote error={error} />
      ) : !data ? (
        <Loading />
      ) : !data.length ? (
        <Empty>No positions yet.</Empty>
      ) : (
        <div className="grid grid-wide">
          {data.map((d) => (
            <article key={d.dealId} className="tile">
              <div className="tile-row">
                <h3 className="grow">{d.name ?? d.codename}</h3>
                <Pill tone={d.status === "active" ? "info" : d.status === "repaid" ? "good" : "bad"}>{d.status === "split_missing" ? "Split missing" : d.status}</Pill>
              </div>
              <div className="stats">
                <Stat label="Invested" value={eur(d.invested)} hint={d.capital === "confirmed" ? "Confirmed by the founder" : "Pledged"} />
                <Stat label="Share of sales" value={`${d.sharePct}%`} />
                <Stat label="Received" value={eur(d.received)} hint={`Estimated · cap ${eur(d.cap)}`} />
              </div>
              <div className="progress">
                <span style={{ width: `${Math.max(0.5, d.progress * 100)}%` }} />
              </div>
            </article>
          ))}
        </div>
      )}
    </Page>
  );
}

function Market({ id, name }: { id: string; name: string }) {
  const { data: deals } = useLoad<RealDeals>(`/investors/${id}/real-deals`);
  const { data: funds } = useLoad<NewFund[]>("/funds/new");
  return (
    <Page title="Market" lead="What your fund actually invests in, read from funding news, and new funds as they launch.">
      <Section
        title={`${name}: stated vs actual`}
        note={deals?.focus?.drift ?? (deals?.status === "idle" ? "Not read yet." : undefined)}
        actions={
          <Action kind="dark" run={() => call(`/investors/${id}/real-deals/refresh`, { body: {} })}>
            {deals?.status === "refreshing" ? "Reading…" : "Read the latest deals"}
          </Action>
        }
      >
        {!deals ? (
          <Loading />
        ) : (
          <>
            {deals.error && <p className="action-error block">{deals.error}</p>}
            {deals.focus && (
              <div className="tile-row">
                {deals.focus.actual.map((a) => (
                  <Pill key={a.sector} tone={deals.focus!.stated.map((x) => x.toLowerCase()).includes(a.sector.toLowerCase()) ? "good" : "neutral"}>
                    {a.sector} · {a.count}
                  </Pill>
                ))}
              </div>
            )}
            {!deals.deals.length ? (
              <Empty>No sourced deals yet.</Empty>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Sector</th>
                    <th>Round</th>
                    <th>Announced</th>
                  </tr>
                </thead>
                <tbody>
                  {deals.deals.map((d, i) => (
                    <tr key={i}>
                      <td>
                        <a href={d.source} target="_blank" rel="noreferrer">
                          {d.company}
                        </a>
                      </td>
                      <td>{d.sector || "–"}</td>
                      <td>{d.round || "–"}</td>
                      <td>{d.announced || "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </Section>
      <Section title="New funds">
        {!funds ? (
          <Loading />
        ) : !funds.length ? (
          <Empty>No new funds spotted yet.</Empty>
        ) : (
          <div className="grid">
            {funds.map((f) => (
              <article key={f.fund + f.url} className="tile">
                <h3>{f.fund}</h3>
                <span className="muted">
                  {f.size ?? "Size not stated"} · spotted {fmtDate(f.foundAt)}
                </span>
                <p>{f.focus}</p>
                {f.evidence[0] && <Quote e={f.evidence[0]} />}
              </article>
            ))}
          </div>
        )}
      </Section>
    </Page>
  );
}

interface AgentResult {
  codename: string;
  sector: string;
  country: string;
  mrr: number;
  growthPct: number | null;
  churnPct: number | null;
  activeSubscriptions: number;
}

function WalletApi({ id }: { id: string }) {
  const { data: wallet } = useLoad<Wallet>(`/investors/${id}/wallet`);
  const { data: investors } = useLoad<Investor[]>("/investors");
  const [token, setToken] = useState<string | null>(null);
  const [results, setResults] = useState<AgentResult[] | null>(null);
  const thesis = investors?.find((i) => i.id === id)?.thesis ?? {};
  return (
    <Page title="Wallet & API" lead="Tickets and credits, paid through CREEM. Your own AI agent can query verified startups too: 1 credit per query.">
      {wallet ? <WalletStrip wallet={wallet} founder={false} id={id} /> : <Loading />}
      <Section title="Agent API" note="Mint a key for your deal-sourcing agent. It searches anonymous, verified startups with your thesis and pays per query with your credits.">
        <div className="tile">
          {!token ? (
            <Action kind="dark" run={() => call<{ token: string }>(`/investors/${id}/agent-key`, { body: {} })} done={(r) => setToken((r as { token: string }).token)}>
              Mint an API key
            </Action>
          ) : (
            <>
              <span className="muted">Your key (shown once):</span>
              <code className="token">{token}</code>
              <pre className="code">{`curl -X POST ${location.origin}/api/agent/startups \\\n  -H "Authorization: Bearer ${token.slice(0, 10)}…" \\\n  -d '${JSON.stringify(thesis)}'`}</pre>
              <Action
                kind="primary"
                run={async () => {
                  const res = await fetch("/api/agent/startups", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(thesis) });
                  const body = (await res.json()) as { results?: AgentResult[]; error?: string };
                  if (!res.ok) throw new Error(body.error ?? res.statusText);
                  return body.results ?? [];
                }}
                done={(r) => setResults(r as AgentResult[])}
              >
                Run one query with your thesis · 1 credit
              </Action>
            </>
          )}
          {results && (
            <table className="table">
              <thead>
                <tr>
                  <th>Startup</th>
                  <th>Sector</th>
                  <th>MRR</th>
                  <th>Growth</th>
                  <th>Subscribers</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.codename}>
                    <td>{r.codename}</td>
                    <td>
                      {r.sector} · {r.country}
                    </td>
                    <td>{eur(r.mrr)}</td>
                    <td>{pct(r.growthPct)}</td>
                    <td>{r.activeSubscriptions}</td>
                  </tr>
                ))}
                {!results.length && (
                  <tr>
                    <td colSpan={5}>No startup matches right now.</td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </Section>
    </Page>
  );
}

function ThesisEdit({ id }: { id: string }) {
  const { data: investors } = useLoad<Investor[]>("/investors");
  const me = investors?.find((i) => i.id === id);
  const [form, setForm] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!me) return;
    const t = me.thesis;
    setForm({
      sectors: (t.sectors ?? []).join(", "),
      countries: (t.countries ?? []).join(", "),
      minMrr: t.minMrr ? String(t.minMrr / 100) : "",
      minGrowthPct: t.minGrowthPct != null ? String(t.minGrowthPct) : "",
      maxChurnPct: t.maxChurnPct != null ? String(t.maxChurnPct) : "",
      minActiveSubscriptions: t.minActiveSubscriptions ? String(t.minActiveSubscriptions) : "",
      minCustomers: t.minCustomers ? String(t.minCustomers) : "",
    });
    // Fill the form once per investor, not on every live reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id]);
  if (!me) return <Loading />;
  const list = (v?: string) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const num = (v?: string) => (v ? Number(v) : undefined);
  const field = (k: string, label: string, placeholder: string, type = "text") => (
    <div className="field">
      <label htmlFor={k}>{label}</label>
      <input id={k} type={type} placeholder={placeholder} value={form[k] ?? ""} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
    </div>
  );
  return (
    <Page title="Your thesis" lead="What you invest in. Early on, enter at a milestone of paying companies; later, at an MRR. Every verified sale re-checks it: you get an alert the day a startup crosses your bar.">
      <div className="tile-row">
        {thesisChips(me.thesis).map((c) => (
          <Pill key={c}>{c}</Pill>
        ))}
      </div>
      <div className="tile thesis-form">
        {field("sectors", "Sectors", "AI, SaaS")}
        {field("countries", "Countries", "FI, SE, IT")}
        {field("minCustomers", "Minimum paying customers (verified by CREEM)", "3", "number")}
        {field("minMrr", "Minimum verified MRR (€)", "1000", "number")}
        {field("minGrowthPct", "Minimum growth (% a month)", "5", "number")}
        {field("maxChurnPct", "Maximum churn (%)", "20", "number")}
        {field("minActiveSubscriptions", "Minimum subscribers", "100", "number")}
        <Action
          kind="dark"
          run={() =>
            call(`/investors/${id}/thesis`, {
              method: "PATCH",
              body: {
                sectors: list(form.sectors),
                countries: list(form.countries).map((c) => c.toUpperCase()),
                ...(num(form.minMrr) ? { minMrr: Math.round(num(form.minMrr)! * 100) } : {}),
                ...(num(form.minGrowthPct) != null ? { minGrowthPct: num(form.minGrowthPct) } : {}),
                ...(num(form.maxChurnPct) != null ? { maxChurnPct: num(form.maxChurnPct) } : {}),
                ...(num(form.minActiveSubscriptions) ? { minActiveSubscriptions: num(form.minActiveSubscriptions) } : {}),
                ...(num(form.minCustomers) ? { minCustomers: num(form.minCustomers) } : {}),
              },
            })
          }
          done={() => useToasts.getState().push({ title: "Thesis saved", body: "Every startup was checked again." })}
        >
          Save and re-check every startup
        </Action>
      </div>
    </Page>
  );
}

/** A matched startup's 3D story, seen by the investor (research unlocks at the match). */
function StartupStory({ startupId }: { startupId: string }) {
  const [data, setData] = useState<StoryData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    loadStory(startupId).then(setData, (e: Error) => setError(e.message));
  }, [startupId]);
  const net = useMemo(
    () => data && buildNetwork({ curves: data.curves, receipts: data.receipts, comparison: data.compare, ourMonth: data.compare?.ourMonth ?? 0, closestTwin: data.compare?.closestTwin ?? null, growthPct: data.growthPct, whyNow: data.whyNow }),
    [data],
  );
  if (error) return <p className="shell-error">{error}</p>;
  return data && net ? <StoryView data={data} net={net} /> : <div className="shell-loading">Laying the tracks…</div>;
}
