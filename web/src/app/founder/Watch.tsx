import { call } from "../session";
import { Action, category, Empty, fmtDate, host, Loading, Page, Pill, Quote, Section, useLoad } from "../kit";
import type { NewFund, WatchState } from "../types";

/**
 * Killer watch (a Keenable monitor per cause that killed a twin) and fund
 * watch (new funds in your sector). News is a signal to evaluate, never an
 * automatic change of a why-now verdict.
 */
export function Watch({ id }: { id: string }) {
  const { data: watch, error } = useLoad<WatchState>(`/startups/${id}/watch`);
  const { data: fundWatch } = useLoad<{ monitors: { monitorId: string; query: string; sector: string }[]; error: string | null }>(`/startups/${id}/funds/watch`);
  const { data: funds } = useLoad<NewFund[]>("/funds/new");
  const signals = [...(watch?.signals ?? [])].sort((a, b) => b.at - a.at);
  const mine = (funds ?? []).filter((f) => f.matchedStartupIds.includes(id));
  return (
    <Page title="Watch" lead="Keenable keeps reading the web for you: news about the causes that stopped your twins, and new funds in your sector.">
      <Section
        title="Killer watch"
        note={watch ? `${watch.monitors.length} causes watched daily. A result is news about the cause: read it, it doesn't change a verdict by itself.` : undefined}
        actions={
          <>
            <Action kind="primary" run={() => call(`/startups/${id}/watch`, { body: {} })}>
              {watch?.monitors.length ? "Update the watch" : "Start watching"}
            </Action>
            {!!watch?.monitors.length && <Action run={() => call(`/startups/${id}/watch/trigger`, { body: {} })}>Check now</Action>}
          </>
        }
      >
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
              <Empty>No news yet. A new monitor only finds pages published after it started.</Empty>
            ) : (
              <div className="grid grid-wide">
                {signals.map((sg, i) => (
                  <article key={i} className="tile">
                    <div className="tile-row">
                      <Pill tone="warn">Signal to evaluate</Pill>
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
      </Section>

      <Section
        title="New funds in your sector"
        note={fundWatch?.monitors.length ? `Watching for: ${fundWatch.monitors.map((m) => m.sector).join(", ")}.` : "Spot funds the day they launch, with the quote that says what they invest in."}
        actions={
          <>
            <Action kind="primary" run={() => call(`/startups/${id}/funds/watch`, { body: {} })}>
              {fundWatch?.monitors.length ? "Update" : "Start fund watch"}
            </Action>
            {!!fundWatch?.monitors.length && <Action run={() => call(`/startups/${id}/funds/watch/trigger`, { body: {} })}>Check now</Action>}
          </>
        }
      >
        {!funds ? (
          <Loading />
        ) : !funds.length ? (
          <Empty>No new funds spotted yet.</Empty>
        ) : (
          <div className="grid">
            {[...mine, ...funds.filter((f) => !mine.includes(f))].map((f) => (
              <article key={f.fund + f.url} className="tile">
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
      </Section>
    </Page>
  );
}
