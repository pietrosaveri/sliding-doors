import { call } from "../session";
import { Action, Empty, ErrorNote, eur, fmtDate, Loading, openCheckout, Page, Pill, Section, Stat, useLoad, type PillTone } from "../kit";
import { TicketCard } from "../TicketCard";
import type { Investor, StartupFull, Ticket, Wallet } from "../types";
import { nextFare, reasonText, thesisChips } from "../wallet";

const MATCH: Record<string, { label: string; tone: PillTone }> = {
  none: { label: "Not a fit yet", tone: "neutral" },
  alerted: { label: "Alerted: you crossed their bar", tone: "info" },
  intro_requested: { label: "Ticket open", tone: "warn" },
  matched: { label: "On board", tone: "good" },
  declined: { label: "Declined", tone: "bad" },
};

/** Matchmaker for the founder: who fits, tickets both ways, and the wallet that pays for them. */
export function Investors({ id }: { id: string }) {
  const { data: s, error } = useLoad<StartupFull>(`/startups/${id}`);
  const { data: investors } = useLoad<Investor[]>("/investors");
  const { data: tickets } = useLoad<Ticket[]>(`/startups/${id}/tickets`);
  const { data: wallet } = useLoad<Wallet>(`/startups/${id}/wallet`);
  if (error) return <ErrorNote error={error} />;
  if (!s || !investors) return <Loading />;
  const name = s.name ?? s.codename;
  const fare = wallet ? nextFare(wallet, true) : null;
  const openTicket = (investorId: string) => tickets?.find((t) => t.investorId === investorId && t.status === "requested");

  return (
    <Page title="Investors" lead="Investors whose thesis your verified revenue matches. Send a ticket and get an answer within 7 days: a no keeps the fare spent, only silence gives it back.">
      {wallet && <WalletStrip wallet={wallet} founder id={id} />}

      <Section title="Who fits" note={fare ? `Your next ticket will use ${fare}.` : undefined}>
        <div className="grid grid-wide">
          {investors.map((inv) => {
            const m = s.matches.find((x) => x.investorId === inv.id);
            const open = openTicket(inv.id);
            return (
              <article key={inv.id} className="tile">
                <div className="tile-row">
                  <h3 className="grow">{inv.name}</h3>
                  <Pill tone={MATCH[m?.status ?? "none"]!.tone}>{MATCH[m?.status ?? "none"]!.label}</Pill>
                </div>
                <div className="tile-row">
                  {thesisChips(inv.thesis).map((c) => (
                    <Pill key={c}>{c}</Pill>
                  ))}
                </div>
                {m && (
                  <ul className="checks">
                    {m.check.reasons.map((r) => (
                      <li key={r.rule} className={r.ok ? "ok" : "no"}>
                        <span>{r.ok ? "✓" : "✕"}</span> {reasonText(r.rule, r.detail)}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="tile-row">
                  {open?.direction === "investor_to_startup" ? (
                    <>
                      <span className="muted grow">They want to board · answer by {fmtDate(open.expiresAt)}</span>
                      <Action small kind="primary" run={() => call(`/startups/${id}/intro/respond`, { body: { investorId: inv.id, accept: true } })}>
                        Accept
                      </Action>
                      <Action small run={() => call(`/startups/${id}/intro/respond`, { body: { investorId: inv.id, accept: false } })}>
                        Decline
                      </Action>
                    </>
                  ) : open ? (
                    <span className="muted">Invitation sent · they answer by {fmtDate(open.expiresAt)}</span>
                  ) : m?.status === "matched" ? (
                    <span className="muted">On board: they see your name and research.</span>
                  ) : m?.matches ? (
                    <Action small kind="primary" run={() => call(`/startups/${id}/invite`, { body: { investorId: inv.id } })}>
                      Invite on board
                    </Action>
                  ) : (
                    <span className="muted">Your verified revenue doesn't meet their thesis yet.</span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </Section>

      <Section title="Your tickets" note="Cream: an investor asked to board. Blue: you invited them.">
        {!tickets ? (
          <Loading />
        ) : !tickets.length ? (
          <Empty>No tickets yet.</Empty>
        ) : (
          <div className="grid grid-wide">
            {tickets.map((t) => (
              <TicketCard key={t.id} ticket={t} startupName={name} investorName={t.investorName ?? "Investor"} />
            ))}
          </div>
        )}
      </Section>
    </Page>
  );
}

/** Wallet summary with the two ways to get more tickets (credits or the season plan), as CREEM checkouts. */
export function WalletStrip({ wallet, founder, id }: { wallet: Wallet; founder: boolean; id: string }) {
  const base = founder ? `/startups/${id}` : `/investors/${id}`;
  const left = wallet.allowance.included - wallet.allowance.used;
  return (
    <Section
      title="Wallet"
      actions={
        <>
          <Action run={() => openCheckout(`${base}/credits/checkout`)}>Buy {wallet.perPack} credits · €49</Action>
          {wallet.plan === "free" && (
            <Action kind="dark" run={() => openCheckout(`${base}/plan/checkout`, { plan: "season" })}>
              Get the season ticket · {founder ? "€29" : "€149"}/month
            </Action>
          )}
        </>
      }
    >
      <div className="stats">
        <Stat label="Plan" value={wallet.plan === "season" ? "Season" : "Free"} />
        <Stat label="This month" value={`${left} of ${wallet.allowance.included}`} hint={`Tickets left · renews ${fmtDate(wallet.allowance.resetsAt)}`} />
        {founder && <Stat label="Earned" value={wallet.earned} hint="Tickets earned with verified sales" />}
        <Stat label="Credits" value={wallet.credits ?? 0} hint={`${wallet.fares.ticket} per ticket${founder ? "" : ` · ${wallet.fares.agentQuery} per agent query`}`} />
      </div>
      <span className="muted">Payments by CREEM. Credits {eur(4900)} per {wallet.perPack}.</span>
    </Section>
  );
}
