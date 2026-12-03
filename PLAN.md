# Sliding Doors: build plan

> Startups learn how to sell from the startups that came before them, and get funded by their own sales.
> Every endpoint below was checked on 2 Dec 2026 against the CREEM and Keenable OpenAPI specs.
> **Verify on the day** marks what the docs don't settle.

**Current status — 3 Dec 2026:** the team reports that `.env` now contains the CREEM, Keenable and Claude credentials. Live verification with these credentials is still pending. The demo startup has **not been chosen**; Seizury is an existing example, not the selected dataset. The repository review passed 27 offline tests, backend/frontend type checks and the frontend build, but also reproduced defects not covered by those tests. Track the remaining work in [§9 · Backend readiness backlog](#9-backend-readiness-backlog); earlier API checks and completed markers do not close these tasks.

---

## 0. The story, the product and the train world

| Act | Story beat | Product | In the train world |
|---|---|---|---|
| 1 | "We built something amazing. How the hell do you sell it?" | **Twins**: startups that already lived our future | Our train on an empty track; ghost trains of the twins appear on parallel tracks |
| 2 | "What killed them? Is it still out there?" | **Killers + Why now** | Signals along our track: red = still alive, green = gone |
| 3 | "OK, let's launch." | **Launch**: pricing from the twins, store on CREEM | A ticket office is built at our first station; ticket booths = price tiers |
| 4 | "Are we on the path of the one that made it?" | **Watch**: live sales vs twins, threats in the market | The train moves with real sales; wagons get added as revenue grows; storm clouds when a killer returns |
| 5 | "Now we need money." | **VC side**: verified profiles, alerts, twins for investors | Investor stations further down the line, each with its own threshold |
| 6 | "Match!" | **Matchmaking**: both sides can send **tickets**, see verified traction and answer on the same ticket | The investor holds a train ticket to the startup's train; frosted windows clear when both sides say yes and the investor boards |
| 7 | "Every sale pays them back." | **Revenue split** (one or more investors) | Coins fly along branch lines to each investor station; the branch decouples when the cap is reached |

---

## 1. Architecture

```
            ┌──────────────── Frontend (React + react-three-fiber) ────────────────┐
            │  Train world (3D)  ·  Founder panels  ·  VC dashboard  ·  live feed    │
            └──────────────▲───────────────────────────────▲───────────────────────┘
                           │ REST                          │ WebSocket / SSE (live events)
            ┌──────────────┴───────────────────────────────┴───────────────────────┐
            │  Backend API (TypeScript: Fastify or Hono)                            │
            │  agents: Scout · Launcher · Watcher · Matchmaker · Dealmaker          │
            │  job runner (simple queue in Postgres/SQLite) · webhook receivers    │
            └───┬──────────────┬──────────────────┬──────────────────┬─────────────┘
                │              │                  │                  │
          Keenable API    Keenable SELECT     CREEM API          LLM (Claude via the
          search, fetch,  (MCP server,        test-api.creem.io  Anthropic API, $100
          Time Machine,   select.keenable.ai) + CREEM webhooks   credits each) for
          Monitors                                               reasoning + extraction
```

- **Language:** TypeScript end to end. The official SDKs are `creem` (TS) and `keenable` (TS); Time Machine has no SDK, so use plain `fetch`.
- **DB:** Postgres or SQLite. Tables: `startups`, `twins`, `killers`, `evidence` (url + quote + captured_at), `investors`, `theses`, `matches`, `deals`, `splits`, `events`.
- **Everything has a source.** Every claim stores `{url, quote, captured_at}` and the UI shows it on click (as in bantender).
- **Precompute the heavy stuff during the day.** SELECT and Time Machine calls take seconds to minutes. The demo reads cached results, and only the "live" moments (sale, alert, split) run on stage.
- **Public URL for webhooks:** deploy the backend (boat VM, AWS, or Pietro's server). For local development, CREEM supports `delivery_mode: "cli"` with `GET /v1/webhooks/{id}/events/pending` + `POST /v1/webhooks/{id}/events/{event_id}/ack`, so no tunnel is needed.

### Demo setup with CREEM sandboxes (checked)
`POST https://test-api.creem.io/v1/sandboxes` (no key, no signup) returns `{apiKey, storeId, claimToken}`: a test store in one call. We create:
- 1 store for **the demo startup**
- 3 stores for **three investors** (split recipients must be stores or emails)
- 1 store for **us** (to sell credit packs and monthly Season tickets to both sides, and to receive our share of the split)

Every startup that joins the platform gets its own sandbox store automatically (`POST /api/startups`), with a webhook created on it.

Rules: send a named `User-Agent` (Python's default gets a 403), and each sandbox expires 7 days after creation unless someone claims it.

---

## 2. Features

Legend: **K** = Keenable, **C** = CREEM, **LLM** = our reasoning step.

### Act 1–2 · Twins, killers, Why now (for founders, and later for VCs)

| # | Feature | For | APIs | Backend | Train world |
|---|---|---|---|---|---|
| F1 | **Find the twins** | Founder | K `POST /v1/search` (`mode: "pro"`, `objective`), K SELECT (MCP `select.keenable.ai/mcp`, header `X-API-Key`, $0.10 per query) | LLM writes 5–8 queries from the startup's one-liner. SELECT turns the results into a table: `name, url, founded, category, status (alive/dead/acquired/pivoted), source`. Keep 5–8 twins | Ghost trains appear one by one on parallel tracks |
| F2 | **The twins as they were** | Founder, VC | K `POST /v1/time-machine/versions` (`url`, `collapse: "month"`), K `POST /v1/time-machine/fetch` (`urls`, `as_of`) | For each twin: list monthly captures of their home, pricing, team and careers pages, then read 4–6 of them. LLM extracts `price tiers, team size, open jobs, positioning line` per date | Time slider (station clock) under the scene. Dragging it changes the billboards at each ghost station: their prices, team, tagline at that moment |
| F3 | **Growth curves of the twins** | Founder, VC | F2 output; optional TrustMRR API (`Authorization: Bearer tmrr_…`, 10 req/min) for twins that publish verified revenue | Build a proxy curve per twin (team size, jobs, price) over time, aligned to month 0; for TrustMRR twins, use the real MRR. Every point carries a trust level: Verified / Filed / Reported / Estimated | Ghost trains move along their tracks as the slider plays. Dead ones stop at a broken track |
| F4 | **What killed them** | Founder, VC | K `POST /v1/time-machine/search` (`query: "<twin> shut down / post-mortem"`, `as_of` = just after death), K `POST /v1/search` | LLM reads post-mortems and news and assigns one or two causes from a fixed list: no channel, price too low/high, market not ready, regulation, competitor, ran out of money, team | A sign at the end of each dead track ("No channel to customers"), click for sources |
| F5 | **Why now** (is the killer still alive?) | Founder, VC | K `POST /v1/time-machine/search` (indicator **as of the death date**) + K `POST /v1/search` (same indicator **today**) | For each cause, LLM writes an indicator query (e.g. "reimbursement for digital therapeutics in Germany"), runs it in the past and now, and compares: `gone / weaker / still alive`, with quotes from both dates | Signal posts along our track: green = gone, yellow = weaker, red = still alive. Click shows "then vs now" side by side |
| F6 | **Backtest** (proof that the method works) | VC (and the jury) | K `POST /v1/time-machine/search` with `as_of` = e.g. 2021-01-01 | Run F1–F5 on 2–3 known cases "as of" a past date and show the verdict came out right. **Verify on the day:** how far back the Time Machine archive goes | A "replay" button: the world rewinds to 2021, runs, then jumps forward to show what actually happened |

### Act 3 · Launch

| # | Feature | For | APIs | Backend | Train world |
|---|---|---|---|---|---|
| F7 | **Positioning + pricing from the twins** | Founder | F2/F4 data; K `POST /v1/search` for current competitors' pricing pages | LLM proposes tiers: "twins that survived charged per seat, €X–Y; the ones that died were free + ads". Each line cites a twin | Ticket office at the first station; tiers appear as ticket booths with prices |
| F8 | **Create the store** | Founder | C `POST /v1/products` (one per tier), C `POST /v1/checkouts` | One click turns the proposed tiers into real CREEM products and a checkout link. Gen-AI products must also use Customer Credits + Moderation API (CREEM rule) | The booths open; a ticket (checkout link / QR) appears |
| F9 | **Connect an existing store (read-only)** | Founder | CREEM sign-in (OAuth at `mcp.creem.io/mcp`) with only **"View your store"** ticked → tools `get_revenue_summary`, `list_transactions`, `list_subscriptions` | **Verify at the CREEM workshop:** can an outside app use this sign-in, and for how long? Fallback for the demo: the startup's own sandbox key | The train rolls out of the depot onto the main line |

### Act 4 · Watch

| # | Feature | For | APIs | Backend | Train world |
|---|---|---|---|---|---|
| F10 | **Verified traction** | Founder, VC | C `GET /v1/stats/summary?startDate&endDate&interval` (MRR + revenue time series, cents) | Store the monthly series; compute growth, cancellations (C `GET /v1/subscriptions/search`). Totals only, never customer names | Wagons = MRR level (one per milestone), speed = growth rate |
| F11 | **Live sales** | Founder, VC | C `POST /v1/webhooks` with events `checkout.completed`, `subscription.paid`, `subscription.canceled`, `refund.created` | Webhook (HTTP when deployed, or `delivery_mode: "cli"` pulled every 3 s locally; signature checked) → dedupe on transaction id → update traction → push over SSE → check thresholds (F14) and splits (F19) | A coin pops above the train and it moves forward; at €1k / €5k / €10k a new wagon couples on |
| F12 | **You vs your twins** | Founder | F3 + F10 | Align our curve with the twins' at month 0; say which twin we're closest to | Our train runs on the main track with the ghost trains beside it; overtaking a dead one gives a little flash |
| F13 | **Killer watch** | Founder, investor who funded | K `POST /v1/monitors` (`type: "search"`, `search.query` = the killer's indicator, `schedule`, `webhook`, `output_schema`); K `type: "page"` monitors on competitors' pricing pages | Monitor results → alert: signed webhook when deployed, or pulled from `monitors.results()` every minute locally (no public URL needed). **Verify:** a search monitor starts empty and fills over minutes to hours, so create them in the morning; `POST /v1/monitors/{id}/trigger` forces a run for the demo | Storm cloud over the track; the signal turns red |

### Act 5–6 · VCs and matchmaking

| # | Feature | For | APIs | Backend | Train world |
|---|---|---|---|---|---|
| F14 | **Threshold alerts** | VC | C webhooks (F11) + our `theses` table | VC sets rules (sector, MRR ≥ X, growth ≥ Y%, churn ≤ Z%). Every sale re-checks; when a startup crosses a VC's line, alert | The investor station down the line lights up and rings a bell when a train passes its platform sign |
| F15 | **Anonymous profile + double consent** | Founder, VC | Tickets and actor-aware API (F22) | An investor can request an intro and the founder can invite an investor. The recipient's yes boards the ticket and matches the pair. A founder's invitation reveals the startup name immediately to the recipient. A decline spends the fare and starts a 30-day cooldown for the sender. Seven days without an answer returns the fare. | Frosted windows on the train; they clear on match |
| F16 | **Investors who backed your twins** | Founder, VC | K SELECT (funding rounds of each twin: `investor, round, date, source`), K `POST /v1/time-machine/search` | Join twins (with outcome) to their investors; rank investors who backed the surviving ones | Ghost trains stopped at certain stations; those stations get highlighted on our line |
| F17 | **What VCs actually fund** | Founder, VC | K SELECT over portfolio pages + funding news (`company, sector, stage, date, source`); K `POST /v1/time-machine/versions` + `/fetch` on the portfolio page | Compare the stated focus with the last 10 deals; date of the last deal; changes over time | Each station's departure board lists its real recent deals |
| F18 | **New-fund alerts** | Founder | K `POST /v1/monitors` (`type: "search"`, query "new seed fund <sector> Europe", `output_schema` {fund, size, focus, url}) | Monitor webhook → match to startups → notify | A new station is built on the map (construction animation) |

### Act 7 · Money

| # | Feature | For | APIs | Backend | Train world |
|---|---|---|---|---|---|
| F19 | **Revenue-share funding with a split** (a syndicate, not a loan: see §6.3) | Founder, investors | C `POST /v1/splits` (`type: "store"` or `"product"`, `recipients: [{recipient_type: "store", recipient_reference: <investor storeId>, amount: %}]`, up to 10 recipients, total ≤ 100%), C `GET /v1/splits/{id}`, C `DELETE /v1/splits/{id}` | Offer = amount + % + cap (e.g. 1.2×), sized from F10 traction and F5 risk. The **startup** creates the split (it needs its own key). We add up payouts from webhooks and **delete the split at the cap** (there is no cap field). We check the split still exists. CREEM takes a 2% fee on split payments | Branch lines from our track to each investor station; coins fly along them on every sale; a gauge fills to the cap, then the branch decouples |
| F20 | **Syndicate** | Investors | same as F19 with 2–3 recipients | One split, several investors, each with their own % | Three branch lines from one train |
| F21 | **Our cut** | Us | same split: add our store as a recipient (e.g. 1%) | — | A thin branch to our own small station |
| F22 | **Tickets in both directions** (backend built) | Us, VCs, founders | C one-time €49 credit pack, monthly Season subscriptions (€29 founder / €149 investor), and Customer Credits on the platform store | One open ticket per investor–startup pair. Founders spend earned tickets first, then both sides use monthly allowances and finally credits. Accept stamps BOARDED; decline stamps DECLINED; the platform stamps RETURNED and restores the original fare after the answer deadline. Opening a deal stamps INVEST on the boarded ticket (F19). Both sides have wallet, ticket list and checkout endpoints. | Both sides send and answer train tickets |
| F23 | **Credits for VCs' agents** (built) | Us, VCs' agents | same wallet as F22; agent auth with our own API token | `POST /api/investors/:id/agent-key` mints a token (stored hashed); `POST /api/agent/startups` (thesis → verified anonymous profiles) costs **1 credit** per call; `GET /api/agent/balance` | The agent looks through the windows of many trains without boarding |

---

## 3. The agents

| Agent | Features | Inputs → outputs | Sponsor APIs |
|---|---|---|---|
| **Scout** | F1–F6, F16, F17 | one-liner → twins, curves, killers, Why now, investors | K search, SELECT, Time Machine (search, versions, fetch) |
| **Launcher** | F7–F8 | twins + current competitors → tiers → CREEM products + checkout | K search, C products, checkouts (+ credits if Gen-AI) |
| **Watcher** | F10–F13, F18 | CREEM webhooks + Keenable monitor webhooks → alerts | C stats, webhooks, subscriptions · K monitors |
| **Matchmaker** | F14–F17, F22–F23 | theses + verified traction → alerts, intros on a ticket; serves VCs' agents | C webhooks, Customer Credits · K SELECT |
| **Dealmaker** | F19–F21 | accepted offer → split; tracks payouts; deletes at cap | C splits, webhooks |

Each agent is a loop: Claude with tools (our wrappers around the endpoints above), writing only to our DB. Every claim it saves must carry `{url, quote, captured_at}`, or it gets dropped (bantender's grounding check).

---

## 4. Frontend: the train world

- **Stack:** React + `@react-three/fiber` + `@react-three/drei`, flat-shaded low-poly materials, one isometric orthographic camera (like the reference images), soft shadows, a gentle tilt on hover.
- **Assets:** CC0 low-poly packs (Kenney and Quaternius have trains, rails and trees; **verify the licences on the day** and credit them in the README, as the rules require).
- **Scene:** floating islands with trees (as in reference 1). The main line runs left to right, with ghost tracks parallel behind it and investor stations further down the line. As the time slider moves forward, the season changes from autumn green to snow (we end in Lapland).
- **Panels:** a side panel opens on click (station, signal, ghost train) with the facts and their sources. Bottom bar: time slider + live feed of events (sale, alert, match, split payout).
- **Two views:** *Founder* (our line, close up) and *VC* (zoomed-out network map of many trains, filtered by thesis).
- **Fallback:** if 3D eats too much time, use the same layout as a 2.5D SVG map (an isometric projection of the same scene).

---

## 5. 90-second demo (live parts in bold)

1. (10 s) Hook: "We built a seizure predictor. Then: how do you sell it?"
2. (15 s) Twins appear as ghost trains; drag the slider to 2021, and their pricing billboards change.
3. (10 s) Signals: two killers green, one red, with sources.
4. (10 s) Launch: tiers → **CREEM products created live**.
5. (15 s) **Test purchase on stage** → coin → train moves → **investor station rings** (threshold alert).
6. (10 s) The investor **buys their ticket** to our train (CREEM credits) to ask for an intro; the founder accepts; the investor boards and the frosted windows clear: match.
7. (15 s) Three angels fund → **next test sale splits into three coins** flying to three stations.
8. (5 s) Close: "Your sales prove you. Your sales fund you."

---

## 6. To verify on the day (in this order)

1. **Keenable:** key in, Time Machine on (search, versions, fetch all work; captures go back to at least 2021). SELECT and Monitors tested live.
2. **CREEM workshop (10:30):**
   - Do splits work between **sandbox stores in test mode**? The docs say a store needs to be "active, verified, in good standing".
   - Can an outside app use the read-only "View your store" sign-in, and does the access last?
3. **CREEM product rules:** CREEM won't sell "lending / financing services". What we sell through CREEM is credits (software: verified data + matchmaking for VCs); the revenue-share deal is between startup and investor, and CREEM itself lists "investment agreements" as a split use case. Pitch it as a **revenue-share syndicate, never a loan**: no interest, no repayment schedule, investors earn only if the startup sells, and nothing is owed if sales stop. Ask CREEM whether that framing holds, and have the answer ready for Q&A. Also, "B2B data enrichment" is a *restricted* category: be ready to explain why we're analytics, not data resale.
4. **SELECT speed:** measured: 20 s to 1.5 min per query. Precompute (results are cached in the DB).
5. **Monitors:** the Seizury killer monitors were created on 3 Dec morning (they only report news published after creation).

---

## 7. Day plan (team of 3–4)

| Time | Person A: backend + CREEM | Person B: Keenable + agents | Person C: 3D frontend | Person D (if any): story, data, video |
|---|---|---|---|---|
| 09:30–11:00 | Sandboxes, products, webhooks, stats | Keys, Time Machine access, first twins for the demo startup | Scene, camera, tracks, trains | Choose the demo startup, research twins by hand |
| 11:00–14:00 | Splits, thresholds, credits | Scout: F1–F5, cache results | Ghost trains, slider, signals, panels | Check facts, write pitch |
| 14:00–16:30 | Dealmaker, live event stream | Watcher monitors, Matchmaker F16–F17 | Live coins, stations, wagons, VC view | Record backup video |
| 16:30–18:00 | Freeze, deploy, demo rehearsal | Freeze | Polish | 2-minute video on YouTube, README, submit |

---

## 8. Candidate startups for the story

Rules: must be **digital** (CREEM sells no physical goods), not on CREEM's prohibited list (this rules out face-editing AI such as **AI headshots**, as well as dating, crypto and lending), and from a market with many **twins that lived and died since ~2019** (Time Machine range to verify).

| Candidate | Why it works | Ghosts to look up with Keenable on the day | Killers we expect to test |
|---|---|---|---|
| **Seizury's diary app** (subscription, wellness, not a medical device) | The hook is real: it's our story. Digital, so CREEM can sell it | The digital-therapeutics wave: companies that had working products but couldn't get paid (e.g. Pear Therapeutics, Better Therapeutics, Akili; **verify each**) | "Nobody pays": reimbursement. Now in Europe: Germany's DiGA fast track, France's PECAN (**check what changed**). A perfect "Why now" demo |
| **Virtual office for remote teams** | Huge 2020 boom then a bust; lots of ghosts with clear causes | Pragli, Teamflow, Around, Gather (**verify fates**) | Market not ready after the hype / back to office; big players bundling (Zoom, Teams) |
| **AI writing assistant** | 2021–23 gold rush, many dead clones and a few survivors; Gen-AI on CREEM must use Customer Credits, so it shows that feature too | Jasper's decline, Copy.ai's pivot, many small clones (**verify**) | Wrapper with no moat; price crash when the model makers launched their own apps |
| **Habit / productivity app** | Classic indie-hacker category; many with public verified revenue on TrustMRR | Use TrustMRR's API to pick twins with real curves | Free competitors, low willingness to pay |

**Decision pending:** the team will choose the demo startup and announce it before real-data collection starts. The candidates above, the Seizury seed script and the story in §5 are examples to adapt after that decision.

---

## 9. Backend readiness backlog

Review date: **3 Dec 2026**. All unchecked items below are open. Check an item only after its acceptance criteria are met; code being present or an older live check is not sufficient. No application fixes were made during this review.

Priority: **P0** = correctness/privacy fixes before a shared demo; **P1** = integration, data and demo readiness; **P2** = remaining planned capabilities, to prioritise with the team.

### P0 · Reproduced defects

- [x] **B01 · Recover partially processed CREEM events** — F10–F11, F19–F23. `server/src/agents/watcher.ts` marks an event processed and records its payment before split handling and traction refresh finish. Reproduction: make the stats request fail once after a sale, then redeliver the same event; stats is called only once and traction remains missing. The platform credit path also marks events processed before granting credits (`server/src/agents/agent-desk.ts`, `server/src/http/app.ts`); audit and cover that path too.
  - **Done when:** processing progress is durable and failed steps can resume without duplicating sales, payout accounting or credit grants. Cover temporary stats failure, split deletion failure at the cap, credit grant failure, duplicate event delivery and checkout/subscription events for the same transaction. Marking only the event later is insufficient if the recorded payment still prevents recovery.
  - **Done 3 Dec (Sebastiano):** each sale runs as durable steps recorded in `processing_steps`, keyed by transaction: record + `sale` event → one payout per deal (written atomically with its marker; deals opened after the sale are skipped) → cap check (repeats until CREEM confirms the split is gone) → traction refresh. The event is marked processed only after the last step; until then pull mode leaves it unacknowledged and HTTP mode answers 500, so CREEM redelivers it. Credit packs: find-or-open the account, credit it with an idempotency key per checkout (a CREEM `409` on retry counts as already applied), announce once. `splitExists` now reports "gone" only on a 404, not on any error. Covered by `server/test/unit/recovery.test.ts` (12 tests; 10 fail on the old code). To verify live in B06: CREEM's answer to a reused credits idempotency key.

- [ ] **B02 · Enforce anonymous profiles and double consent at the API boundary** — F15. `GET /api/startups` returns real startup names without authentication; startup detail and the event feed also expose identifying information. Hiding the name only in the investor feed does not enforce anonymity.
  - **Done when:** caller identity and permissions distinguish founders from investors; investor responses and events reveal identifying details only after the relevant accepted intro. Verify lists, detail, feeds, event history and SSE, plus protection of founder-only actions. A founder must still be able to access their own startup.
  - **Implementation update — 3 Dec 2026 (Matteo):** demo-actor middleware, role/ownership guards, startup/detail redaction, investor-private resources and shared history/SSE filtering are implemented. Validation: **39 new privacy tests; all 66 offline tests and backend type checking pass**, including SSE replay, live delivery, reconnect and match visibility changes. Actor-aware requests enforce these rules now; `REQUIRE_ACTOR=true` also rejects missing actors. **Keep B02 open until the UI sends actors and strict mode is enabled/tested together.** The agreed legacy no-header mode remains temporarily available, and self-declared `X-Actor` identity is not a secure login. See `API_CONTRACT.md` for the transition, exemptions and requirements for new routes.
  - **Refactor integration — 3 Dec (Matteo):** pulled `e4367ca`; research/launch remain in `routes/research.ts`, shared errors/helpers in `http/helpers.ts`, and market routes in `routes/market.ts`. Added guards for job ownership, private curves/comparisons and paid backtest starts. The full combined test suite includes these integration checks.

- [x] **B03 · Require evidence for Why-now conclusions** — F5. `server/src/agents/scout.ts` filters invalid quotes but retains the verdict and explanation even if all evidence is removed. Reproduction: empty search results and an LLM response of `gone` produce `gone` with no evidence on either side.
  - **Done when:** a supported comparison requires grounded evidence from both THEN and NOW; otherwise return an explicit insufficient-evidence/`unclear` result and do not retain an unsupported positive conclusion. Add regression coverage for empty results, invented quotes and one-sided evidence.
  - **Done 3 Dec (Pietro):** a verdict needs a grounded quote for THEN and NOW, else `unclear` with `insufficientEvidence: true` and no unsupported explanation. Tests: empty results, invented quotes, one-sided evidence (`server/test/unit/research.test.ts`).

- [x] **B04 · Do not treat unknown risk as low risk** — F5, F19. `riskFromWhyNow` in `server/src/http/app.ts` returns `low` when all verdicts are `unclear`, because none is `still_alive`.
  - **Done when:** missing or inconclusive evidence follows an explicit conservative policy rather than implying low risk. Cover all-unclear verdicts and mixtures of supported and unsupported results, including the terms proposed from them.
  - **Done 3 Dec (Sebastiano):** `riskFromWhyNow` moved to `server/src/domain/deal.ts` with a written policy (also in API_CONTRACT.md): unsupported verdicts (`unclear` or `insufficientEvidence`) count as risky; no verdicts, no supported verdict, or half or more risky gives `high`; `low` only when every verdict is a supported `gone`. Covered by `server/test/unit/risk.test.ts`, including the terms `/offer` proposes. Note for backtests (`agents/backtest.ts` reuses this rule): an all-unclear replay now predicts `high`; since it rests on no evidence, `backtest.ts` leaves it unscored (`correct: null`, Pietro).

- [x] **B05 · Preserve the agreed syndicate percentage** — F19–F20. `splitRecipients` in `server/src/domain/deal.ts` raises every recipient to at least 1%, silently increasing the total share. Reproduction: a 6% deal with nine equally weighted investors produces a 9% investor split.
  - **Done when:** allocations preserve the agreed investor total within the provider's precision, with any platform cut shown separately; reject infeasible allocations with an actionable validation error rather than changing the agreement. Cover small/unequal weights, rounding, duplicate recipients and the recipient limit.
  - **Done 3 Dec (Sebastiano):** checked live: CREEM accepts only whole split percentages (2.5 and 33.33 get `400 "amount must be an integer number"`), so the old two-decimal rounding would also have failed outright. Investor shares are now whole percentages by largest remainder, summing exactly to `sharePct`; the platform cut is added on top. A deal that can't be kept as agreed answers `400` with what to change (fractional %, fewer points than investors, a stake rounding to 0%, duplicate stores, more than 10 recipients, total over 100%). Covered by `server/test/unit/deal-split.test.ts`.

### P1 · Integration, data and demo readiness

- [ ] **B06 · Verify the configured sponsor and model integrations live.** Credentials are now configured by the team; current live results are not yet established. Existing tests are in `server/test/live/`. Also exercise real Claude reasoning, which the scripted offline LLM does not verify.
  - **Done when:** record dated outcomes for CREEM products/checkouts, signed event delivery, traction, credit purchase/debit/refund, split creation/removal; Keenable search, point-in-time search, Time Machine, SELECT and Monitors; and Claude structured research output. Record unavailable features or required access explicitly. Use test payments and do not record credentials in results.
  - **Results, 3 Dec 2026 (Pietro: Claude + Keenable search/Time Machine):** Keenable search, point-in-time search (`query_time`), `published_after`, fetch (live and dead site) — `test/live/keenable.live.test.ts`. Time Machine search, versions, fetch (captures back to 2016 on basecamp.com; per-page `status`). Claude structured output, research quality: `test/live/research.live.test.ts` (twin history with grounded quotes per snapshot; Why-now with quotes on both dates) and a full backtest through the API (Quibi as of 2020-03-01: 5 twins, 4 verdicts, risk high, outcome dead, scored correct). Open: CREEM (Sebastiano), SELECT and Monitors (Matteo).
  - **Results, 3 Dec 2026 (Matteo: SELECT + Monitors):** two SELECT checks (twin backers and a fund's sourced recent deals) and killer-monitor create/reuse/trigger/poll/delete: `test/live/keenable.live.test.ts`, filtered to `SELECT|Monitors`, **3 passed, 7 unrelated tests skipped**. new-fund structured output schema, create/reuse, trigger cooldown, run polling and deletion: `test/live/market.live.test.ts`, **1 passed**. All temporary monitors removed; no chosen-case dataset was populated. A fresh monitor can legitimately have no news; grounded discovery, deduplication and event delivery are covered with synthetic runs offline. CREEM checks remain Sebastiano's responsibility.

- [x] **B07 · Make demo preparation work for the chosen startup and include Keenable research** — F1–F8, F13, F16. `server/scripts/seed-demo.ts` currently hardcodes Seizury, hand-written pricing and example investors; it creates CREEM test activity but does not populate twins, killers, Why now, history or twin investors. `web/src/dev/sample-research.json` is explicitly fictional development data.
  - **Done when:** after the team chooses the startup, a repeatable preparation flow accepts its brief, runs the research steps in order, caches grounded results in the database, prepares pricing/products and starts relevant monitors. Re-running can resume without duplicating stores/products or losing good results. Demonstrate using real research with `?fixture=1` disabled; keep fictional and test data clearly labelled. Do not start case-specific collection before the team's decision.
  - **Done 3 Dec (Pietro), Seizury chosen** (brief `server/briefs/seizury.json`: seizure prediction from wearable heart-rate data, plus the free SeizuryDiary). Real research cached: 6 twins (NeuroVista, Seer Medical, Epilert, MyEpi, Inepilepsy, Epsy), 5 sourced killers, 5 why-now verdicts (3 weaker, 2 unclear), Time Machine history for 2 sourced curves (dead twins' later captures ignored: their domains changed hands), 28 twin-investor rows, 5 killer monitors (first live signals: Neurava's $3.5M raise, Epiminder study update). CREEM: Seizury Predict €1,000/year launched on a fresh sandbox store; SeizuryDiary free. Traction: year-one baseline (`npm run year-one`: 300 customers, 25 a month, no churn, €25k MRR, growth = MRR growth +9.1%) plus live CREEM sales on top. Investors: 3 fictional angels with credits, thresholds at €15k/€20k MRR and one re-armed just above the current MRR (`npm run rehearse -- --arm-only`). Earlier note: built, not closed. `npm run prep -- --brief briefs/<startup>.json` finds or creates the startup, runs the research job (`POST /research/run`, progress events), launches prices unless already launched, and starts monitors; re-runs skip what's done and resume history per twin. Twins without a website get one looked up before history. `npm run seed` is now find-or-create and prints a hint when Playwright's browser is missing. **Left:** run it on the chosen startup and demonstrate with `?fixture=1` off.

- [ ] **B08 · Connect the remaining demo actions to the interface** — F1–F8, F13, F22–F23. Several research/launch endpoints exist without corresponding UI actions; wallet, credit-pack purchase and ticket management are not fully exposed.
  - **Done when:** the team can run the selected demo path, see progress/errors for long research calls, buy credits, request/answer an intro and inspect its ticket without manually editing database records. Agree which preparation steps run before the presentation and which actions run live.

- [x] **B09 · Distinguish split setup, estimated payouts and capital actually received** — F19–F21. Opening a deal creates a split and stamps the proposed investment amount on tickets; it does not transfer or verify the initial investor capital. Payout amounts are computed estimates, not payout confirmations retrieved from CREEM.
  - **Done when:** explicitly choose and document how the initial investment happens (outside the platform or through an implemented flow), and represent its status truthfully. Label computed distributions as estimates in API/UI and demo wording. Test that an opened split alone is not presented as verified receipt of capital.
  - **Done 3 Dec (Pietro). Decision: investors pay their capital to the startup directly, outside the platform** (e.g. bank transfer); the platform only creates the CREEM revenue split. Opening a deal leaves each investor's capital `pledged` (ticket `invest` stamp = pledged amount). The founder can confirm receipt (`POST /startups/:id/deals/:dealId/capital`, event `capital_confirmed`, visible to that investor and the founder); that is the founder's word, never shown as verified. Payouts are labelled `estimated: true` on deals, portfolio rows, `split_payout` and `deal_repaid`; the Conductor's lines and context say the same. Tests: `server/test/unit/capital.test.ts`. **Demo wording:** "pledged", "confirmed by the founder", "estimated payouts"; never "received" for capital.

- [ ] **B10 · Rehearse the complete flow with the final dataset.**
  - **Done when:** cached grounded research → launch → real test sale → refreshed traction → investor threshold → ticket accepted → syndicate split → next test sale → estimated distributions → split removal at the cap all work together. Also rehearse an unanswered ticket refund, retry after a transient failure and reconnect the live event stream. Record the result and any remaining limitations before calling the demo ready.
  - **Backend rehearsal passed 3 Dec (Pietro):** `npm run rehearse` runs it all on the real APIs and checks 23 points: live €1,000 test sale → MRR €25,000 → €25,083 → Brera Seed's threshold crossed live (anonymous alert on its SSE stream) → three intro tickets (ticket v2: paid from the monthly allowance), two accepted (name revealed, ticket boarded), one declined (fare stays spent) → offer from the research (medium risk, 8%, 1.25×) → real CREEM split → capital confirmed by the founder → next sale → estimated payouts on the investor's stream → split deleted at the cap → narration lines and a sourced Conductor answer. It resets and re-arms at the end. **Left:** the same run through the UI; transient-failure retry and SSE reconnect from the browser. Backtests: Pear (2022) predicted medium, Seer Medical (2023) had no sourced verdicts: both unscored, so there is no "method was right" replay for Seizury yet.

### P2 · Planned features still missing

- [ ] **B11 · Historical growth curves and startup-vs-twin comparison** — F3, F12. Historical page snapshots exist, but proxy curves, per-point trust levels and month-zero comparison are not implemented. **Done when:** sourced curves and an aligned comparison are available through the API and used by the interface; estimates are distinguishable from verified revenue.
  - **Progress 3 Dec (Pietro):** API done: `GET /api/startups/:id/curves` (points with `trust`; end month marked `estimated`) and `GET /api/startups/:id/compare` (month 0 = first CREEM revenue). **Left:** UI uses them.
- [x] **B12 · Historical backtest** — F6. **Done when:** a reproducible past-date run restricts its inputs to information available at that date and shows later outcomes separately, with sources and explicit limitations.
  - **Done 3 Dec (Pietro):** `POST /api/backtests` (background job) and `GET /api/backtests`. Predictions use only pages published and captured before `asOf`; the outcome uses only pages after it, with quotes; every result lists its limitations. Live run: Quibi as of 2020-03-01 → high risk, died → correct.
- [ ] **B13 · New-fund alerts** — F18. Killer monitors exist; a new-fund discovery/matching flow does not. **Done when:** relevant monitor results produce deduplicated, sourced fund alerts for matching startups and reach the interface.
  - **Progress 3 Dec (Matteo):** backend implemented in `agents/funds.ts` and `http/routes/market.ts`: explicit startup-scoped monitor lifecycle, structured completed-run extraction with retrieved-source/quote checks, conservative sector matching, cache-only `GET /funds/new`, signed webhooks, local/deployed poll fallback and actor-filtered `new_fund` history/SSE. Fund name + canonical source deduplicates deliveries without merging unrelated namesakes; separate articles can still describe the same fund. Offline tests cover discovery, invented/missing sources, duplicates, restart, late completed runs, privacy and SSE; live tests verify schema/lifecycle. **Left:** UI consumes the new event and displays its alert/station; selected-case monitors and final data still await the team's decision.

### Matteo · Market intelligence readiness (X3–X5)

- [x] **X3 implementation:** `GET /startups/:id/watch`, manual or why-now indicators, checkpointed create/delete/update, pagination, persistent push/pull deduplication, poll error reporting and per-monitor trigger cooldown. An observation does not automatically turn a risk verdict red. **Pending operational step:** start the final case's monitors after the dataset decision.
- [x] **X4 implementation:** fund deal boards are cache-only; explicit background refresh shares one SELECT per in-flight fund, preserves the last good cache on failure and emits ready/failed events. Focus comparison is a documented whole-phrase heuristic over the 10 most recent sourced companies; it is not semantic proof of a fund's mandate. Caches use existing settings (investor-level data cannot use startup-keyed research).
- [x] **X5 implementation:** cached ranking counts each twin once, orders surviving-twin backers first and links only uniquely matching platform investors. Unsafe/missing source URLs and mismatched companies are excluded; ambiguous names stay unlinked.
- [ ] **Demo precomputation:** populate the chosen real or clearly labelled fictional dataset, refresh the selected investor boards and start any real monitors explicitly. No speculative Seizury run or fictional-investor web lookup was performed.

**Combined validation, 3 Dec 2026:** after pulling the research refactor, **113 offline tests pass** (including privacy, market routes, source validation, retry/deduplication, signed synthetic deliveries, SELECT paging safety and SSE). Backend/frontend type checks and the frontend production build pass. Matteo's **4 live SELECT/Monitors checks pass** as recorded under B06. Changes are grouped into separate task commits; no push was requested. The team still needs to wire the new UI actions/events and choose the final dataset.
