import { useState } from "react";
import { api } from "../../api/client";
import type { Offer } from "../../api/types";
import { euros } from "../../lib/format";
import { investorColor } from "../../lib/palette";
import { useStore } from "../../state/store";
import { Gauge, useAction } from "../common";

/** Equal weights that add up to exactly 1 (the server checks the sum). */
function equalWeights(n: number): number[] {
  const w = Math.floor((1 / n) * 10000) / 10000;
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? Math.round((1 - w * (n - 1)) * 10000) / 10000 : w));
}

/** Current deals, or the founder's button to open one with every matched investor. */
export function DealBox() {
  const detail = useStore((s) => s.detail);
  const investors = useStore((s) => s.investors);
  const [offer, setOffer] = useState<Offer | null>(null);
  const { busy, error, run } = useAction();
  if (!detail) return null;
  const matched = detail.matches.filter((m) => m.status === "matched");
  const active = detail.deals.find((d) => d.status === "active");
  const name = (id: string | null) => investors.find((i) => i.id === id)?.name ?? "Platform";
  const colorOf = (id: string | null) => investorColor(Math.max(0, investors.findIndex((i) => i.id === id)));

  return (
    <section className="block">
      <h3>Revenue-share deal</h3>
      {detail.deals.map((d) => (
        <div key={d.id} className="deal">
          <div className="deal-terms">
            <span>
              <b>{euros(d.terms.amount)}</b> invested
            </span>
            <span>
              <b>{d.terms.sharePct}%</b> of every sale
            </span>
            <span>
              <b>{d.terms.capMultiple}×</b> cap
            </span>
            <span className={`badge badge-${d.status === "active" ? "matched" : d.status === "repaid" ? "alerted" : "declined"}`}>{d.status.replace("_", " ")}</span>
          </div>
          <Gauge repayment={d.repayment} />
          <ul className="recipients">
            {d.recipients.map((r) => (
              <li key={r.storeId}>
                <span className="dot" style={{ background: colorOf(r.investorId) }} />
                {name(r.investorId)} <span className="muted">{r.sharePct}%</span>
                <span className="grow" />
                {euros(r.received)}
              </li>
            ))}
          </ul>
          {d.splitId && <p className="muted small mono">CREEM split {d.splitId}</p>}
        </div>
      ))}
      {!active && matched.length === 0 && detail.deals.length === 0 && <p className="muted small">A deal opens once at least one investor has matched.</p>}
      {!active && matched.length > 0 && !offer && (
        <button className="btn primary" disabled={busy} onClick={() => run(() => api.offer(detail.id)).then((o) => o && setOffer(o))}>
          Propose terms from verified revenue
        </button>
      )}
      {!active && offer && (
        <div className="offer">
          <div className="deal-terms">
            <span>
              <b>{euros(offer.terms.amount)}</b> invested
            </span>
            <span>
              <b>{offer.terms.sharePct}%</b> of sales
            </span>
            <span>
              <b>{offer.terms.capMultiple}×</b> cap ({euros(offer.repayment.cap)})
            </span>
            <span className="muted">{offer.risk} risk</span>
          </div>
          <button
            className="btn primary"
            disabled={busy || offer.terms.amount <= 0}
            onClick={() => {
              const weights = equalWeights(matched.length);
              void run(() => api.openDeal(detail.id, offer.terms, matched.map((m, i) => ({ investorId: m.investorId, weight: weights[i]! })))).then((d) => d && setOffer(null));
            }}
          >
            Open CREEM split with {matched.length} investor{matched.length > 1 ? "s" : ""}
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
