import { BarChart, type Bar } from "../charts";
import { ForecastChart } from "../ForecastChart";
import { call } from "../session";
import { Action, CountUp, Empty, ErrorNote, eur, eurShort, Loading, Page, Pill, Section, STATUS, useLoad, pct } from "../kit";
import type { RevenueForecast, StartupFull } from "../types";
import type { RevenuePoint } from "../../api/types";
import "./traction.css";


/** Watcher: revenue verified sale by sale on CREEM. */
export function Traction({ id }: { id: string }) {
  const { data: s, error } = useLoad<StartupFull>(`/startups/${id}`);
  if (error) return <ErrorNote error={error} />;
  if (!s) return <Loading />;
  const t = s.traction;
  return (
    <Page
      title="Traction"
      lead="Every number comes from real sales on your CREEM store."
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
                  {t.growthPct != null && <Pill tone={t.growthPct >= 0 ? "good" : "bad"}>{pct(t.growthPct)} month over month</Pill>}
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

/** Estimates in whole euros: cents would claim a precision they don't have. */
const eurRound = (cents: number) => eur(Math.round(cents / 100) * 100);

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

/** Where you could go: our revenue 12 months ahead, by analogy with every twin that was once our size (GET /forecast). Estimates, said as such. */
function Forecast({ id }: { id: string }) {
  const { data: f, error } = useLoad<RevenueForecast>(`/startups/${id}/forecast`);
  if (error) return null;
  if (!f) return <Loading />;
  const last = f.bands[f.bands.length - 1];
  const analogs = [...f.analogs].sort((a, b) => b.weight - a.weight);
  return (
    <Section
      title="Where you could be in 12 months"
      note={`Each twin's revenue, from the month it was your size, carried forward from your ${f.ourLevel != null ? eur(f.ourLevel) : "first sale"}. Twins that look more like you today weigh more. Estimates, not promises.`}
    >
      {!f.ourLevel || !last ? (
        <Empty>{f.notes[0] ?? "No twin has enough revenue history around your size to forecast from."}</Empty>
      ) : (
        <>
          <div className="fc-summary">
            <div className="kpi">
              <span className="kpi-label">Most likely in 12 months</span>
              <span className="kpi-value">{eurRound(last.p50)}</span>
              <span className="muted">a month, the median of {f.analogs.length} twins</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Range</span>
              <span className="kpi-value">
                {eurShort(last.p10)} – {eurShort(last.p90)}
              </span>
              <span className="muted">8 in 10 futures land here</span>
            </div>
            {f.stillSelling != null && (
              <div className="kpi">
                <span className="kpi-label">Still selling in a year</span>
                <span className="kpi-value">{Math.round(f.stillSelling * 100)}%</span>
                <span className="muted">of the weighted futures</span>
              </div>
            )}
          </div>
          <div className="chart-card">
            <div className="fc-key">
              <span>
                <i className="k-you" /> You today
              </span>
              <span>
                <i className="k-median" /> Most likely
              </span>
              <span>
                <i className="k-band" /> 10–90% range
              </span>
              <span>
                <i className="k-twin" /> A twin's path
              </span>
              <span>
                <i className="k-closed" /> Closed ✕
              </span>
            </div>
            <ForecastChart f={f} />
            {f.validation.cases > 0 && (
              <span className="muted">
                Tested on {f.validation.cases} past moments of the twins: the real revenue a year later fell inside the range {f.validation.inBand} times.
              </span>
            )}
          </div>
          <ol className="analogs">
            {analogs.map((a) => {
              const end = a.closesAfter != null ? null : a.path[a.path.length - 1]!;
              return (
                <li key={a.twin}>
                  <div className="analog-who">
                    <b>{a.twin}</b>
                    <Pill tone={STATUS[a.status]?.tone}>{STATUS[a.status]?.label ?? a.status}</Pill>
                  </div>
                  <div className="analog-weight" title="How much this twin counts in the forecast">
                    <div className="deal-bar thin">
                      <i style={{ width: `${Math.max(2, (a.weight / analogs[0]!.weight) * 100)}%` }} />
                    </div>
                    <span className="muted">weighs {Math.round(a.weight * 100)}%</span>
                  </div>
                  <span className="analog-end">{end != null ? <>{eurRound(end)} <small>a month in 12 months</small></> : <span className="bad">Closed after {a.closesAfter} months</span>}</span>
                  {a.reasons.length > 0 && <p className="analog-why">{a.reasons.join(" · ")}</p>}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </Section>
  );
}
