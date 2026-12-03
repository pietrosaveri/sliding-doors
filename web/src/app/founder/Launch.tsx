import { useEffect, useRef } from "react";
import { MarketMonitor } from "./MarketMonitor";
import { call, useRoute } from "../session";
import { Action, Empty, ErrorNote, eur, Loading, More, Page, Pill, Quote, Reveal, Route, Section, Stop, useLoad } from "../kit";
import type { Tier } from "../../api/types";
import type { GoToMarket, StartupFull } from "../types";
import "./launch.css";

const BILLING: Record<string, string> = { monthly: "per month", yearly: "per year", one_time: "one-off" };

/** Launcher: positioning and price tiers learnt from the twins, published as real CREEM products. */
export function Launch({ id }: { id: string }) {
  const { data: s, error } = useLoad<StartupFull>(`/startups/${id}`);
  const { params } = useRoute();
  const salesRef = useRef<HTMLDivElement>(null);
  const salesRequested = params.get("section") === "how-to-sell";
  useEffect(() => {
    if (salesRequested && s) {
      salesRef.current?.focus({ preventScroll: true });
      salesRef.current?.scrollIntoView({ block: "start" });
    }
  }, [salesRequested, s?.id]);
  if (error) return <ErrorNote error={error} />;
  if (!s) return <Loading />;
  const plan = s.research.launchPlan;
  const launched = s.research.launched ?? [];
  const isLive = (name: string) => launched.find((t) => t.name === name);
  const unpublished = plan?.tiers.filter((t) => t.price > 0 && !isLive(t.name)).length ?? 0;
  return (
    <Page
      title="Launch"
      lead="Your positioning, sales plan and prices, informed by what’s changing in your market."
      actions={
        <>
          {unpublished > 0 && (
            <Action kind="primary" run={() => call(`/startups/${id}/launch`, { body: {} })}>
              Publish {unpublished} on CREEM
            </Action>
          )}
        </>
      }
    >
      <div className="launch-overview">
        {plan ? <Positioning text={plan.positioning} tiers={plan.tiers} live={launched.length} gtm={plan.goToMarket} /> :
          <Section title="Positioning"><div ref={salesRef} className="sales-destination" tabIndex={-1}><Empty>Create a sales plan to see your positioning.</Empty></div></Section>}
        <MarketMonitor id={id} hasPlan={!!plan} />
      </div>
      {plan && (
        <>
          {(plan.goToMarket || salesRequested) && <div className="sales-destination" ref={salesRef} tabIndex={-1}>
            {plan.goToMarket ? <HowToSell gtm={plan.goToMarket} /> : <Section title="How to sell"><p>This plan has no sales guidance yet. Use “Update sales plan” above to refresh it.</p></Section>}
          </div>}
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

        <Stop n={++n} kicker="This month" title="First steps">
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
