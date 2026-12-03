import { euros, pct } from "../lib/format";
import { thesisLines } from "../lib/labels";
import { MILESTONES, milestonesPassed, nextMilestone } from "../lib/layout";
import { investorColor } from "../lib/palette";
import { useStore } from "../state/store";
import { Gauge, Sparkline, useTweened } from "./common";

export function Hud() {
  const view = useStore((s) => s.view);
  return view === "founder" ? <FounderHud /> : <InvestorHud />;
}

function FounderHud() {
  const detail = useStore((s) => s.detail);
  const select = useStore((s) => s.select);
  const mrr = detail?.traction?.mrr ?? 0;
  const shown = useTweened(mrr);
  const lastSale = useStore((s) => s.fx.sales[s.fx.sales.length - 1]?.key);
  if (!detail) return null;
  const t = detail.traction;
  const next = nextMilestone(mrr);
  const prev = MILESTONES[milestonesPassed(mrr)] ?? MILESTONES[0]!;
  const progress = next ? Math.min(1, (mrr - prev.mrr) / Math.max(1, next.mrr - prev.mrr)) : 1;
  const deal = detail.deals.find((d) => d.status === "active") ?? detail.deals[detail.deals.length - 1];

  return (
    <aside className="hud card" onClick={() => select({ kind: "train" })}>
      <div className="hud-head">
        <div>
          <div className="hud-name">{detail.name}</div>
          <div className="hud-sub">
            {detail.sector} · {detail.country} · <span className="mono">{detail.codename}</span>
          </div>
        </div>
      </div>
      <div className="hud-mrr" key={lastSale}>
        <span className="hud-mrr-value">{euros(Math.round(shown), { decimals: true })}</span>
        <span className="hud-mrr-unit">MRR</span>
        <span className="verified" title="Computed from CREEM aggregates, not self-reported">
          ✓ Verified by CREEM
        </span>
      </div>
      <div className="hud-stats">
        <span>
          <b>{t?.activeSubscriptions ?? 0}</b> subscribers
        </span>
        <span>
          <b>{t ? euros(t.totalRevenue) : "€0"}</b> revenue
        </span>
        <span>
          <b>{pct(t?.growthPct ?? null)}</b> MoM
        </span>
        <span>
          <b>{pct(t?.churnPct ?? null)}</b> churn
        </span>
      </div>
      <div className="hud-next">
        <div className="hud-next-row">
          <span>{next ? `Next station: ${next.label}` : "Past the last station"}</span>
          {next && <span className="muted">{euros(next.mrr - mrr)} to go</span>}
        </div>
        <div className="bar">
          <div className="bar-fill" style={{ width: `${progress * 100}%` }} />
        </div>
      </div>
      {t && t.series.length > 0 && (
        <div className="hud-spark">
          <Sparkline values={t.series.map((p) => p.grossRevenue)} width={260} height={28} />
        </div>
      )}
      {deal && (
        <div className="hud-deal">
          <Gauge repayment={deal.repayment} label={deal.status === "repaid" ? "Deal repaid" : "Revenue split repaid"} />
        </div>
      )}
    </aside>
  );
}

function InvestorHud() {
  const investors = useStore((s) => s.investors);
  const investorId = useStore((s) => s.investorId);
  const feed = useStore((s) => (s.investorId ? s.feeds[s.investorId] : undefined));
  const startups = useStore((s) => s.startups);
  const idx = investors.findIndex((i) => i.id === investorId);
  const investor = investors[idx];
  if (!investor) return null;
  const count = feed?.length ?? 0;
  return (
    <aside className="hud card">
      <div className="hud-name">
        <span className="dot" style={{ background: investorColor(idx) }} /> {investor.name}
      </div>
      <div className="hud-sub">Deal flow filtered by your thesis</div>
      <div className="chips">
        {thesisLines(investor.thesis).map((l) => (
          <span key={l} className="chip">
            {l}
          </span>
        ))}
      </div>
      <div className="hud-stats">
        <span>
          <b>{count}</b> in your feed
        </span>
        <span>
          <b>{Math.max(0, startups.length - count)}</b> hidden by thesis
        </span>
      </div>
      <p className="muted small">Profiles stay anonymous until both sides say yes. Revenue is verified from CREEM.</p>
    </aside>
  );
}
