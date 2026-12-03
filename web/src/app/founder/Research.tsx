import { call } from "../session";
import { Action, category, Empty, ErrorNote, eur, fmtDate, isLesson, Loading, More, Page, Pill, Quote, RISK, Section, STATUS, useLoad, VERDICT } from "../kit";
import type { Backtest, Compare, RankedInvestor, StartupFull } from "../types";

/**
 * Scout (twins, killers, why now, history), Curves & Compare, Backtests and
 * Market intelligence (who funded the twins). Read from the cache; nothing
 * here starts a paid run unless asked.
 */
export function Research({ id }: { id: string }) {
  const { data: s, error } = useLoad<StartupFull>(`/startups/${id}`);
  if (error) return <ErrorNote error={error} />;
  if (!s) return <Loading what="Reading your research" />;
  const r = s.research;
  const dead = (r.twins ?? []).filter((t) => t.status === "dead" || t.status === "pivoted").length;
  return (
    <Page
      title="Research"
      lead="Who tried your idea, what stopped them, and whether it would stop you today. Every line links to its source."
      actions={
        <>
          {s.risk && <Pill tone={RISK[s.risk]!.tone}>{RISK[s.risk]!.label}</Pill>}
          <Action
            kind="outline"
            confirm="Run the research again where steps are missing? Missing steps call Claude and Keenable (paid) and can take minutes."
            run={() => call(`/startups/${id}/research/run`, { body: {} })}
          >
            Fill missing steps
          </Action>
        </>
      }
    >
      <Section title={`Twins: ${(r.twins ?? []).length} startups tried this`} note={`${dead} stopped or changed direction. Scout found them with Keenable search and Claude.`}>
        {!r.twins?.length ? (
          <Empty>No twins yet. Run the research to find them.</Empty>
        ) : (
          <div className="grid">
            {r.twins.map((t) => {
              const vr = r.verifiedRevenue?.[t.name];
              return (
                <article key={t.name} className="tile">
                  <div className="tile-row">
                    <h3 className="grow">{t.name}</h3>
                    <Pill tone={STATUS[t.status]?.tone}>{STATUS[t.status]?.label ?? t.status}</Pill>
                  </div>
                  <span className="muted">
                    {t.startYear ?? "?"} – {t.endYear ?? (t.status === "alive" ? "today" : "?")}
                    {t.url && (
                      <>
                        {" · "}
                        <a href={t.url} target="_blank" rel="noreferrer">
                          website
                        </a>
                      </>
                    )}
                  </span>
                  <p>{t.similarity}</p>
                  {vr && (
                    <p>
                      <Pill tone="good">Verified revenue</Pill> {eur(vr.last30Days, "USD")} in the last 30 days · {eur(vr.allTime, "USD")} all time, via {vr.provider} on{" "}
                      <a href={vr.url} target="_blank" rel="noreferrer">
                        TrustMRR
                      </a>
                    </p>
                  )}
                  {t.evidence.length > 0 && (
                    <More>
                      {t.evidence.map((e, i) => (
                        <Quote key={i} e={e} />
                      ))}
                    </More>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </Section>

      <Section title="What stopped them" note="Market causes count towards your risk. A twin's own team or money problems are lessons: shown, not scored.">
        {!r.killers?.length ? (
          <Empty>No causes found yet.</Empty>
        ) : (
          <div className="grid">
            {r.killers.map((k, i) => (
              <article key={i} className="tile">
                <div className="tile-row">
                  <h3 className="grow">{category(k.category)}</h3>
                  {isLesson(k.category) ? <Pill>Lesson</Pill> : <Pill tone="bad">Market cause</Pill>}
                </div>
                <span className="muted">
                  {k.twin}
                  {k.diedAround ? ` · around ${fmtDate(k.diedAround)}` : ""}
                </span>
                <p>{k.explanation}</p>
                {k.evidence.length > 0 && (
                  <More label="The quote behind it">
                    {k.evidence.map((e, j) => (
                      <Quote key={j} e={e} />
                    ))}
                  </More>
                )}
              </article>
            ))}
          </div>
        )}
      </Section>

      <Section title="Why now: is it still true today?" note="Each market cause, searched on the web as it was when the twin stopped, and on today's web.">
        {!r.whyNow?.length ? (
          <Empty>No verdicts yet.</Empty>
        ) : (
          <div className="grid grid-wide">
            {r.whyNow.map((v, i) => (
              <article key={i} className="tile">
                <div className="tile-row">
                  <h3 className="grow">{category(v.category)}</h3>
                  <Pill tone={VERDICT[v.verdict]?.tone}>{(v as { insufficientEvidence?: boolean }).insufficientEvidence ? "Insufficient evidence" : VERDICT[v.verdict]?.label}</Pill>
                </div>
                <span className="muted">{v.twin}</span>
                <p>{v.explanation}</p>
                <More label="Then and now">
                  <span className="muted">Then · the web as of {fmtDate(v.then.asOf)}</span>
                  {v.then.evidence.length ? v.then.evidence.map((e, j) => <Quote key={j} e={e} />) : <span className="muted">No sourced quote.</span>}
                  <span className="muted">Now · the last 18 months</span>
                  {v.now.evidence.length ? v.now.evidence.map((e, j) => <Quote key={j} e={e} />) : <span className="muted">No sourced quote.</span>}
                </More>
              </article>
            ))}
          </div>
        )}
      </Section>

      <History history={r.history} />
      <CompareSection id={id} />
      <TwinInvestors id={id} />
      <Backtests />
    </Page>
  );
}

function History({ history }: { history: StartupFull["research"]["history"] }) {
  const twins = Object.entries(history ?? {}).filter(([, snaps]) => snaps.length > 0);
  return (
    <Section title="Their websites over the years" note="Keenable Time Machine: how each twin described itself and what it charged, capture by capture.">
      {!twins.length ? (
        <Empty>No captures yet.</Empty>
      ) : (
        <div className="grid grid-wide">
          {twins.map(([name, snaps]) => (
            <article key={name} className="tile">
              <h3>{name}</h3>
              {snaps.map((s, i) => (
                <div key={i} className="snap">
                  <span className="muted">{fmtDate(s.asOf)}</span>
                  <p>{s.tagline ? `“${s.tagline}”` : "No tagline captured"}</p>
                  <span className="muted">
                    {s.priceTiers.length ? s.priceTiers.map((t) => `${t.name} ${t.price}`).join(" · ") : "No prices listed"}
                    {s.teamSize != null ? ` · team ${s.teamSize}` : ""}
                    {s.openJobs != null ? ` · ${s.openJobs} open jobs` : ""}
                  </span>
                </div>
              ))}
            </article>
          ))}
        </div>
      )}
    </Section>
  );
}

function CompareSection({ id }: { id: string }) {
  const { data, error } = useLoad<Compare & { ourRevenue?: { month: number; revenue: number; currency: string } | null }>(`/startups/${id}/compare`);
  return (
    <Section title="You and your twins at the same age" note="Month 0 is your first month with revenue on CREEM; for a twin, the first capture of its site (or its founding month on TrustMRR).">
      {error ? (
        <Empty>{error}</Empty>
      ) : !data ? (
        <Loading />
      ) : (
        <>
          <div className="tile-row">
            <Pill tone="ours">You: month {data.ourMonth}</Pill>
            {data.ourMinPrice != null && <Pill>Your lowest price {eur(data.ourMinPrice)}</Pill>}
            {data.ourRevenue && <Pill>Last month's revenue {eur(data.ourRevenue.revenue, data.ourRevenue.currency)}</Pill>}
            {data.closestTwin && <Pill tone="info">Closest by price: {data.closestTwin}</Pill>}
          </div>
          {!data.rows.length ? (
            <Empty>No twin has a usable history to compare with yet.</Empty>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Twin</th>
                  <th>At your age they were</th>
                  <th>Price then</th>
                  <th>Revenue then</th>
                  <th>After that</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => {
                  const t = row.theirsAtSameMonth;
                  const rev = (row as { theirRevenueAtSameMonth?: { revenue: number; currency: string } | null }).theirRevenueAtSameMonth;
                  return (
                    <tr key={row.twin}>
                      <td>
                        <b>{row.twin}</b> <Pill tone={STATUS[row.status]?.tone}>{STATUS[row.status]?.label}</Pill>
                      </td>
                      <td>{t ? `${t.tagline ? `“${t.tagline}”` : "No tagline"} (${fmtDate(t.asOf)}, their month ${t.month})` : "No capture"}</td>
                      <td>{t?.minPrice != null ? (t.minPrice === 0 ? "Free only" : eur(t.minPrice, currencyCode(t.currency))) : "–"}{row.priceGapPct != null ? ` (you ${row.priceGapPct >= 0 ? "+" : ""}${Math.round(row.priceGapPct)}%)` : ""}</td>
                      <td>{rev ? eur(rev.revenue, rev.currency) : "–"}</td>
                      <td>{row.monthsLeftAtOurAge != null ? `${row.stillAliveAtOurAge ? "ran" : "had"} ${row.monthsLeftAtOurAge} more months` : "–"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </>
      )}
    </Section>
  );
}

function currencyCode(c: string | null): string {
  return c === "$" ? "USD" : c === "£" ? "GBP" : "EUR";
}

function TwinInvestors({ id }: { id: string }) {
  const { data, error } = useLoad<RankedInvestor[]>(`/startups/${id}/twin-investors`);
  return (
    <Section title="Who funded your twins" note="Backers of twins that survived come first. Keenable SELECT, from funding news with sources.">
      {error ? (
        <Empty>{error}</Empty>
      ) : !data ? (
        <Loading />
      ) : !data.length ? (
        <Empty>No sourced backers found yet.</Empty>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Investor</th>
              <th>Backed</th>
              <th>Rounds</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {data.map((inv) => (
              <tr key={inv.investor}>
                <td>
                  <b>{inv.investor}</b>
                  {inv.survivorsBacked > 0 && <> <Pill tone="good">Backed a survivor</Pill></>}
                </td>
                <td>{inv.twins.map((t) => t.twin).filter((v, i, a) => a.indexOf(v) === i).join(", ")}</td>
                <td>
                  {inv.twins.map((t, i) => (
                    <div key={i} className="muted">
                      {t.rounds || "round"} {t.firstSeen ? `· ${t.firstSeen}` : ""} ·{" "}
                      <a href={t.source} target="_blank" rel="noreferrer">
                        source
                      </a>
                    </div>
                  ))}
                </td>
                <td>{inv.platformInvestorId && <Action small kind="primary" run={() => call(`/startups/${id}/invite`, { body: { investorId: inv.platformInvestorId } })}>Invite</Action>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

function Backtests() {
  const { data, error } = useLoad<Backtest[]>("/backtests");
  const right = data?.filter((b) => b.correct === true).length ?? 0;
  const wrong = data?.filter((b) => b.correct === false).length ?? 0;
  return (
    <Section title="Does the method work? Backtests" note={data ? `Replays on real companies, using only the web before the date: ${right} right, ${wrong} wrong, ${data.length - right - wrong} not assessable.` : undefined}>
      {error ? (
        <Empty>{error}</Empty>
      ) : !data ? (
        <Loading />
      ) : !data.length ? (
        <Empty>No backtests yet.</Empty>
      ) : (
        <div className="grid">
          {data.map((b) => (
            <article key={b.id} className="tile">
              <div className="tile-row">
                <h3 className="grow">{b.case.name}</h3>
                {b.correct === true ? <Pill tone="good">Right</Pill> : b.correct === false ? <Pill tone="bad">Wrong</Pill> : <Pill>Not assessable</Pill>}
              </div>
              <span className="muted">As of {fmtDate(b.asOf)}</span>
              <p>
                Predicted <b>{RISK[b.predicted.risk]?.label.toLowerCase() ?? b.predicted.risk}</b>; it then <b>{OUTCOME[b.actual.outcome] ?? b.actual.outcome}</b>.
              </p>
              <More>
                {b.predicted.reasons?.map((r, i) => (
                  <span key={i} className="muted">
                    · {r}
                  </span>
                ))}
                <p>{b.actual.explanation}</p>
                {b.actual.evidence.map((e, i) => (
                  <Quote key={i} e={e} />
                ))}
                {b.limitations[0] && <span className="muted">Limitation: {b.limitations[0]}</span>}
              </More>
            </article>
          ))}
        </div>
      )}
    </Section>
  );
}

const OUTCOME: Record<string, string> = { dead: "shut down", pivoted: "pivoted", acquired: "was acquired", alive: "is still running", unknown: "has an unknown outcome" };
