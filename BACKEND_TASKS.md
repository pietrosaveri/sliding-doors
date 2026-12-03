# Backend: who does what

Three people, working in parallel: **Pietro**, **Matteo**, **Sebastiano**.

- **What** is open is listed in [PLAN.md §9 · Backend readiness backlog](PLAN.md#9-backend-readiness-backlog) (B01–B13, with acceptance criteria). This file says **who** does each item, **in what order**, and **how** to avoid stepping on each other. A few extra tasks found in review (X1–X6) are listed here only.
- The UI team builds against [API_CONTRACT.md](API_CONTRACT.md). When you add or change an endpoint or event, update the contract **in the same commit**.
- Tick the B item in PLAN.md only when its "Done when" is met.

---

## Decision first: the demo startup (still pending)

Code work does **not** depend on it: everyone can start now. These do:

| Depends on the choice | Why it can't wait forever |
|---|---|
| Keenable killer monitors | A monitor only reports pages published **after** it was created. Create them several hours before the demo |
| The real research run (B07) | Takes minutes to tens of minutes and ~100 Claude calls. Run it **once**, on the chosen startup |
| Demo data | PLAN.md: no case-specific collection before the decision |

**Decide by early afternoon at the latest.** The monitors the other team created this morning belong to *their* database (each monitor is keyed by the startup's id), so a fresh DB creates new, empty ones.

The local `.data/app.db` holds the Seizury Diary **test** seed (CREEM test stores, test-card sales, no research). It's a development fixture only, and `.data/` is git-ignored.

---

## Rules for parallel work

1. **One owner per file** (table at the bottom). If you need a change in someone else's file, ask them, or keep it to a one-line hook.
2. **New endpoints go in new route files**, not in `server/src/http/app.ts`. Create `server/src/http/routes/<area>.ts` exporting `register(app, deps)`, and add **one line** in `createApp`. Exception: Matteo's auth work (B02) has to touch existing routes in `app.ts`; he lands the middleware **first** (see M1) so everyone else builds on it.
3. **New data goes in the `research` table** (`store.saveResearch(startupId, kind, data)`): a key-value store per startup, no migrations. A new `kind` per feature. Only Sebastiano changes `db.ts` / `store.ts` schema.
4. **New live events:** `store.emit(type, payload, refs)` + a row in the contract's event table.
5. **Tests:** unit tests run offline with CREEM and Claude faked (`test/unit/fakes.ts`). Every B item needs the regression tests its "Done when" lists. Run `npm test && npm run typecheck` before pushing.
6. **Don't spend the Claude/Keenable budget twice:** expensive results are cached in the DB and refreshed only on demand.
7. Commits: no AI attribution, no signing (AGENTS.md). Pull before you push.

---

## Pietro: research pipeline and demo preparation (Scout, Launcher, Time Machine)

**Status 3 Dec:** X1, B03, B07 tooling (`npm run prep`), X2, B11 API and B12 are built and tested, offline and live. Left: run `npm run prep` on the chosen startup (B07); UI to use curves/compare (B11).

| Order | Item | What | Notes |
|---|---|---|---|
| 1 | **X1** · Twin history safe to run | `twinHistory` saves nothing until every twin is done; one failed Time Machine call (e.g. a dead twin with no `/pricing`) throws away every Claude call made so far. Catch per page and per twin, save after each twin, skip cached twins unless `force`, emit `history_progress` | **Before anyone runs history** (~90 Claude calls) |
| 2 | **B03** · Evidence required for Why-now | No grounded quote on both THEN and NOW → `unclear` with `insufficientEvidence: true`; never keep an unsupported `gone`/`weaker` | `scout.ts` |
| 3 | **B07** · Repeatable preparation flow | `POST /api/startups/:id/research/run` (background job, `202 {jobId}`) + `GET /api/jobs/:id` + `research_step` / `research_done` events; `scripts/prepare.ts --brief <file>` that creates or finds the startup, runs research in order, proposes pricing, launches products, and asks Matteo's endpoint to start monitors. Re-runnable without duplicates (find-or-create by name). Takes over `scripts/seed-demo.ts` (fixing the Playwright "browser missing" error with a clear hint) | Wait for the decision before running it on real data |
| 4 | **X2** · Launcher learns from history | Feed the twins' past price tiers into `Launcher.plan` so the rationale cites what twins charged and when | |
| 5 | **B11** · Growth curves + us vs twins | `GET /startups/:id/curves` and `/compare` (shapes in the contract), estimates distinguishable from verified revenue | needs history |
| 6 | **B12** · Backtest | `GET /api/backtests`, inputs restricted to what was knowable at the past date | last |
| — | **B06** (Claude + Keenable search, point-in-time search and Time Machine part) | Run and date the live checks; record results in PLAN.md | early, ~30 min |
| 7 | **V1** · The Conductor (voice narrator), backend | `POST /api/voice/turn` (Claude tool loop, answers as SSE: segments with scene commands + grounded sources) and `POST /api/voice/narrate` (fixed lines for live events). Founders only until B02. Design: [_docs/voice-conductor.md](_docs/voice-conductor.md) | **Built 3 Dec**, offline tests + live run. UI part is the UI team's (§5.3 of the doc) |

Owns: `src/agents/scout.ts`, `launcher.ts`, `llm.ts`, `src/clients/keenable.ts`, new `src/agents/curves.ts`, `backtest.ts`, `src/jobs.ts`, `src/http/routes/research.ts`, `scripts/prepare.ts`, `scripts/seed-demo.ts`, `src/agents/conductor.ts`, `src/agents/narration.ts`, `src/http/routes/voice.ts`.

---

## Matteo: privacy, roles and market intelligence (Keenable SELECT and Monitors)

| Order | Item | What | Notes |
|---|---|---|---|
| 1 | **B02** · Anonymity and double consent enforced in the API | Who is calling: the `X-Actor` header (`founder:<startupId>` or `investor:<investorId>`; see the contract). Middleware in `src/http/auth.ts`. Investors get codename-only startups in `GET /startups`, `GET /startups/:id`, the feed, `GET /events` and SSE until matched; founder-only actions (`intro/respond`, launch, deals, research) require that startup's founder. A founder always sees their own startup. Tests for each surface | **Land the middleware early**: it touches existing routes in `app.ts`. Tell the team when it's merged |
| 2 | **X3** · Killer watch for the demo | `GET /startups/:id/watch` (monitors + signals); create the demo startup's monitors **the moment it's chosen** (from why-now, or from hand-written indicators if research isn't done) | hours of lead time |
| 3 | **X4** · F17 real deals cached | Move the live SELECT to `POST /investors/:id/real-deals/refresh` (background); `GET` returns the cache plus stated-vs-actual focus | `GET` must answer instantly |
| 4 | **X5** · F16 twin investors ranked | `GET /startups/:id/twin-investors`: backers of surviving twins first, with `platformInvestorId` | |
| 5 | **B13** · New-fund alerts | Search monitor → deduplicated, sourced `new_fund` events matched to startups by sector; `GET /api/funds/new` | adds one poll line in `index.ts` |
| — | **B06** (SELECT + Monitors part) | Live checks, dated, in PLAN.md | |
| — | Precompute for the demo | After the decision: run X4 for the 3 investors and X5 for the startup | |

Owns: `src/http/auth.ts`, `src/clients/keenable-select.ts`, `src/agents/monitors.ts`, `src/agents/market.ts`, `src/agents/funds.ts`, `src/http/routes/market.ts`; the redaction changes in existing `app.ts` routes.

**Matteo implementation status (3 Dec):**

- **B02 backend implemented**, including compatibility with the pulled `e4367ca` research/launch refactor and privacy guards on research jobs, curves and comparisons. Missing actors still retain legacy access until the UI switches to `X-Actor` / SSE `?actor=`; then enable `REQUIRE_ACTOR=true` and complete the shared check before closing B02.
- **X3 implemented:** cached monitor/signal reads, manual indicators before research, idempotent and resumable lifecycle, paginated/deduplicated observations, generic poll errors and trigger cooldown. Creating monitors for the final case is still pending its selection.
- **X4 implemented:** cache-only fund boards, background refresh with shared paid calls, stated-vs-actual focus, preserved good cache on failure and ready/failed events. **UI:** GET now returns the documented object rather than the old array.
- **X5 implemented:** cached, sourced survivor-first ranking, distinct-twin counts, conservative name matching and unique platform-investor links.
- **B13 backend implemented:** structured, grounded new-fund extraction, sector matching, cached reads and lifecycle endpoints, signed webhooks/poll fallback, durable deduplication and actor-filtered events. **Left:** UI consumes `new_fund` and shows the station/alert; no real discovery is implied by synthetic tests.
- **B06 SELECT + Monitors passed live:** two sourced SELECT queries, killer monitor lifecycle and new-fund structured-schema lifecycle; temporary monitors removed. Results are in PLAN.md. No chosen-case precomputation was run; real or fictional final dataset is still undecided.

---

## Sebastiano: money path, CREEM and demo operations

**Status 3 Dec:** B01, B05, B04 and X6 are built and tested offline; the split rule (whole percentages) was checked live. B09 done by Pietro (capital moves outside the platform, pledged until the founder confirms; payouts estimated). Left: F9, deploy with `PUBLIC_URL`, B06 CREEM live checks.

| Order | Item | What | Notes |
|---|---|---|---|
| 1 | **B01** · Resume partially processed events | Durable per-step progress for sale events (payment → payouts → traction) and for credit grants in `agent-desk.ts` / `/webhooks/creem-platform`, so a failed step resumes without double counting. Tests: stats failure, split-deletion failure at the cap, credit-grant failure, duplicate delivery, checkout + subscription for one transaction | May need a table: `db.ts` is yours |
| 2 | **B05** · Keep the agreed split percentage | No silent 1% floor: allocate within CREEM's precision, platform cut separate, `400` with a clear message when infeasible | `domain/deal.ts` |
| 3 | **B04** · Unknown risk isn't low risk | Move `riskFromWhyNow` out of `app.ts` into `domain/deal.ts`; all-`unclear` / insufficient evidence → `high` (or the policy you choose: write it down in the contract) | |
| 4 | **B09** · Estimates vs money actually received | `split_payout` and deal recipients carry `estimated: true`; ticket `invest` stamps are `pledged` until the team decides how capital moves (outside the platform, most likely). Record the decision in PLAN.md | Contract already lists the fields |
| 5 | **X6** · Demo endpoints | `POST /startups/:id/demo-sale` (server-side test-card purchase; `sale` arrives over SSE), `GET /investors/:id/deals` (portfolio), `POST /demo/reset` (all startups), split health check every minute (`verifySplits`, nothing calls it yet); intro on a non-matching startup returns `409`, not `500` | Needed by the UI for B08 |
| 6 | F9 · Connect an existing store | Ask CREEM about the read-only sign-in; fallback `POST /startups/:id/store {creemApiKey, creemStoreId}` | |
| 7 | Deploy with `PUBLIC_URL` | HTTPS webhooks for CREEM and Keenable; polling stays as fallback | |
| — | **B06** (CREEM part) | Products, checkouts, signed events, traction, credits buy/debit/refund, split create/remove: run `npm run test:live`, record dated results in PLAN.md | |

Owns: `src/agents/watcher.ts`, `dealmaker.ts`, `matchmaker.ts`, `agent-desk.ts`, `src/clients/creem*.ts`, `src/domain/deal.ts`, `ticket.ts`, `traction.ts`, `src/platform.ts`, `src/index.ts`, `src/db.ts`, `src/store.ts`, `scripts/test-purchase.ts`, `buy-credits.ts`, `src/http/routes/demo.ts`.

---

## Ticket model v2: both directions, plans, answer guarantee (T1–T7)

The product decision is in [design/tickets.md](design/tickets.md): a ticket buys **an answer within 7 days**, not a yes; either side can send one; a "no" keeps the ticket spent and only silence gives it back; both sides choose Free, Pay as you go (credits) or a Season ticket (CREEM subscription); founders also earn tickets with verified revenue. The endpoints and events for these tasks are documented in API_CONTRACT.md. Mostly Sebastiano's files; the actor rules are Matteo's.

| Order | Item | What | Done when | Owner |
|---|---|---|---|---|
| 1 | **T1** · Ticket model v2 | `domain/ticket.ts`: `direction`, `paidWith`, `expiresAt`; status `declined`; stamp actions `invite`, `decline`; `by: "platform"` for timeouts. Existing rows (no `direction`) read as `investor_to_startup`. Keep `FARES`, add `FARES.ticket` (= intro) | Unit tests for every transition in design/tickets.md (requested → boarded / declined / returned; invest after boarded only); old tickets still load | Sebastiano |
| 2 | **T2** · A "no" is an answer | `intro/respond` with `accept: false` → `decline` stamp, status `declined`, **no** credit refund; 30-day cooldown per pair after a decline (`409`) | Decline leaves the wallet unchanged (unit + one live credits check); a second ticket within 30 days answers `409` | Sebastiano |
| 3 | **T3** · Answer guarantee | Sweep in the poll loop (`index.ts`): `requested` tickets past `expiresAt` → `return` stamp by `platform`, status `returned`, refund in what paid for it (earned ticket / allowance slot / credits via `creditAccount`, idempotency key = ticket id). `TICKET_TTL_HOURS` (default 168). `POST /demo/expire-tickets` for the stage. Event `ticket_returned` | Expired ticket refunded exactly once even if the sweep runs twice or crashes halfway (B01-style resume); answered tickets never expire | Sebastiano |
| 4 | **T4** · Startup invites an investor | New route file `routes/tickets.ts`: `POST /startups/:id/invite`, `POST /investors/:id/invite/respond`, `GET /startups/:id/tickets`. Same checks both ways: the startup's verified traction matches the investor's thesis, one open ticket per pair (`409` with the open ticket), cooldown | Tests: invite → accept → matched; invite → decline; invite when a ticket is open; invite from a non-matching startup | Sebastiano (logic), **Matteo** (actor rules: founder-only invite, investor-only respond; the investor sees the startup's name from the invite on: a redaction exception in B02) |
| 5 | **T5** · Plans and allowances | `domain/plans.ts` (the table in design/tickets.md); two subscription products on the platform store (`ensurePlatformStore`: Season ticket founder €29/month, investor €149/month); `POST /startups|investors/:id/plan/checkout`; plan from the platform webhook (`subscription.active`/`paid` → season until period end; `canceled`/`expired` → free); monthly allowance counted from tickets with `paidWith: "allowance"`; `GET /plans`; wallets add `plan` and `allowance`. Optional: free investors get `threshold_crossed` 24 h late | Live: buy a season ticket with the test card, plan flips to `season`, allowance 20; cancel → `free`. Allowance resets on the 1st | Sebastiano |
| 6 | **T6** · Founder wallet and earned tickets | Credits for startups (same pack, `POST /startups/:id/credits/checkout`, `GET /startups/:id/wallet`); earned tickets: +1 the first time verified MRR crosses €1k, €5k, €10k, then every €10k (in the watcher, after traction refresh), event `tickets_earned`. Payment order for any ticket: earned → allowance → credits, else `402` | Unit: milestones granted once each, also on redelivered sales; payment order respected; `402` when empty | Sebastiano |
| 7 | **T7** · Contract and plan | Flip each [planned] entry to [live] as it lands; update PLAN.md F15/F22 and the demo checklist ("investors have credits" → "both sides have tickets") | Contract matches the code | Whoever lands each item |

Backend verification on 3 Dec 2026 passed type checking and 183 offline tests, including ticket migration, allowance resets, invitation privacy and recovery after a lost refund response. Two CREEM sandbox checks covered a credit-pack purchase, decline with the fare retained, idempotent timeout refund, insufficient credits, and Season activation and cancellation on an upgraded platform store.

For the stage, set `TICKET_TTL_HOURS` low or call `POST /demo/expire-tickets` to show RETURNED live.

---

## Together, at the end

- **B08** (UI wiring) belongs to the UI team; our part is that every endpoint they need is live and in the contract. Check with them after lunch.
- **B10** full rehearsal with the final dataset, including a retry after a transient failure and an SSE reconnect. All three, once the P0 items are done.

## File ownership

| File | Owner |
|---|---|
| `scout.ts`, `launcher.ts`, `llm.ts`, `research.ts` (pipeline), `clients/keenable.ts`, `curves.ts`, `backtest.ts`, `jobs.ts`, `routes/research.ts`, `scripts/prepare.ts`, `scripts/seed-demo.ts`, `conductor.ts`, `narration.ts`, `routes/voice.ts` | Pietro |
| `http/auth.ts`, redaction in existing `app.ts` routes, `keenable-select.ts`, `monitors.ts`, `market.ts`, `funds.ts`, `routes/market.ts` | Matteo |
| `watcher.ts`, `dealmaker.ts`, `matchmaker.ts`, `agent-desk.ts`, `clients/creem*.ts`, `domain/deal.ts`, `ticket.ts`, `traction.ts`, `platform.ts`, `index.ts`, `db.ts`, `store.ts`, `test-purchase.ts`, `buy-credits.ts`, `routes/demo.ts` | Sebastiano |
| `domain/evidence.ts`, `domain/thesis.ts` | Ask in chat before changing |
| `http/app.ts` | Matteo for B02; everyone else: one registration line per route file. Research and launch routes now live in `routes/research.ts` |
| `http/helpers.ts` (`HttpError`, `requireStartup`, …) | Shared: add helpers, don't change existing ones without asking |
| `PLAN.md` §9 | Everyone ticks their own items |
| `API_CONTRACT.md` | Everyone, for their own endpoints and events |

## Before the demo

- [ ] Demo startup decided
- [ ] Monitors created for it (hours ahead)
- [ ] Research run once through the preparation flow and cached
- [ ] Real deals and twin investors precomputed
- [ ] P0 items B01–B05 done
- [ ] B06 live checks recorded
- [ ] Investors have credits; `POST /demo/reset` gives a clean state
- [ ] Demo sale button works, with `npm run buy -- <checkout-url>` as the fallback
- [ ] B10 rehearsal passed
