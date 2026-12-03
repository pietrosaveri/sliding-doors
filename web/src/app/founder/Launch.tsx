import { call } from "../session";
import { Action, Empty, ErrorNote, eur, Loading, More, Page, Pill, Quote, Reveal, Route, Section, Stop, useLoad } from "../kit";
import type { Tier } from "../../api/types";
import type { GoToMarket, StartupFull } from "../types";
import "./launch.css";

const BILLING: Record<string, string> = { monthly: "per month", yearly: "per year", one_time: "one-off" };

/** Launcher: positioning and price tiers learnt from the twins, published as real CREEM products. */
export function Launch({ id }: { id: string }) {
  const { data: s, error } = useLoad<StartupFull>(`/startups/${id}`);
  if (error) return <ErrorNote error={error} />;
  if (!s) return <Loading />;
  const plan = s.research.launchPlan;
  const launched = s.research.launched ?? [];
  const isLive = (name: string) => launched.find((t) => t.name === name);
  const unpublished = plan?.tiers.filter((t) => t.price > 0 && !isLive(t.name)).length ?? 0;
  return (
    <Page
      title="Launch"
      lead="How to sell, and at what price: learnt from what the twins charged, how the survivors found customers and what killed the rest."
      actions={
        <>
          {unpublished > 0 && (
            <Action kind="primary" run={() => call(`/startups/${id}/launch`, { body: {} })}>
              Publish {unpublished} on CREEM
            </Action>
          )}
          <Action kind="outline" confirm="Ask Claude for a new plan? It replaces the current one (paid call, about a minute)." run={() => call(`/startups/${id}/launch/plan`, { body: {} })}>
            New plan with Claude
          </Action>
        </>
      }
    >
      {!plan ? (
        <Empty>No plan yet. Ask Claude for one.</Empty>
      ) : (
        <>
          <Positioning text={plan.positioning} tiers={plan.tiers} live={launched.length} gtm={plan.goToMarket} />
          {plan.goToMarket && <HowToSell gtm={plan.goToMarket} />}
          <Section title="Your price list" note="Paid tiers are real CREEM products with a checkout. Open “Why this price” to see what the twins charged.">
            <div className="tiers">
              {plan.tiers.map((t, i) => (
                <TierCard key={t.name} tier={t} rank={i} live={isLive(t.name)} />
              ))}
            </div>
          </Section>
        </>
      )}
    </Page>
  );
}

/** The plan in one look: the positioning's first sentence as the headline, the rest underneath, key numbers on the side. */
function Positioning({ text, tiers, live, gtm }: { text: string; tiers: Tier[]; live: number; gtm?: GoToMarket }) {
  const m = text.match(/^(.+?[.!?])\s+([\s\S]*)$/);
  const [head, rest] = m ? [m[1]!, m[2]!] : [text, ""];
  const paid = tiers.filter((t) => t.price > 0);
  const recurring = paid.filter((t) => t.billing !== "one_time").sort((a, b) => a.price - b.price)[0];
  return (
    <Reveal className="hero">
      <div className="hero-text">
        <span className="hero-kicker">Your positioning</span>
        <p className="hero-head">{head}</p>
        {rest && <p className="hero-rest">{rest}</p>}
      </div>
      <dl className="hero-facts stagger">
        <div>
          <dt>Price tiers</dt>
          <dd>{tiers.length}</dd>
          <span>{live} live on CREEM</span>
        </div>
        {recurring && (
          <div>
            <dt>Subscriptions from</dt>
            <dd>{eur(recurring.price)}</dd>
            <span>{BILLING[recurring.billing]}</span>
          </div>
        )}
        {gtm && (
          <div>
            <dt>Channels to try</dt>
            <dd>{gtm.channels.length}</dd>
            <span>{gtm.avoid.length} twin mistakes to avoid</span>
          </div>
        )}
      </dl>
    </Reveal>
  );
}

/** The go-to-market as a route of four stops: who, where, what first, what not to repeat. */
function HowToSell({ gtm }: { gtm: GoToMarket }) {
  let n = 0;
  return (
    <Section title="How to sell" note="Four stops, in order. Learnt from how the twins that survived found their first customers, and why the others died.">
      <Route>
        <Stop n={++n} kicker="Who buys first" title="Your first customer">
          <blockquote className="buyer">{gtm.firstCustomer}</blockquote>
        </Stop>

        <Stop n={++n} kicker="Where to find them" title={`${gtm.channels.length} channels, best first`}>
          <ol className="channels stagger">
            {gtm.channels.map((c, i) => (
              <li key={c.channel} className="channel">
                <span className="channel-n">{String(i + 1).padStart(2, "0")}</span>
                <div className="channel-body">
                  <h4>{c.channel}</h4>
                  <p>{c.why}</p>
                  {c.evidence.length > 0 && (
                    <More label={`Where this comes from · ${c.evidence.length} source${c.evidence.length > 1 ? "s" : ""}`}>
                      {c.evidence.map((e, j) => (
                        <Quote key={j} e={e} />
                      ))}
                    </More>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </Stop>

        <Stop n={++n} kicker="This month" title="Your first moves">
          <ol className="moves stagger">
            {gtm.firstSteps.map((s, i) => (
              <li key={i}>
                <span>{i + 1}</span>
                <p>{s}</p>
              </li>
            ))}
          </ol>
        </Stop>

        {gtm.avoid.length > 0 && (
          <Stop n={++n} kicker="Learnt the hard way" title="Don't repeat their mistakes">
            <div className="avoid stagger">
              {gtm.avoid.map((a, i) => (
                <article key={i}>
                  <Pill tone="bad">{a.twin}</Pill>
                  <p>{a.lesson}</p>
                </article>
              ))}
            </div>
          </Stop>
        )}
      </Route>
    </Section>
  );
}

function TierCard({ tier: t, rank, live }: { tier: Tier; rank: number; live?: { checkoutUrl: string; productId: string } }) {
  const status = t.price === 0 ? <Pill>Free</Pill> : live ? <Pill tone="good">Live on CREEM</Pill> : <Pill tone="warn">Not published</Pill>;
  return (
    <article className={`price-tier ${live ? "is-live" : ""}`}>
      <header>
        <span className="tier-rank">Tier {rank + 1}</span>
        {status}
      </header>
      <h3>{t.name}</h3>
      <div className="tier-price">
        <span>{t.price === 0 ? "€0" : eur(t.price)}</span>
        <small>{BILLING[t.billing]}</small>
      </div>
      <p className="tier-desc">{t.description}</p>
      <footer>
        {live?.checkoutUrl ? (
          <a className="btn btn-dark btn-sm" href={live.checkoutUrl} target="_blank" rel="noreferrer">
            Open checkout ↗
          </a>
        ) : (
          <span className="muted">{t.price === 0 ? "No checkout needed" : "Publish to get a checkout"}</span>
        )}
        {(t.rationale || t.evidence?.length > 0 || live) && (
          <More label="Why this price">
            {t.rationale && <p>{t.rationale}</p>}
            {t.evidence?.map((e, i) => (
              <Quote key={i} e={e} />
            ))}
            {live && <span className="muted">CREEM product {live.productId}</span>}
          </More>
        )}
      </footer>
    </article>
  );
}
