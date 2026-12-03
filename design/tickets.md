# Tickets: the exchange between investors and startups

The template for how the two sides meet, what they pay, and what the ticket shows. The backend tasks (BACKEND_TASKS.md, T1–T7), the contract (API_CONTRACT.md, [planned] ticket entries) and the ticket assets (design/astra-prompts.md, Batch C v2) all follow this file.

## The idea in one line

A ticket buys **an answer within 7 days**, not a yes. Either side can send one. A "no" is a real answer, so the ticket stays spent; only silence gives it back.

## Plans (same three for both sides)

| Plan | Founder | Investor | Paid through CREEM |
|---|---|---|---|
| **Free** | 2 tickets / month | 2 tickets / month, alerts delayed 24 h | nothing |
| **Pay as you go** | credit packs | credit packs | one-time product: credit pack (€49 = 100 credits, live today) |
| **Season ticket** | €29 / month: 5 tickets + full twins research | €149 / month: 20 tickets + instant alerts + agent API | monthly subscription product |
| **Earned** | +1 ticket each time verified MRR crosses a milestone (€1k, €5k, €10k, then every €10k) | none | nothing: earned with sales verified by CREEM |

**One currency, one fare list.** Fares stay in `server/src/domain/ticket.ts` (`FARES`).
- Ticket (either direction): 10 credits.
- Agent query: 1 credit.

**Order of payment when sending a ticket:** earned tickets, then the monthly allowance, then credits. No allowance and no credits → `402`.

**Our revenue:**
- Season tickets and credit packs.
- A 1% platform cut on every revenue-share split (already built).

## The ticket lifecycle

```
            sender pays (earned / allowance / credits)
ISSUED ──────────────────────────────────────────────▶ waiting for an answer (7 days)
                                                         │
                 receiver says yes ──────────────────────┼──▶ BOARDED   names revealed, match
                 receiver says no  ──────────────────────┼──▶ DECLINED  ticket stays spent
                 no answer in 7 days ────────────────────┴──▶ RETURNED  paid back to the sender, in what was used
after BOARDED: deal opened ──▶ FUNDED (pledged amount; capital confirmed by the founder, as today)
```

- **Two directions, one ticket per investor–startup pair.** `investor_to_startup` (the investor asks to board) and `startup_to_investor` (the startup invites the investor on board). If one side already sent a ticket, the other side answers it instead of sending a new one.
- **Anti-spam:**
  - A ticket can only be sent when the startup's **verified** traction matches the investor's thesis (both directions).
  - Only one open ticket per pair.
  - After DECLINED, the same sender can't send again to the same receiver for 30 days.
- **Anonymity:**
  - An investor's ticket to a startup keeps the startup anonymous to the investor until BOARDED (as today).
  - A startup's invitation shows the startup's name to the investor straight away: the startup chose to reach out.
- **Who stamps what:**

| Stamp | When | By | Ticket status |
|---|---|---|---|
| `intro` (investor sends) / `invite` (startup sends) | the ticket is sent | the sender | `requested` |
| `accept` (BOARDED) | yes | the receiver | `boarded` |
| `decline` (DECLINED) | no | the receiver | `declined` |
| `return` (RETURNED) | 7 days without an answer | the platform | `returned` |
| `invest` (FUNDED) | a deal opens | the investor | stays `boarded` |

## What the ticket looks like

- **One model, two directions.**
  - Cream paper, subline `ADMIT ONE INVESTOR`: issued by the investor.
  - Pale blue paper, subline `STARTUP INVITATION · ADMIT ONE INVESTOR`: issued by the startup.
- **Printed on every ticket (part of the model):**
  - the `SLIDING DOORS RAILWAY` header;
  - the guarantee line `ANSWER GUARANTEED WITHIN 7 DAYS`;
  - the fine print `REVENUE SHARE · NOT A LOAN · PAID WITH CREEM`;
  - a serial number and barcode on the stub.
- **Written by the app** on the blank `Face` / `StubFace`:
  - FROM, TO (startup codename until boarded), CLASS (plan), FARE (what was used: earned / allowance / 10 credits), DATE, VALID UNTIL;
  - the ticket number.
- **Stamps:** BOARDED (red, round), DECLINED (charcoal, octagon), RETURNED (slate blue, "no answer"), FUNDED (green, oval). Each lands on the ticket in the UI with the stamper animation.
