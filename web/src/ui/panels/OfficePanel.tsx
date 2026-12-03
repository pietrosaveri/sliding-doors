import { api } from "../../api/client";
import { euros } from "../../lib/format";
import { MILESTONES } from "../../lib/layout";
import { useResearch, useStore } from "../../state/store";
import { EvidenceList, useAction } from "../common";

export function OfficePanel() {
  const detail = useStore((s) => s.detail);
  const { research } = useResearch();
  const { busy, error, run } = useAction();
  if (!detail) return null;
  const tiers = research?.launched ?? [];
  const plan = research?.launchPlan;

  const buy = async (productId: string) => {
    // Open the tab synchronously so pop-up blockers allow it, then point it at the checkout.
    const tab = window.open("about:blank", "_blank");
    const out = await run(() => api.checkout(detail.id, productId));
    if (out && tab) tab.location.href = out.checkoutUrl;
    else tab?.close();
  };

  return (
    <>
      <p className="eyebrow">Ticket office · CREEM store</p>
      <h2>{detail.name}</h2>
      {plan?.positioning && <p className="lead">{plan.positioning}</p>}
      {tiers.length === 0 && <p className="muted">No products launched on CREEM yet.</p>}
      <div className="tiers">
        {tiers.map((t) => (
          <div key={t.productId} className="tier">
            <div className="tier-head">
              <strong>{t.name}</strong>
              <span className="price">
                {euros(t.price)}
                <small>/{t.billing === "monthly" ? "mo" : t.billing === "yearly" ? "yr" : "once"}</small>
              </span>
            </div>
            <p className="small">{t.description}</p>
            {t.rationale && <p className="small muted">{t.rationale}</p>}
            {t.evidence.length > 0 && <EvidenceList items={t.evidence} />}
            <button className="btn" disabled={busy} onClick={() => buy(t.productId)}>
              Open test checkout ↗
            </button>
          </div>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      <p className="muted small">Test-mode checkout: pay with card 4111 1111 1111 1111. The sale lands here within seconds.</p>
    </>
  );
}

export function MilestonePanel({ index }: { index: number }) {
  const detail = useStore((s) => s.detail);
  const m = MILESTONES[index]!;
  const mrr = detail?.traction?.mrr ?? 0;
  const reached = index === 0 || mrr >= m.mrr;
  return (
    <>
      <p className="eyebrow">Station {index === 0 ? "· start of the line" : `${index} of ${MILESTONES.length - 1}`}</p>
      <h2>{m.label}</h2>
      <p className={reached ? "ok" : "muted"}>{reached ? "Reached: a wagon was coupled here." : `${euros(m.mrr - mrr)} of MRR to go.`}</p>
      <p className="muted small">Every station is a verified MRR milestone. The train only moves with real CREEM revenue.</p>
    </>
  );
}
