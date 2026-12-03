import { call } from "../session";
import { Action, Empty, ErrorNote, eur, Loading, More, Page, Pill, Quote, Section, useLoad } from "../kit";
import type { GoToMarket, StartupFull } from "../types";

const BILLING: Record<string, string> = { monthly: "/ month", yearly: "/ year", one_time: "once" };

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
      lead="Your prices, learnt from what the twins charged and what killed them, sold through your own CREEM store."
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
          <Section title="Positioning">
            <p className="positioning">{plan.positioning}</p>
          </Section>
          {plan.goToMarket && <HowToSell gtm={plan.goToMarket} />}
          <Section title="Your tiers" note="Free tiers need no CREEM product. Paid tiers become real products with a checkout.">
            <div className="grid">
              {plan.tiers.map((t) => {
                const live = isLive(t.name);
                return (
                  <article key={t.name} className="tile">
                    <div className="tile-row">
                      <h3 className="grow">{t.name}</h3>
                      {t.price === 0 ? <Pill>Free</Pill> : live ? <Pill tone="good">Published</Pill> : <Pill tone="warn">Proposed</Pill>}
                    </div>
                    <div className="price">
                      {t.price === 0 ? "€0" : eur(t.price)} <small>{BILLING[t.billing]}</small>
                    </div>
                    <p>{t.description}</p>
                    {live?.checkoutUrl && (
                      <div className="tile-row">
                        <a className="btn btn-soft btn-sm" href={live.checkoutUrl} target="_blank" rel="noreferrer">
                          Open checkout
                        </a>
                        <span className="muted">CREEM {live.productId}</span>
                      </div>
                    )}
                    {(t.rationale || t.evidence?.length > 0) && (
                      <More label="Why this price">
                        {t.rationale && <p>{t.rationale}</p>}
                        {t.evidence?.map((e, i) => (
                          <Quote key={i} e={e} />
                        ))}
                      </More>
                    )}
                  </article>
                );
              })}
            </div>
          </Section>
        </>
      )}
    </Page>
  );
}

/** The Launcher's go-to-market: who to sell to first, through which channels, the first steps, the twins' mistakes to avoid. */
function HowToSell({ gtm }: { gtm: GoToMarket }) {
  return (
    <Section title="How to sell" note="Learnt from how the twins that survived found their first customers, and why the others died.">
      <div className="tile first-customer">
        <span className="muted">Your first customer</span>
        <p className="positioning">{gtm.firstCustomer}</p>
      </div>
      <div className="grid">
        {gtm.channels.map((c) => (
          <article key={c.channel} className="tile">
            <Pill tone="info">Channel</Pill>
            <h3>{c.channel}</h3>
            <p>{c.why}</p>
            {c.evidence.length > 0 && (
              <More label="Where this comes from">
                {c.evidence.map((e, i) => (
                  <Quote key={i} e={e} />
                ))}
              </More>
            )}
          </article>
        ))}
      </div>
      <div className="grid grid-wide">
        <article className="tile">
          <h3>First steps</h3>
          <ol className="steps">
            {gtm.firstSteps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </article>
        {gtm.avoid.length > 0 && (
          <article className="tile">
            <h3>Don't repeat</h3>
            <ul className="steps">
              {gtm.avoid.map((a, i) => (
                <li key={i}>
                  <b>{a.twin}:</b> {a.lesson}
                </li>
              ))}
            </ul>
          </article>
        )}
      </div>
    </Section>
  );
}
