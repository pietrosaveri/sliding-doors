import { call } from "../session";
import { Action, category, Empty, fmtDate, host, Loading, More, Pill, Quote, useLoad } from "../kit";
import type { NewFund, WatchState } from "../types";

/**
 * Killer watch (a Keenable monitor per cause that killed a twin) and fund
 * watch (new funds in your sector). News is a signal to evaluate, never an
 * automatic change of a why-now verdict.
 */
export function MarketMonitor({ id, hasPlan }: { id: string; hasPlan: boolean }) {
  const { data: watch, error } = useLoad<WatchState>(`/startups/${id}/watch`);
  const { data: fundWatch, error: fundError } = useLoad<{ monitors: { monitorId: string; query: string; sector: string }[]; error: string | null }>(`/startups/${id}/funds/watch`);
  const { data: funds, error: fundsError } = useLoad<NewFund[]>("/funds/new");
  const signals = [...(watch?.signals ?? [])].sort((a, b) => b.at - a.at);
  const latest = signals.find((signal) => signal.result?.url);
  const mine = (funds ?? []).filter((f) => f.matchedStartupIds.includes(id));
  return (
    <section className="tile launch-monitor" aria-labelledby="market-agent-title">
      <div className="tile-row">
        <h2 id="market-agent-title" className="grow">Market watch</h2>
        {watch && <Pill tone={watch.monitors.length ? "good" : "neutral"}>{watch.monitors.length ? "Daily" : "Off"}</Pill>}
      </div>
      {latest?.result && <div className="market-headline">
        <span className="muted">{fmtDate(latest.result.publishedAt ?? latest.at)}</span>
        <a href={latest.result.url} target="_blank" rel="noreferrer">{latest.result.title || category(latest.category)}</a>
      </div>}
      <div className="tile-row">
        <Action small kind="primary" confirm={hasPlan ? "Update your positioning, sales plan and proposed tiers using the latest research? This replaces the current plan and uses a paid Claude call." : "Create your positioning, sales plan and proposed tiers? This uses a paid Claude call."}
          run={() => call(`/startups/${id}/launch/plan`, { method: "POST" })}>{hasPlan ? "Update sales plan" : "Create sales plan"}</Action>
      </div>
      <More label="Updates and settings">
        <div className="tile-row">
            <Action kind="primary" run={() => call(`/startups/${id}/watch`, { body: {} })}>
              {watch?.monitors.length ? "Update monitoring" : "Start watching"}
            </Action>
            {!!watch?.monitors.length && <Action run={() => call(`/startups/${id}/watch/trigger`, { body: {} })}>Check now</Action>}
        </div>
        {error ? (
          <Empty>{error}</Empty>
        ) : !watch ? (
          <Loading />
        ) : (
          <>
            {watch.error && <p className="action-error block">{watch.error}</p>}
            {watch.monitors.length > 0 && (
              <div className="tile-row">
                {watch.monitors.map((m) => (
                  <Pill key={m.monitorId}>
                    {category(m.category)} · {m.twin}
                  </Pill>
                ))}
              </div>
            )}
            {!signals.length ? (
              <Empty>No updates yet.</Empty>
            ) : (
              <div className="market-items">
                {signals.map((sg, i) => (
                  <article key={i} className="market-item">
                    <div className="tile-row">
                      
                      <span className="muted">
                        {category(sg.category)} · {sg.twin}
                      </span>
                    </div>
                    <h3>{sg.result?.title ?? "News found"}</h3>
                    {sg.result?.summary && <p>{sg.result.summary}</p>}
                    <span className="muted">
                      {sg.result?.publishedAt ? fmtDate(sg.result.publishedAt) : fmtDate(sg.at)}
                      {sg.result?.url && (
                        <>
                          {" · "}
                          <a href={sg.result.url} target="_blank" rel="noreferrer">
                            {host(sg.result.url)}
                          </a>
                        </>
                      )}
                    </span>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </More>

      <More label="Funding news">
        {fundWatch?.monitors.length ? <p>Watching {fundWatch.monitors.map((m) => m.sector).join(", ")}.</p> : null}
        {(fundError || fundWatch?.error) && <p className="action-error">{fundError || fundWatch?.error}</p>}
        <div className="tile-row">
            <Action kind="primary" run={() => call(`/startups/${id}/funds/watch`, { body: {} })}>
              {fundWatch?.monitors.length ? "Update" : "Start fund watch"}
            </Action>
            {!!fundWatch?.monitors.length && <Action run={() => call(`/startups/${id}/funds/watch/trigger`, { body: {} })}>Check now</Action>}
        </div>
        {fundsError ? <Empty>{fundsError}</Empty> : !funds ? (
          <Loading />
        ) : !funds.length ? (
          <Empty>No new funds spotted yet.</Empty>
        ) : (
          <div className="market-items">
            {[...mine, ...funds.filter((f) => !mine.includes(f))].map((f) => (
              <article key={f.fund + f.url} className="market-item">
                <div className="tile-row">
                  <h3 className="grow">{f.fund}</h3>
                  {mine.includes(f) && <Pill tone="good">Fits you</Pill>}
                </div>
                <span className="muted">
                  {f.size ?? "Size not stated"} · spotted {fmtDate(f.foundAt)}
                </span>
                <p>{f.focus}</p>
                {f.evidence[0] && <Quote e={f.evidence[0]} />}
              </article>
            ))}
          </div>
        )}
      </More>
    </section>
  );
}
