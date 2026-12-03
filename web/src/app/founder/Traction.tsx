import { BarChart, Legend, LineChart, type Bar, type Line, type Marker } from "../charts";
import { call } from "../session";
import { Action, CountUp, Empty, ErrorNote, eur, host, Loading, Page, Pill, Section, STATUS, useLoad, pct } from "../kit";
import type { Projection, StartupFull } from "../types";
import type { RevenuePoint } from "../../api/types";
import "./traction.css";

/** Theme colours only (theme.css): periwinkle, green, slate, red. */
const SCENARIO_COLORS = ["#6f79b8", "#3fa66b", "#2b3150", "#d64545"];

/** Watcher: revenue verified sale by sale on CREEM. */
export function Traction({ id }: { id: string }) {
  const { data: s, error } = useLoad<StartupFull>(`/startups/${id}`);
  if (error) return <ErrorNote error={error} />;
  if (!s) return <Loading />;
  const t = s.traction;
  return (
    <Page
      title="Traction"
      lead="Every number comes from real sales on your CREEM store, not from a pitch deck. Investors see the same figures, verified."
      actions={
        <Action kind="outline" run={() => call(`/startups/${id}/refresh`, { body: {} })}>
          Refresh from CREEM
        </Action>
      }
    >
      {!t ? (
        <Empty>No sales yet. Publish a tier on the Launch page, then make a first sale.</Empty>
      ) : (
        <>
          <Section title="Today" note="Verified by CREEM, updated with every sale.">
            <div className="kpis">
              <div className="kpi-hero">
                <span className="kpi-label">Monthly recurring revenue</span>
                <span className="kpi-big">
                  <CountUp value={t.mrr} format={(n) => eur(Math.round(n / 100) * 100, t.currency)} />
                </span>
                <div className="kpi-tags">
                  <Pill tone="good">✓ Verified by CREEM</Pill>
                  {t.growthPct != null ? (
                    <Pill tone={t.growthPct >= 0 ? "good" : "bad"}>{pct(t.growthPct)} month over month</Pill>
                  ) : (
                    <Pill>Growth shows after your second month</Pill>
                  )}
                </div>
              </div>
              <div className="kpi-side">
                <Kpi label="Paying customers" value={t.customers} />
                <Kpi label="Active subscriptions" value={t.activeSubscriptions} />
                <Kpi label="Revenue, last 12 months" value={t.totalRevenue} money currency={t.currency} />
                <Kpi label="Churn" value={t.churnPct} suffix="%" tone={t.churnPct != null && t.churnPct > 10 ? "bad" : undefined} />
              </div>
            </div>
          </Section>

          <Section title="Revenue by month" note="Gross revenue collected each month over the last year. A yearly plan counts in full the month it's paid, but only a twelfth of it in MRR.">
            <div className="chart-card">
              <BarChart bars={monthBars(t.series, t.currency)} currency={t.currency} />
            </div>
          </Section>
        </>
      )}
      <Forecast id={id} />
    </Page>
  );
}

function Kpi({ label, value, money, currency, suffix = "", tone }: { label: string; value: number | null; money?: boolean; currency?: string; suffix?: string; tone?: "bad" }) {
  return (
    <div className={`kpi ${tone ? `kpi-${tone}` : ""}`}>
      <span className="kpi-label">{label}</span>
      <span className="kpi-value">
        {value == null ? "–" : <CountUp value={value} format={(n) => (money ? eur(Math.round(n / 100) * 100, currency) : suffix ? `${n.toFixed(1)}${suffix}` : String(Math.round(n)))} />}
      </span>
    </div>
  );
}

/** The last 12 calendar months, ending this month (or the last month with revenue), empty months included. */
function monthBars(series: RevenuePoint[], currency: string): Bar[] {
  const key = (d: Date) => `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
  const byMonth = new Map(series.map((p) => [key(new Date(p.timestamp)), p]));
  const lastTs = Math.max(Date.now(), ...series.map((p) => p.timestamp));
  const end = new Date(lastTs);
  const bars: Bar[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - i, 1));
    const p = byMonth.get(key(d));
    const month = d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
    bars.push({
      key: key(d),
      label: d.getUTCMonth() === 0 || i === 11 ? `${month} ’${String(d.getUTCFullYear()).slice(2)}` : month,
      value: p?.grossRevenue ?? 0,
      detail: p ? <span>{eur(p.netRevenue, currency)} net</span> : <span>No sales</span>,
    });
  }
  return bars;
}

/** Where you could go: your revenue read against the twins' verified revenue (TrustMRR). Estimates, said as such. */
function Forecast({ id }: { id: string }) {
  const { data: p, error } = useLoad<Projection>(`/startups/${id}/projection`);
  if (error) return null;
  if (!p) return <Loading />;
  const our = p.ourMonth;
  const horizon = our == null ? 12 : our + 12;
  const endings = p.endings.filter((e) => e.endMonth <= horizon + 12);
  const xMax = Math.max(horizon, ...endings.map((e) => e.endMonth + 1));
  const lines: Line[] = [];
  if (our != null) {
    p.scenarios.forEach((sc, i) =>
      lines.push({
        name: `If you grow like ${sc.twin}`,
        color: SCENARIO_COLORS[i % SCENARIO_COLORS.length]!,
        dashed: true,
        points: [{ x: our, y: p.ourMrr }, ...sc.mrrIn.map((m) => ({ x: our + m.months, y: m.mrr }))],
      }),
    );
    // Drawn last, so your verified point sits on top of the projections that start from it.
    // Your verified MRR today: the point every projection starts from (gross monthly revenue is on the bar chart above).
    lines.push({ name: "Your MRR today, verified", color: "#f2a03d", points: [{ x: our, y: p.ourMrr }] });
  }
  const markers: Marker[] = endings.map((e) => ({ x: e.endMonth, label: `${e.twin} ${e.status === "acquired" ? "acquired" : "closed"}`, tone: e.status === "acquired" ? "info" : "bad" }));

  return (
    <Section title="Where you could go" note="Your MRR projected with the growth your twins really had, verified by their payment provider on TrustMRR. Dashed lines are estimates; markers show when twins closed or sold.">
      {our != null && lines.length > 0 && (
        <div className="chart-card">
          <div className="forecast-head">
            <Legend items={lines.map((l) => ({ name: l.name, color: l.color, dashed: l.dashed }))} />
            <Pill tone="ours">You are in month {our}</Pill>
          </div>
          <LineChart lines={lines} markers={markers} now={our} xMax={xMax} currency={p.currency} xLabel={(m) => (m === 0 ? "Month 0" : `M${m}`)} />
        </div>
      )}
      {p.following && (
        <p className="forecast-callout">
          You are on the line of <b>{p.following.twin}</b>: ×{p.following.ratio.toFixed(2)} what they made at your age.
        </p>
      )}
      {!p.scenarios.length ? (
        <Empty>No twin has enough verified months to project from.</Empty>
      ) : (
        <div className="scenarios">
          {p.scenarios.map((sc, i) => (
            <article key={sc.twin} className="scenario" style={{ ["--c" as string]: SCENARIO_COLORS[i % SCENARIO_COLORS.length] }}>
              <div className="scenario-who">
                <span className="muted">If you grow like</span>
                <h3>{sc.twin}</h3>
                <span className={`scenario-rate ${sc.monthlyGrowthPct < 0 ? "down" : "up"}`}>
                  {sc.monthlyGrowthPct < 0 ? "↘" : "↗"} {pct(sc.monthlyGrowthPct)} a month
                </span>
                <span className="muted">
                  {sc.basedOnMonths} verified months · {sc.provider} ·{" "}
                  <a href={sc.source} target="_blank" rel="noreferrer">
                    {host(sc.source)}
                  </a>
                </span>
              </div>
              <div className="scenario-steps">
                {sc.mrrIn.map((m) => (
                  <div key={m.months}>
                    <span className="muted">In {m.months} months</span>
                    <b>{eur(m.mrr, p.currency)}</b>
                  </div>
                ))}
              </div>
              {sc.monthlyGrowthPct < 0 && <p className="scenario-note">They shrank over those months: read this as the line to stay above, not a target.</p>}
            </article>
          ))}
        </div>
      )}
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
    </Section>
  );
}
