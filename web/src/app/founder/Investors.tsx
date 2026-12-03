import { call } from "../session";
import { Action, Empty, ErrorNote, eur, fmtDate, Loading, openCheckout, Page, Pill, Section, useLoad, type PillTone } from "../kit";
import "./investors.css";
import { TicketCard } from "../TicketCard";
import { Ticket3DCard } from "../Ticket3D";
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

  const rows = investors
    .map((inv) => {
      const m = s.matches.find((x) => x.investorId === inv.id);
      const reasons = m?.check.reasons ?? [];
      return { inv, m, met: reasons.filter((r) => r.ok).length, total: reasons.length };
    })
    .sort((a, b) => Number(Boolean(b.m?.matches)) - Number(Boolean(a.m?.matches)) || b.met / (b.total || 1) - a.met / (a.total || 1));
  const ready = rows.filter((r) => r.m?.matches);
  const notYet = rows.filter((r) => !r.m?.matches);

  const row = ({ inv, m, met, total }: (typeof rows)[number]) => {
    const open = openTicket(inv.id);
    const status = MATCH[m?.status ?? "none"]!;
    return (
      <article key={inv.id} className={`fit ${m?.matches ? "is-fit" : ""}`}>
        <div className="fit-who">
          <span className="fit-avatar">{initials(inv.name)}</span>
          <div>
            <h3>{inv.name}</h3>
            <div className="fit-chips">
              {thesisChips(inv.thesis).map((c) => (
                <span key={c}>{c}</span>
              ))}
            </div>
          </div>
        </div>
        <div className="fit-score">
          <div className="fit-meter" aria-label={`${met} of ${total} criteria met`}>
            {Array.from({ length: total }, (_, i) => (
              <i key={i} className={i < met ? "on" : ""} style={{ transitionDelay: `${0.3 + i * 0.12}s` }} />
            ))}
          </div>
          <span className="fit-count">
            <b>
              {met}/{total}
            </b>{" "}
            criteria met
          </span>
          {m && (
            <ul className="checks">
              {m.check.reasons.map((r) => (
                <li key={r.rule} className={r.ok ? "ok" : "no"}>
                  <span>{r.ok ? "✓" : "✕"}</span> {reasonText(r.rule, r.detail)}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="fit-act">
          <Pill tone={status.tone}>{status.label}</Pill>
          {open?.direction === "investor_to_startup" ? (
            <>
              <span className="muted">They want to board · answer by {fmtDate(open.expiresAt)}</span>
              <div className="tile-row">
                <Action small kind="primary" run={() => call(`/startups/${id}/intro/respond`, { body: { investorId: inv.id, accept: true } })}>
                  Accept
                </Action>
                <Action small run={() => call(`/startups/${id}/intro/respond`, { body: { investorId: inv.id, accept: false } })}>
                  Decline
                </Action>
              </div>
            </>
          ) : open ? (
            <span className="muted">Invitation sent · they answer by {fmtDate(open.expiresAt)}</span>
          ) : m?.status === "matched" ? (
            <span className="muted">On board: they see your name and research.</span>
          ) : m?.matches ? (
            <Action kind="primary" run={() => call(`/startups/${id}/invite`, { body: { investorId: inv.id } })}>
              Invite on board
            </Action>
          ) : (
            <span className="muted">Your verified revenue doesn't meet their thesis yet.</span>
          )}
        </div>
      </article>
    );
  };

  return (
    <Page title="Investors" lead="Investors whose thesis your verified revenue matches. Send a ticket and get an answer within 7 days: a no keeps the fare spent, only silence gives it back.">
      {wallet && <WalletStrip wallet={wallet} founder id={id} />}

      <Section title={`Ready to invite · ${ready.length}`} note={fare ? `Your verified numbers meet their thesis. Your next ticket will use ${fare}.` : "Your verified numbers meet their thesis."}>
        {ready.length ? <div className="fits stagger">{ready.map(row)}</div> : <Empty>No investor's thesis matches your verified numbers yet.</Empty>}
      </Section>

      {notYet.length > 0 && (
        <Section title={`Not a fit yet · ${notYet.length}`} note="What's missing is marked ✕. It updates by itself as your verified sales grow.">
          <div className="fits stagger">{notYet.map(row)}</div>
        </Section>
      )}

      <Section title="Your tickets" note="Cream: an investor asked to board. Blue: you invited them.">
        {!tickets ? (
          <Loading />
        ) : !tickets.length ? (
          <Empty>No tickets yet. Invite an investor above: the ticket shows up here.</Empty>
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

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

/** Wallet summary with the two ways to get more tickets (credits or the season plan), as CREEM checkouts. */
export function WalletStrip({ wallet, founder, id }: { wallet: Wallet; founder: boolean; id: string }) {
  const base = founder ? `/startups/${id}` : `/investors/${id}`;
  const left = wallet.allowance.included - wallet.allowance.used;
  return (
    <Section title="Your tickets this month" note={`Each ticket buys an answer within 7 days. ${founder ? "Earned tickets are used first, then" : "First"} your monthly allowance, then credits.`}>
      <div className="wallet">
        <Ticket3DCard
          invite={founder}
          label={`${left} of ${wallet.allowance.included} tickets left this month`}
          face={
            <>
              <small>{wallet.plan === "season" ? "Season ticket" : "Free plan"} · tickets left this month</small>
              <span className="wallet-left">
                {left} <em>of {wallet.allowance.included}</em>
              </span>
              <span className="wallet-renew">Renews {fmtDate(wallet.allowance.resetsAt)}</span>
            </>
          }
          stub={
            <>
              {founder && (
                <span className="wallet-stub">
                  <small>Earned</small>
                  <b>{wallet.earned}</b>
                </span>
              )}
              <span className="wallet-stub">
                <small>Credits</small>
                <b>{wallet.credits ?? 0}</b>
              </span>
            </>
          }
        />
        <div className="wallet-side">
          <dl className="wallet-facts">
            {founder && (
              <div>
                <dt>Earned</dt>
                <dd>{wallet.earned} from verified sales</dd>
              </div>
            )}
            <div>
              <dt>Credits</dt>
              <dd>
                {wallet.credits ?? 0} · {wallet.fares.ticket} a ticket{founder ? "" : `, ${wallet.fares.agentQuery} an agent query`}
              </dd>
            </div>
          </dl>
          <Action run={() => openCheckout(`${base}/credits/checkout`)}>Buy {wallet.perPack} credits · €49</Action>
          {wallet.plan === "free" && (
            <Action kind="primary" run={() => openCheckout(`${base}/plan/checkout`, { plan: "season" })}>
              Get the season ticket · {founder ? "€29" : "€149"}/month
            </Action>
          )}
          <span className="muted">Payments by CREEM · {eur(4900)} per {wallet.perPack} credits</span>
        </div>
      </div>
    </Section>
  );
}
