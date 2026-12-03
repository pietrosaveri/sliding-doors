import { euros, pct } from "../../lib/format";
import { STATUS_LABEL } from "../../lib/labels";
import { investorColor } from "../../lib/palette";
import { useStore } from "../../state/store";
import { Sparkline, Stat } from "../common";
import { DealBox } from "./DealBox";

export function TrainPanel() {
  const detail = useStore((s) => s.detail);
  const investors = useStore((s) => s.investors);
  const select = useStore((s) => s.select);
  if (!detail) return null;
  const t = detail.traction;
  return (
    <>
      <p className="eyebrow">Our train · {detail.codename}</p>
      <h2>{detail.name}</h2>
      <p className="lead">{detail.oneLiner}</p>
      <div className="stats">
        <Stat label="MRR" value={euros(t?.mrr ?? 0)} hint="Verified from CREEM" />
        <Stat label="Subscribers" value={t?.activeSubscriptions ?? 0} />
        <Stat label="Customers" value={t?.customers ?? 0} />
        <Stat label="Revenue" value={euros(t?.totalRevenue ?? 0)} />
        <Stat label="Growth" value={pct(t?.growthPct ?? null)} hint="Month over month" />
        <Stat label="Churn" value={pct(t?.churnPct ?? null)} />
      </div>
      {t && t.series.length > 0 && <Sparkline values={t.series.map((p) => p.grossRevenue)} width={320} height={44} />}
      <p className="muted small">
        Aggregates only from CREEM (store <span className="mono">{detail.creemStoreId}</span>). No customer names ever leave the store.
      </p>

      <section className="block">
        <h3>Investors on the line</h3>
        <ul className="inv-list">
          {investors.map((inv, i) => {
            const m = detail.matches.find((x) => x.investorId === inv.id);
            const status = m?.status ?? "none";
            return (
              <li key={inv.id} onClick={() => select({ kind: "investor", investorId: inv.id })}>
                <span className="dot" style={{ background: investorColor(i) }} />
                {inv.name}
                <span className="grow" />
                <span className={`badge badge-${status}`}>{STATUS_LABEL[status]}</span>
              </li>
            );
          })}
        </ul>
      </section>
      <DealBox />
    </>
  );
}
