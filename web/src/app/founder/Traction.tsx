import { useState } from "react";
import { call } from "../session";
import { Action, Empty, ErrorNote, eur, host, Loading, Page, Pill, Section, Stat, STATUS, useLive, useLoad, useToasts, pct } from "../kit";
import type { Projection, StartupFull } from "../types";

/** Watcher: revenue verified sale by sale on CREEM. */
export function Traction({ id }: { id: string }) {
  const { data: s, error } = useLoad<StartupFull>(`/startups/${id}`);
  const last = useLive((st) => st.last);
  const [tier, setTier] = useState("");
  if (error) return <ErrorNote error={error} />;
  if (!s) return <Loading />;
  const t = s.traction;
  const launched = (s.research.launched ?? []).filter((x) => x.price > 0);
  const lastSale = last?.type === "sale" && last.startupId === id ? last : null;
  const max = Math.max(1, ...(t?.series ?? []).map((p) => p.grossRevenue));
  return (
    <Page
      title="Traction"
      lead="Every number comes from real sales on your CREEM store, not from a pitch deck. Investors see the same figures, verified."
      actions={
        <>
          <Action kind="outline" run={() => call(`/startups/${id}/refresh`, { body: {} })}>
            Refresh from CREEM
          </Action>
        </>
      }
    >
      {!t ? (
        <Empty>No sales yet. Publish a tier on the Launch page, then make a first sale.</Empty>
      ) : (
        <>
          <div className="stats">
            <Stat label="MRR" value={eur(t.mrr)} hint="Verified by CREEM" />
            <Stat label="Active subscriptions" value={t.activeSubscriptions} />
            <Stat label="Customers" value={t.customers} />
            <Stat label="Revenue, 12 months" value={eur(t.totalRevenue)} />
            <Stat label="Growth" value={pct(t.growthPct)} tone={t.growthPct != null && t.growthPct > 0 ? "good" : undefined} hint="Month over month" />
            <Stat label="Churn" value={t.churnPct == null ? "–" : `${t.churnPct.toFixed(1)}%`} tone={t.churnPct != null && t.churnPct > 10 ? "bad" : undefined} />
          </div>
          <Section title="Revenue by month" note="Gross revenue collected each month. A yearly plan counts in full in the month it's paid, but only a twelfth of it in MRR.">
            {!t.series.length ? (
              <Empty>No monthly revenue yet.</Empty>
            ) : (
              <div className="bars">
                {t.series.map((p) => (
                  <div key={p.timestamp} title={`${eur(p.grossRevenue)} gross · ${eur(p.netRevenue)} net`}>
                    <i style={{ height: `calc(${(p.grossRevenue / max) * 100}% - 24px)` }} />
                    <small>{new Date(p.timestamp).toLocaleDateString("en-GB", { month: "short" })}</small>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </>
      )}
      <Forecast id={id} />
      <Section title="Make a sale" note="Pays one of your checkouts with CREEM's test card, from the server. The sale shows up here within about 15 seconds.">
        {!launched.length ? (
          <Empty>Publish a paid tier first.</Empty>
        ) : (
          <div className="field-inline">
            <div className="field">
              <label htmlFor="tier">Tier</label>
              <select id="tier" className="compact" value={tier} onChange={(e) => setTier(e.target.value)}>
                <option value="">Cheapest</option>
                {launched.map((x) => (
                  <option key={x.productId} value={x.productId}>
                    {x.name} · {eur(x.price)}
                  </option>
                ))}
              </select>
            </div>
            <Action
              kind="primary"
              run={() => call(`/startups/${id}/demo-sale`, { body: tier ? { productId: tier } : {} })}
              done={() => useToasts.getState().push({ title: "Paying with the test card…", body: "The sale arrives in a few seconds." })}
            >
              Sell one with the test card
            </Action>
            {lastSale && <Pill tone="good">Last sale {eur(Number(lastSale.payload.amount ?? 0))}</Pill>}
          </div>
        )}
      </Section>
    </Page>
  );
}

/** Where you could go: your revenue read against the twins' verified revenue (TrustMRR). Estimates, said as such. */
function Forecast({ id }: { id: string }) {
  const { data: p, error } = useLoad<Projection>(`/startups/${id}/projection`);
  if (error) return null;
  if (!p) return <Loading />;
  return (
    <Section title="Where you could go" note="Read against what your twins really earned, verified by their payment provider on TrustMRR. Projections are estimates: if you grow like they did.">
      <div className="tile-row">
        <Pill tone="ours">{p.ourMonth == null ? "No revenue yet" : `You: month ${p.ourMonth} · ${eur(p.ourMrr, p.currency)} MRR`}</Pill>
        {p.following && (
          <Pill tone="info">
            On the line of {p.following.twin}: ×{p.following.ratio.toFixed(2)} what they made at your age
          </Pill>
        )}
      </div>
      {p.atOurAge.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Twin at your age</th>
              <th>Their revenue that month</th>
              <th>Verified by</th>
            </tr>
          </thead>
          <tbody>
            {p.atOurAge.map((a) => (
              <tr key={a.twin}>
                <td>
                  <b>{a.twin}</b> <Pill tone={STATUS[a.status]?.tone}>{STATUS[a.status]?.label ?? a.status}</Pill>
                </td>
                <td>
                  {eur(a.revenue, a.currency)} <span className="muted">(month {a.month})</span>
                </td>
                <td>
                  {a.provider} ·{" "}
                  <a href={a.source} target="_blank" rel="noreferrer">
                    {host(a.source)}
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!p.scenarios.length ? (
        <Empty>No twin has enough verified months to project from.</Empty>
      ) : (
        <div className="grid">
          {p.scenarios.map((sc) => (
            <article key={sc.twin} className="tile">
              <div className="tile-row">
                <span className="muted grow">If you grow like</span>
                <Pill>Estimated</Pill>
              </div>
              <h3>{sc.twin}</h3>
              <span className="muted">
                {pct(sc.monthlyGrowthPct)} a month over {sc.basedOnMonths} verified months · {sc.provider}
              </span>
              {sc.monthlyGrowthPct < 0 && <p className="muted">They shrank over those months: read this as the line to stay above, not a target.</p>}
              <div className="stats">
                {sc.mrrIn.map((m) => (
                  <Stat key={m.months} label={`In ${m.months} months`} value={eur(m.mrr, p.currency)} hint="MRR" />
                ))}
              </div>
              <a className="muted" href={sc.source} target="_blank" rel="noreferrer">
                Their verified revenue on {host(sc.source)}
              </a>
            </article>
          ))}
        </div>
      )}
      {p.endings.length > 0 && (
        <div className="tile-row">
          {p.endings.map((e) => (
            <Pill key={e.twin} tone={e.status === "acquired" ? "info" : "bad"}>
              {e.twin} {e.status === "acquired" ? "acquired" : "closed"} around month {e.endMonth}
            </Pill>
          ))}
        </div>
      )}
    </Section>
  );
}
