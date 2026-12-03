import type { ReactNode } from "react";
import { eur, fmtDate } from "./kit";
import type { Ticket } from "./types";
import { Ticket3DCard } from "./Ticket3D";
import "./ticket.css";

/**
 * One ticket, drawn with the Astra 3D ticket (cream: sent by the investor;
 * pale blue: an invitation from the startup). The app writes into the blank
 * face and stub; the real stamps land on top for what happened
 * (design/tickets.md).
 */
const STATUS: Record<Ticket["status"], string> = {
  requested: "Waiting for an answer",
  boarded: "Boarded",
  declined: "Declined · fare used",
  returned: "No answer · fare returned",
};

const PAID: Record<NonNullable<Ticket["paidWith"]>, string> = {
  earned: "Earned ticket",
  allowance: "Monthly allowance",
  credits: "10 credits",
};

export function TicketCard({ ticket, startupName, investorName, actions }: { ticket: Ticket; startupName: string; investorName: string; actions?: ReactNode }) {
  const fromStartup = ticket.direction === "startup_to_investor";
  const from = fromStartup ? startupName : investorName;
  const to = fromStartup ? investorName : startupName;
  const sent = ticket.stamps[0]?.at;
  const invested = ticket.value.invested;
  const stamp = ticket.status === "boarded" ? "boarded" : ticket.status === "declined" ? "declined" : ticket.status === "returned" ? "returned" : null;
  return (
    <div className="ticket-wrap">
      <Ticket3DCard
        invite={fromStartup}
        label={`Ticket from ${from} to ${to}: ${STATUS[ticket.status]}`}
        face={
          <>
            <div className="tk-route">
              <span>
                <small>From</small>
                {from}
              </span>
              <i aria-hidden>→</i>
              <span>
                <small>To</small>
                {to}
              </span>
            </div>
            <div className="tk-fields">
              <span>
                <small>Status</small>
                {STATUS[ticket.status]}
              </span>
              <span>
                <small>Fare</small>
                {ticket.paidWith ? PAID[ticket.paidWith] : "–"}
              </span>
              <span>
                <small>{ticket.status === "requested" ? "Answer by" : "Sent"}</small>
                {ticket.status === "requested" && ticket.expiresAt ? fmtDate(ticket.expiresAt) : fmtDate(sent)}
              </span>
              {invested > 0 && (
                <span>
                  <small>Invested</small>
                  {eur(invested)} <em>pledged</em>
                </span>
              )}
            </div>
            {stamp && <img className={`tk-stamp stamp-${stamp}`} src={`/images/tickets/stamp_${stamp}.png`} alt={STATUS[ticket.status]} />}
            {invested > 0 && <img className="tk-stamp stamp-funded" src="/images/tickets/stamp_funded.png" alt="Funded" />}
          </>
        }
        stub={
          <>
            <small>Ticket</small>
            <b className="tk-id">{ticket.id.slice(0, 6).toUpperCase()}</b>
          </>
        }
      />
      {actions && <div className="ticket-actions">{actions}</div>}
    </div>
  );
}
