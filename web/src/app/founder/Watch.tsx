import { call } from "../session";
import { Action, category, Empty, fmtDate, host, Loading, Page, Pill, Quote, Section, useLoad, useReveal } from "../kit";
import type { NewFund, WatchState } from "../types";
import "./watch.css";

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
  const board = useReveal<HTMLDivElement>();
  const hits = (twin: string, cat: string) => signals.filter((s) => s.twin === twin && s.category === cat);
  const lit = watch?.monitors.filter((m) => hits(m.twin, m.category).length > 0).length ?? 0;

  return (
    <Page title="Watch" lead="Keenable keeps reading the web for you: news about the causes that stopped your twins, and new funds in your sector.">
      <Section
        title="Killer watch"
        note="One monitor for each cause that stopped a twin. A light comes on when the web has news about it: read it, it doesn't change a verdict by itself."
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
            {!watch.monitors.length ? (
              <Empty>Nothing watched yet. Start watching to get news about the causes that stopped your twins.</Empty>
            ) : (
              <div ref={board.ref} className={`board ${board.className}`}>
                <div className="board-head">
                  <b>
                    {lit} of {watch.monitors.length}
                  </b>{" "}
                  causes have news · checked daily
                </div>
                <ol className="board-rows">
                  {watch.monitors.map((m, i) => {
                    const found = hits(m.twin, m.category);
                    return (
                      <li key={m.monitorId} className={found.length ? "has-news" : ""}>
                        <span className="board-light" style={{ transitionDelay: `${0.2 + i * 0.1}s` }} aria-hidden />
                        <div className="board-cause">
                          <b>{category(m.category)}</b>
                          <span className="muted">stopped {m.twin}</span>
                        </div>
                        <span className="board-query">“{m.query}”</span>
                        <span className="board-state">
                          {found.length ? <Pill tone="warn">{found.length === 1 ? "1 article" : `${found.length} articles`}</Pill> : <span className="muted">Quiet</span>}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
          </>
        )}
      </Section>

      {signals.length > 0 && (
        <Section title="What the watch found" note="Newest first. Each article is news about a cause: decide yourself whether it changes anything.">
          <ol className="news">
            {signals.map((sg, i) => (
              <li key={i}>
                <time>{sg.result?.publishedAt ? fmtDate(sg.result.publishedAt) : fmtDate(sg.at)}</time>
                <article className="tile">
                  <div className="tile-row">
                    <Pill tone="warn">{category(sg.category)}</Pill>
                    <span className="muted">the cause that stopped {sg.twin}</span>
                  </div>
                  <h3>{sg.result?.title ?? "News found"}</h3>
                  {sg.result?.summary && <p>{sg.result.summary}</p>}
                  {sg.result?.url && (
                    <a className="news-link" href={sg.result.url} target="_blank" rel="noreferrer">
                      Read on {host(sg.result.url)} ↗
                    </a>
                  )}
                </article>
              </li>
            ))}
          </ol>
        </Section>
      )}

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
          <Empty>{fundWatch?.monitors.length ? "No new funds spotted yet. A new monitor only finds pages published after it started." : "Not watching yet. Start the fund watch to hear about funds the day they launch."}</Empty>
        ) : (
          <div className="funds">
            {[...mine, ...funds.filter((f) => !mine.includes(f))].map((f) => (
              <article key={f.fund + f.url} className="fund">
                <div className="fund-who">
                  <h3>{f.fund}</h3>
                  <span className="muted">
                    {f.size ?? "Size not stated"} · spotted {fmtDate(f.foundAt)}
                  </span>
                  {mine.includes(f) && <Pill tone="good">Fits you</Pill>}
                </div>
                <div className="fund-what">
                  <p>{f.focus}</p>
                  {f.evidence[0] && <Quote e={f.evidence[0]} />}
                </div>
              </article>
            ))}
          </div>
        )}
      </Section>
    </Page>
  );
}
