import { useState } from "react";
import { call } from "../session";
import { Action, CountUp, ErrorNote, eur, fmtDate, Loading, Page, Pill, Reveal, RISK, Route, Section, Stop, useLoad, useReveal } from "../kit";
import type { Deal, Investor, Offer, StartupFull, Tranche } from "../types";
import "./deals.css";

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
  const waiting = s.matches.filter((m) => m.status === "alerted" || m.status === "intro_requested");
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
      {active.length === 0 && (
        <Section title="Three stops to a deal" note="Where you are now is lit. Each stop opens when the one before it is done.">
          <Route>
            <Stop n={1} kicker="On board" title={matched.length ? `${matched.length} investor${matched.length > 1 ? "s" : ""} on board` : "Get an investor on board"} state={matched.length ? "done" : "now"}>
              {matched.length ? (
                <div className="who-row">
                  {matched.map((m) => (
                    <Pill key={m.investorId} tone="good">
                      {nameOf(m.investorId)}
                    </Pill>
                  ))}
                </div>
              ) : (
                <div className="deal-note">
                  <p>
                    {waiting.length
                      ? `${waiting.length} investor${waiting.length > 1 ? "s" : ""} already match your verified numbers: ${waiting.map((m) => nameOf(m.investorId)).join(", ")}. Invite them from the Investors page: they board straight away.`
                      : "No investor's thesis matches your verified numbers yet. It updates with every sale."}
                  </p>
                  <a className="btn btn-dark btn-sm" href="#/app/investors">
                    Go to investors
                  </a>
                </div>
              )}
            </Stop>
            <Stop n={2} kicker="Terms" title="Agree the terms" state={matched.length ? "now" : "next"}>
              <NewDeal id={id} matched={matched.map((m) => ({ id: m.investorId, name: nameOf(m.investorId) }))} />
            </Stop>
            <Stop n={3} kicker="Repayment" title="Every sale pays them back" state="next">
              <SplitDiagram />
            </Stop>
          </Route>
        </Section>
      )}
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

/** How a sale is split, in words and three boxes: no numbers until there are real terms. */
function SplitDiagram() {
  return (
    <div className="split-flow">
      <div className="split-box">
        <b>A sale on your store</b>
        <span>paid through CREEM</span>
      </div>
      <i aria-hidden>→</i>
      <div className="split-out">
        <div className="split-box ours">
          <b>Most of it</b>
          <span>to you, as today</span>
        </div>
        <div className="split-box">
          <b>The agreed share</b>
          <span>to your investors, until the cap; then the split is removed</span>
        </div>
      </div>
    </div>
  );
}

function DealView({ deal, nameOf, startupId }: { deal: Deal; nameOf: (id: string | null) => string; startupId: string }) {
  const r = deal.repayment;
  const tranches = deal.terms.tranches;
  const funded = tranches ? tranches.filter((t) => t.unlockedAt).reduce((s, t) => s + t.amount, 0) : deal.terms.amount;
  const bar = useReveal<HTMLDivElement>();
  const status = deal.status === "split_missing" ? <Pill tone="bad">Split missing on CREEM</Pill> : deal.status === "repaid" ? <Pill tone="good">Repaid</Pill> : <Pill tone="good">Split active</Pill>;
  return (
    <Section title={tranches ? "Milestone cheque" : "Revenue-share deal"} note={`Opened ${fmtDate(deal.createdAt)}. Investors are repaid with ${deal.terms.sharePct}% of each sale, up to ${deal.terms.capMultiple}× of the money unlocked.`} actions={status}>
      {deal.status === "split_missing" && <p className="action-error block">The CREEM split for this deal was removed: sales no longer pay these investors. Open a new deal or restore the split.</p>}
      <div ref={bar.ref} className={`deal-hero ${bar.className}`}>
        <div className="deal-terms">
          <div>
            <span>{tranches ? "Unlocked" : "Invested"}</span>
            <b>{eur(funded)}</b>
            {tranches && <small>of {eur(deal.terms.amount)} committed</small>}
          </div>
          <div>
            <span>Share of sales</span>
            <b>{deal.terms.sharePct}%</b>
          </div>
          <div>
            <span>Cap</span>
            <b>{deal.terms.capMultiple}×</b>
            <small>{eur(r.cap)} in all</small>
          </div>
        </div>
        <div className="deal-repaid">
          <div className="deal-repaid-head">
            <span>Repaid so far (estimated)</span>
            <b>
              <CountUp value={r.repaid} format={(n) => eur(Math.round(n))} /> <small>of {eur(r.cap)}</small>
            </b>
          </div>
          <div className="deal-bar">
            <i style={{ width: bar.shown ? `${Math.max(0.6, r.progress * 100)}%` : 0 }} />
          </div>
          <span className="deal-left">{r.capReached ? "Cap reached: the split ends." : `${eur(r.remaining)} still to repay, only from sales.`}</span>
        </div>
      </div>

      {tranches && <Tranches tranches={tranches} />}

      <div className="recipients">
        {deal.recipients.map((x) => {
          const p = x.cap ? Math.min(1, x.received / x.cap) : 0;
          return (
            <article key={x.storeId} className="recipient">
              <div className="recipient-who">
                <h3>{nameOf(x.investorId)}</h3>
                <span className="muted">{x.sharePct}% of each sale</span>
              </div>
              <div className="recipient-paid">
                <span>
                  <b>{eur(x.received)}</b> received{x.cap != null ? ` of ${eur(x.cap)}` : ""}
                </span>
                {x.cap != null && (
                  <div className="deal-bar thin">
                    <i style={{ width: bar.shown ? `${Math.max(0.6, p * 100)}%` : 0 }} />
                  </div>
                )}
              </div>
              <div className="recipient-capital">
                {x.capital === null ? (
                  <span className="muted">No capital: platform cut</span>
                ) : x.capital === "confirmed" ? (
                  <Pill tone="good">Money arrived {x.capitalConfirmedAt ? `· ${fmtDate(x.capitalConfirmedAt)}` : ""}</Pill>
                ) : (
                  <>
                    <Pill tone="warn">Pledged</Pill>
                    <Action small run={() => call(`/startups/${startupId}/deals/${deal.id}/capital`, { body: { investorId: x.investorId } })}>
                      The money arrived
                    </Action>
                  </>
                )}
              </div>
            </article>
          );
        })}
      </div>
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
  if (!matched.length) return <p className="deal-wait">Opens when an investor is on board. Terms are then proposed from your verified revenue and the risk in your research, and you can change them.</p>;
  if (!offer)
    return (
      <div className="deal-note">
        <p>Terms are proposed from your verified revenue and the risk in your research. You can change them before opening the split.</p>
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
      </div>
    );
  return (
    <div className="tile offer">
      <div className="tile-row">
        <Pill tone={RISK[offer.risk]!.tone}>{RISK[offer.risk]!.label}</Pill>
        <span className="muted">score {offer.assessment.score}</span>
      </div>
      <ul className="steps">
        {offer.assessment.reasons.map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ul>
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
      <div>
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
    </div>
  );
}

/** A milestone cheque's tranches as stations on a line: each unlocks only when CREEM verifies its milestone. */
function Tranches({ tranches }: { tranches: Tranche[] }) {
  const unlocked = tranches.filter((t) => t.unlockedAt).length;
  return (
    <Reveal className="tranche-line">
      <div className="tranche-track" aria-hidden>
        <i style={{ ["--p" as string]: tranches.length > 1 ? Math.max(0, unlocked - 1) / (tranches.length - 1) : unlocked ? 1 : 0 }} />
      </div>
      <ol className="tranche-stops">
        {tranches.map((t, i) => (
          <li key={i} className={t.unlockedAt ? "on" : ""}>
            <span className="tranche-dot">{t.unlockedAt ? "✓" : i + 1}</span>
            <b>{eur(t.amount)}</b>
            <span className="muted">at {t.milestone.label}</span>
            {t.unlockedAt ? <Pill tone="good">Unlocked {fmtDate(t.unlockedAt)}</Pill> : <Pill>Locked</Pill>}
          </li>
        ))}
      </ol>
    </Reveal>
  );
}
