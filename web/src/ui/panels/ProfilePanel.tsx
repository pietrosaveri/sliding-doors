import { euros, pct } from "../../lib/format";
import { STATUS_LABEL, ruleDetail, ruleLabel } from "../../lib/labels";
import { useStore } from "../../state/store";
import { Sparkline, Stat } from "../common";
import { MatchActions } from "./MatchActions";

/** Investor view: the anonymous profile of a startup in the feed. */
export function ProfilePanel({ startupId }: { startupId: string }) {
  const investorId = useStore((s) => s.investorId);
  const item = useStore((s) => (s.investorId ? s.feeds[s.investorId]?.find((f) => f.profile.startupId === startupId) : undefined));
  if (!item || !investorId) return <p className="muted">This startup left your feed.</p>;
  const { profile } = item;
  const t = profile.traction;
  return (
    <>
      <p className="eyebrow">{profile.name ? "Matched startup" : "Anonymous profile"}</p>
      <h2>{profile.name ?? profile.codename}</h2>
      <p className="muted">
        {profile.sector} · {profile.country} <span className={`badge badge-${item.status}`}>{STATUS_LABEL[item.status]}</span>
      </p>
      <div className="stats">
        <Stat label="MRR" value={euros(t?.mrr ?? 0)} hint="Verified from CREEM" />
        <Stat label="Subscribers" value={t?.activeSubscriptions ?? 0} />
        <Stat label="Growth" value={pct(t?.growthPct ?? null)} />
        <Stat label="Churn" value={pct(t?.churnPct ?? null)} />
      </div>
      {t && <Sparkline values={t.series.map((p) => p.grossRevenue)} width={300} height={40} />}
      <section className="block">
        <h3>Why you're seeing it</h3>
        <ul className="checks">
          {item.check.reasons.map((r) => (
            <li key={r.rule} className={r.ok ? "ok" : "no"}>
              <span>{r.ok ? "✓" : "✕"}</span> {ruleLabel(r.rule)} <span className="muted">{ruleDetail(r.rule, r.detail)}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="block">
        <h3>Matchmaking</h3>
        <MatchActions investorId={investorId} startupId={startupId} status={item.status} matches={item.check.matches} />
      </section>
    </>
  );
}
