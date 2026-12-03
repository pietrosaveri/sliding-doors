import { useState } from "react";
import { call } from "../session";
import { Action, Empty, ErrorNote, eur, fmtDate, Loading, Page, Pill, RISK, Section, Stat, useLoad } from "../kit";
import type { Deal, Investor, Offer, StartupFull, Tranche } from "../types";

/** Equal weights that add up to exactly 1 (the server checks the sum). */
function equalWeights(n: number): number[] {
  const w = Math.floor((1 / n) * 10000) / 10000;
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? Math.round((1 - w * (n - 1)) * 10000) / 10000 : w));
}

/**
 * Dealmaker: investors are repaid with a share of every sale through a CREEM
 * split, until the agreed cap. Not a loan: no sales, nothing owed. Capital goes
 * straight to the startup; payouts are our estimates from recorded sales.
 */
export function Deals({ id }: { id: string }) {
  const { data: s, error } = useLoad<StartupFull>(`/startups/${id}`);
  const { data: investors } = useLoad<Investor[]>("/investors");
  if (error) return <ErrorNote error={error} />;
  if (!s || !investors) return <Loading />;
  const nameOf = (invId: string | null) => (invId ? investors.find((i) => i.id === invId)?.name ?? "Investor" : "Platform cut");
  const active = s.deals.filter((d) => d.status !== "repaid");
  const done = s.deals.filter((d) => d.status === "repaid");
  const matched = s.matches.filter((m) => m.status === "matched");
  return (
    <Page
      title="Deals"
      lead="Investors fund you and get back a share of each sale, through a CREEM split, until the agreed cap. No sales, nothing owed."
      actions={
        active.length > 0 && (
          <Action kind="outline" run={() => call(`/startups/${id}/deals/verify`, { body: {} })}>
            Check the split on CREEM
          </Action>
        )
      }
    >
      {active.map((d) => (
        <DealView key={d.id} deal={d} nameOf={nameOf} startupId={id} />
      ))}
      {active.length === 0 && <NewDeal id={id} matched={matched.map((m) => ({ id: m.investorId, name: nameOf(m.investorId) }))} />}
      {done.length > 0 && (
        <Section title="Repaid">
          {done.map((d) => (
            <DealView key={d.id} deal={d} nameOf={nameOf} startupId={id} />
          ))}
        </Section>
      )}
    </Page>
  );
}

function DealView({ deal, nameOf, startupId }: { deal: Deal; nameOf: (id: string | null) => string; startupId: string }) {
  const r = deal.repayment;
  const tranches = deal.terms.tranches;
  const funded = tranches ? tranches.filter((t) => t.unlockedAt).reduce((s, t) => s + t.amount, 0) : deal.terms.amount;
  return (
    <Section
      title={tranches ? `Milestone cheque: ${eur(funded)} of ${eur(deal.terms.amount)} unlocked, for ${deal.terms.sharePct}% of sales` : `${eur(deal.terms.amount)} for ${deal.terms.sharePct}% of sales`}
      note={`Repaid up to ${deal.terms.capMultiple}× of the money unlocked (${eur(r.cap)} so far). Opened ${fmtDate(deal.createdAt)}.`}
      actions={deal.status === "split_missing" ? <Pill tone="bad">Split missing on CREEM</Pill> : deal.status === "repaid" ? <Pill tone="good">Repaid</Pill> : <Pill tone="info">Active</Pill>}
    >
      {deal.status === "split_missing" && <p className="action-error block">The CREEM split for this deal was removed: sales no longer pay these investors. Open a new deal or restore the split.</p>}
      {tranches && <Tranches tranches={tranches} />}
      <div className="stats">
        <Stat label="Repaid (estimated)" value={eur(r.repaid)} hint={`of ${eur(r.cap)}`} />
        <Stat label="Still to repay" value={eur(r.remaining)} />
        <Stat label="Progress" value={`${(r.progress * 100).toFixed(r.progress < 0.01 ? 2 : 0)}%`} />
      </div>
      <div className="progress">
        <span style={{ width: `${Math.max(0.5, r.progress * 100)}%` }} />
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Recipient</th>
            <th>Share of sales</th>
            <th>Capital</th>
            <th>Received (estimated)</th>
            <th>Their cap</th>
          </tr>
        </thead>
        <tbody>
          {deal.recipients.map((x) => (
            <tr key={x.storeId}>
              <td>
                <b>{nameOf(x.investorId)}</b>
              </td>
              <td>{x.sharePct}%</td>
              <td>
                {x.capital === null ? (
                  "–"
                ) : x.capital === "confirmed" ? (
                  <Pill tone="good">Confirmed by you {x.capitalConfirmedAt ? `· ${fmtDate(x.capitalConfirmedAt)}` : ""}</Pill>
                ) : (
                  <span className="tile-row">
                    <Pill tone="warn">Pledged</Pill>
                    <Action small run={() => call(`/startups/${startupId}/deals/${deal.id}/capital`, { body: { investorId: x.investorId } })}>
                      The money arrived
                    </Action>
                  </span>
                )}
              </td>
              <td>{eur(x.received)}</td>
              <td>{x.cap != null ? eur(x.cap) : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <span className="muted">
        Investors pay their capital to you directly; CREEM only splits your sales. Payouts are estimated from recorded sales.
        {deal.splitId ? ` CREEM split ${deal.splitId}.` : " The CREEM split starts when the first tranche unlocks: sales before that aren't shared."}
      </span>
    </Section>
  );
}

function NewDeal({ id, matched }: { id: string; matched: { id: string; name: string }[] }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [amount, setAmount] = useState(0);
  const [share, setShare] = useState(0);
  const [cap, setCap] = useState(1.25);
  const [chosen, setChosen] = useState<string[]>(matched.map((m) => m.id));
  return (
    <Section title="Open a deal" note="Terms are proposed from your verified revenue and the risk in your research. You can change them before opening the split.">
      {!matched.length ? (
        <Empty>No investor is on board yet. Invite one from the Investors page, or accept a ticket.</Empty>
      ) : !offer ? (
        <Action
          kind="primary"
          run={() => call<Offer>(`/startups/${id}/offer`, { body: {} })}
          done={(o) => {
            const of = o as Offer;
            setOffer(of);
            setAmount(of.terms.amount);
            setShare(of.terms.sharePct);
            setCap(of.terms.capMultiple);
          }}
        >
          Propose terms
        </Action>
      ) : (
        <div className="tile">
          <div className="tile-row">
            <Pill tone={RISK[offer.risk]!.tone}>{RISK[offer.risk]!.label}</Pill>
            <span className="muted">score {offer.assessment.score}</span>
          </div>
          {offer.assessment.reasons.map((r, i) => (
            <span key={i} className="muted">
              · {r}
            </span>
          ))}
          {offer.terms.tranches && (
            <>
              <p>
                <b>A milestone cheque.</b> You're early, so the money comes in tranches that unlock only when CREEM verifies each milestone.
              </p>
              <Tranches tranches={offer.terms.tranches} />
            </>
          )}
          <div className="field-inline">
            <div className="field">
              <label htmlFor="amt">Amount (€)</label>
              <input id="amt" className="compact" type="number" min="1" value={Math.round(amount / 100)} disabled={!!offer.terms.tranches} title={offer.terms.tranches ? "The sum of the tranches" : undefined} onChange={(e) => setAmount(Number(e.target.value) * 100)} />
            </div>
            <div className="field">
              <label htmlFor="shr">Share of sales (%)</label>
              <input id="shr" className="compact" type="number" min="1" max="50" step="1" value={share} onChange={(e) => setShare(Number(e.target.value))} />
            </div>
            <div className="field">
              <label htmlFor="cap">Cap (×)</label>
              <input id="cap" className="compact" type="number" min="1" max="3" step="0.05" value={cap} onChange={(e) => setCap(Number(e.target.value))} />
            </div>
          </div>
          <div className="tile-row">
            {matched.map((m) => (
              <label key={m.id} className="check">
                <input type="checkbox" checked={chosen.includes(m.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, m.id] : chosen.filter((x) => x !== m.id))} />
                {m.name}
              </label>
            ))}
          </div>
          <span className="muted">
            {offer.terms.tranches ? `Committed ${eur(amount)}; repaid up to ${cap}× of what unlocks.` : `Repaid up to ${eur(Math.round(amount * cap))}.`} Split equally between the chosen investors.
          </span>
          <Action
            kind="primary"
            disabled={!chosen.length}
            run={() => {
              const w = equalWeights(chosen.length);
              const terms = { amount, sharePct: share, capMultiple: cap, ...(offer.terms.tranches ? { tranches: offer.terms.tranches } : {}) };
              return call(`/startups/${id}/deals`, { body: { terms, participants: chosen.map((investorId, i) => ({ investorId, weight: w[i] })), requireMatch: true } });
            }}
          >
            Open the CREEM split
          </Action>
        </div>
      )}
    </Section>
  );
}

/** A milestone cheque's tranches: each unlocks only when CREEM verifies its milestone. */
function Tranches({ tranches }: { tranches: Tranche[] }) {
  return (
    <div className="tranches">
      {tranches.map((t, i) => (
        <div key={i} className={`tranche ${t.unlockedAt ? "on" : ""}`}>
          <span className="tranche-amount">{eur(t.amount)}</span>
          <span>at {t.milestone.label}</span>
          {t.unlockedAt ? <Pill tone="good">Unlocked {fmtDate(t.unlockedAt)}</Pill> : <Pill>Locked</Pill>}
        </div>
      ))}
    </div>
  );
}
