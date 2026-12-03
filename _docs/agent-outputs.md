# Our agents and what they return

What each backend agent does, when it runs, and what it gives back, as of 3 Dec 2026 (after the Seizury preparation, the new risk policy and ticket v2). Exact JSON shapes and endpoints are in [API_CONTRACT.md](../API_CONTRACT.md); this file explains what the data means, how much of it there is, and how far to trust it.

## Overview

| Agent | Owner | Does | Runs | Uses |
|---|---|---|---|---|
| [Scout](#scout) | Pietro | Twins, what killed them, whether those causes still hold, the twins' pages over time | Before the demo (minutes) | Keenable search, Time Machine, Claude |
| [Forecast](#forecast) | Sebastiano | Our revenue for the next 12 months by analogy with the twins, weighted by what still holds today | Instantly, from stored research | none |
| [Curves and compare](#curves-and-compare) | Pietro | The twins' growth over time; us vs the twins at the same age | Instantly, from stored data | none |
| [Backtester](#backtester) | Pietro | Replays the method on a real company as of a past date | Before the demo (minutes) | Keenable, Claude |
| [Launcher](#launcher) | Pietro | Price tiers learned from the twins, created as real CREEM products | Before the demo | Keenable, Claude, CREEM |
| [Watcher](#watcher) | Sebastiano | Every sale: verified traction, payouts, investor checks | Live, every few seconds | CREEM |
| [Matchmaker](#matchmaker) | Sebastiano | Theses vs traction, alerts, anonymous profiles | Live | none |
| [Dealmaker](#dealmaker) | Sebastiano | Revenue-share split, estimated payouts, removal at the cap | Live | CREEM splits |
| [Tickets and wallets](#tickets-and-wallets) | Matteo (ticket v2), Sebastiano | Tickets in both directions with a 7-day answer guarantee; plans, allowances, credits and earned tickets for both sides; paid queries for investors' AI agents | Live | CREEM Customer Credits and subscriptions |
| [Killer watch](#killer-watch) | Matteo | News that a cause that killed a twin is coming back | Daily monitors, pulled every minute | Keenable Monitors |
| [Market intelligence](#market-intelligence) | Matteo | What funds actually invest in; who backed our twins | On demand (20 s to 1.5 min), then cached | Keenable SELECT |
| [Fund watch](#fund-watch) | Matteo | Newly launched funds that match our sector | Daily monitor | Keenable Monitors |
| [Conductor and narration](#conductor-and-narration) | Pietro | Spoken answers with scene moves; a spoken line for live events | Live | Claude, Keenable |

## Rules every agent follows

- **Every research claim has a source.** Claims carry `evidence: { url, quote, capturedAt, publishedAt }[]`. A quote is kept only if its words appear on a page Keenable actually returned (`server/src/domain/evidence.ts`); otherwise the claim is dropped before it is stored. So anything the UI receives can be shown with its quote and link.
- **Expensive work runs once and is cached.** Research results live in the database (`research` table, one entry per startup and step). Reading them is instant; recomputing costs Claude and Keenable calls. Live demo moments never wait on research.
- **Numbers say what they are.**
  - *Verified*: MRR, subscribers, revenue, churn come from CREEM's own aggregates. **Exception:** a startup can carry a first-year baseline that is demo data, not verified (see [Watcher](#watcher)).
  - *Estimated*: split payouts and repayment progress are computed by us; CREEM doesn't report split payouts.
  - *Pledged / confirmed*: investor capital is paid outside the platform; it's "pledged" until the founder confirms it arrived.
  - *Reported / estimated*: twin curves come from the twins' own pages or from our approximation, never from their revenue.
- **Investors see startups anonymously until both sides say yes.** The API filters names, research and events by who is asking (`X-Actor`). An unmatched investor gets a codename, sector, country and verified traction only.

---

## Scout

Finds the startup's historical twins and learns from them. It runs as a research job (`POST /startups/:id/research/run`, or `npm run prep`), step by step, saving each step as soon as it finishes; a stopped run keeps what it already paid for. Steps already stored are skipped unless `force`.

**Input:** the startup's brief: name, one-liner, sector, country.

### Twins

Startups that tried the same idea or business model years before, dead ones first.

| Field | Meaning |
|---|---|
| `name`, `url` | The company and its own website. When the search didn't show it, it is looked up: only a domain matching the twin's name counts, and when several match (hasura.com, hasura.io), the one Time Machine captured over the most months wins |
| `status` | `dead`, `pivoted`, `acquired`, `alive` or `unknown` |
| `startYear`, `endYear` | When it started and ended, if the sources say |
| `similarity` | One sentence: how it resembles our startup |
| `evidence` | At least one quote |

**How much:** up to 6, of which at most 2 still operating (both enforced). The fallen come first; the survivors are kept as green signals next to them. **Event:** `twins_found`.

### Killers

Why each dead, pivoted or acquired twin failed or stalled. Four searches per twin: "shut down why", "post-mortem lessons", "bankruptcy administration liquidation recall" and "closed discontinued acquired layoffs" (with the sector, so short names stay unambiguous), plus the quotes that made it a twin.

| Field | Meaning |
|---|---|
| `twin` | Which twin |
| `category` | One of nine fixed causes: no distribution channel, nobody pays, price, market not ready, regulation, competition, ran out of money, technology, team |
| `explanation` | One or two plain sentences |
| `diedAround` | When it failed (ISO date), if stated |
| `evidence` | Quotes |

**How much:** up to 3 per dead, pivoted or acquired twin, most important first; none when the sources don't say why. **Event:** `killers_found`.

**Market causes vs lessons.** Seven categories are *market causes* (no distribution channel, nobody pays, price, market not ready, regulation, competition, technology): they get a why-now verdict and count in the risk. `team` and `ran_out_of_money` are the twin's own lessons: shown, but not checked by why-now and not scored.

### Why now

For each killer that is a market cause: is it still out there? Claude writes one indicator search (e.g. "digital therapeutics reimbursement Germany"), which runs for two moments. **Then** (`then.asOf` = `diedAround`, or mid-year of the twin's end year): the web as it stood at that date, plus pages published before it (old pages were often crawled later). **Now**: pages published in the last 18 months.

| Field | Meaning |
|---|---|
| `twin`, `category`, `indicator` | The killer and the search used to measure it |
| `then: { asOf, evidence }`, `now: { evidence }` | Quotes from each moment |
| `verdict` | `gone`, `weaker`, `still_alive` or `unclear` |
| `explanation` | Two sentences: then vs now |
| `insufficientEvidence` | `true` when either side had no grounded quote; the verdict is then forced to `unclear` |

**How much:** one per market-cause killer. **Event:** `why_now_ready`. These verdicts, with the surviving twins, set the risk (see [Dealmaker](#dealmaker)).

### Twins' history

Each twin's own website as Keenable's Time Machine captured it over the years: home, pricing, about, careers, jobs and team pages, at up to 5 moments spread across the captured months. For a dead twin, captures after its end year are ignored: its domain often belongs to someone else by then.

| Field | Meaning |
|---|---|
| `asOf` | When the pages were captured |
| `tagline` | The site's positioning line, verbatim |
| `priceTiers` | `{ name, price }` as written ("$29/month", "Free") |
| `teamSize`, `openJobs` | Only when the pages state a number (open jobs: the roles a careers or jobs page lists) |
| `sources`, `evidence` | The captured pages used, and quotes |

**How much:** up to 5 snapshots per twin, keyed by twin name. Twins without a website, never captured, or captured only after they closed have none. Slow (about 90 Claude calls for 6 twins); it resumes twin by twin. **Event:** `history_progress` per twin.

**Quality depends on the startup chosen:** billboards are only as good as the twins' captured pricing pages (see [possible_startups.md](possible_startups.md)).

### Twins' revenue history

Each twin's revenue month by month, from its start to its end (or today). It builds on TrustMRR (`verified_revenue`) and fills the rest from archived pages and the web.

| Kind of month | Where it comes from | Trust |
|---|---|---|
| Payment-provider months | The twin's TrustMRR page (last 12 months) and archived copies of it in Keenable Time Machine (older months) | `verified` |
| Verified totals (`checkpoints`) | All-time revenue on the live page and on each archived copy; the months between two totals must add up to their difference | verified |
| Reported figures | MRR, ARR, a month's or a year's revenue published on the web, found with Keenable and read by Claude | `reported` |
| Everything else | Interpolated between known months, scaled to the verified totals; a stretch with only a total is a flat average (`basis: "average_of_total"`) | `estimated` |

A reported figure is kept only if its quote is on the retrieved page, contains the number, and names the twin (so "AI Suite" can't lend its revenue to "AI SuitUp"). When two sources put the same month far apart, the notes say so.

**What a real run gives (3 Dec 2026):**
- **AI SuitUp** (on TrustMRR via Stripe): 14 verified months (two more from an archived copy) and 5 verified totals; all months add up to its $649k all-time revenue. Before November 2025 no dated figure exists on the web, so 2023–2025 is a flat average of the verified total.
- **Photo AI** (not on TrustMRR): 11 reported figures trace its real path: $62k a month (Jul 2023), $161k (Sep 2024), $150k (Sep 2025), $68k (Nov 2026).
- **HeadshotPro** (not on TrustMRR): 9 reported figures, with one disagreement flagged (mid-2023).

Quality depends on how much the twins' founders published: build-in-public founders give real curves, small quiet ones only verified totals.

**Twins with no figure, and variability (step `revenue_fill`, no API calls).** A twin with no revenue figure at all gets an estimate from the twins with data: their typical curve by age, over its own lifetime (a twin that closed at half that level, fading to zero by its closure), labelled `estimated`. Estimated months then get the month-to-month variability that real months show in this market, measured on the twins' real consecutive months and capped at ±30% for estimates (Studiolo, 3 Dec 2026: measured ±49% on 11 real months, mostly AI SuitUp's verified Stripe months, so capped at ±30%). The twins mostly sell one-time purchases, which swing more than subscriptions. The individual peaks in estimated months are illustrative, not events. Real months are never changed, and every stretch between verified totals still adds up.

### Favors, favors now, new factors

The other half of the twins' stories, and what changed since.

- **Favors**: what made each twin grow, dead ones included (they grew before they died): a distribution channel that worked, customers willing to pay, a pricing model that fit, market timing, a regulatory tailwind, weak competition, an enabling technology, funding, the team. Up to 3 per twin, each with quotes.
- **Favors now**: for each favor that is a market condition (not `funding` or `team`), the same then-vs-now check Why now does for killers: `still_available`, `weaker`, `gone` or `unclear` (forced when either side has no grounded quote).
- **New factors**: what today's market has that none of the twins faced, from pages of the last 18 months: new killers (a new kind of competitor, a new rule, prices falling) and new favors (a new channel, cheaper technology). Each with quotes; anything already in a twin's story is left out.

**Events:** `favors_found`, `favors_now_ready`, `new_factors_found`.

### Twins' investors

Who funded each twin, read with Keenable SELECT from funding news; one row per twin and investor, with rounds, first seen and a source. Ranked by [Market intelligence](#market-intelligence).

---

## Curves and compare

Pure calculations over the stored history and our traction: no API calls, instant.

**Curves** (`GET /startups/:id/curves`): each twin's points over time, aligned to month 0 (the first month Time Machine captured its site).

| Field | Meaning |
|---|---|
| `points[]` | `month`, `asOf`, `teamSize`, `openJobs`, `minPrice` (lowest paid price in minor units, `0` = only free, `null` = none found), `currency`, `tagline`, `trust`, `source` |
| `trust` | `reported` (from its own pages) or `estimated` (our approximation); `verified` and `filed` exist in the type but nothing produces them yet |
| `endMonth` | When it ended (mid-year of its end year, so `estimated`), `null` while alive |

**Compare** (`GET /startups/:id/compare`): our month 0 is our first month with revenue on CREEM. For each twin: what it looked like at our age, whether it was still alive then, months it had left, and the gap between our lowest price and theirs. `closestTwin` is the one with the smallest price gap. Answers `409` before our first sale.

These track team size and price, **not revenue**: present them as "reported" or "estimated".

---

## Forecast

Our revenue for the next 12 months, by analogy with the twins (`GET /startups/:id/forecast`, `agents/forecast.ts`). It is computed, not generated: no model call, and the same research always gives the same forecast.

1. **Our level**: our CREEM-verified monthly revenue now.
2. **One future per twin**: the month each twin was our size (on the way up when possible); what it did over the next 12 months, applied to our level. A twin that closed goes to zero.
3. **Weights**: size fit × data quality (verified months count fully, flat averages almost nothing) × relevance today (a killer or favor of that twin that still holds counts ×1.3, one that is gone ×0.7; each new killer adds 15% to the failures, each new favor to the successes). Matching prefers months with real data over assumed launch ramps. Each future lists its reasons in plain words.
4. **Output**: a band per month (pessimistic, median, optimistic: 10th, 50th, 90th weighted percentile), the share of futures still selling after 12 months, the twins behind it, and the twins' curves shifted onto our timeline for the chart.
5. **Validation**: each twin forecast from its own past using only the others, at real months with a real month 12 later; it reports how often reality fell inside the band and the median error. The factor verdicts are today's, so it isn't fully blind to hindsight.

What it is not: a probability that the startup succeeds, or a model trained on many startups. With a handful of twins, the band is wide and should be shown as such. Twins in USD are compared at a fixed rate, stated in the output.

## Backtester

Proof that the method works: runs twins, killers and why-now on a real company **as of a past date**, using only pages published and captured before it, then checks what actually happened from pages published after it.

| Field | Meaning |
|---|---|
| `case` | The company and the date replayed |
| `predicted` | Risk level, twins, killers and verdicts as of that date, plus the survivors, the risk score and its reasons (missing on older results) |
| `actual` | Outcome (`dead`, `pivoted`, `acquired`, `alive`, `unknown`), explanation, quotes |
| `correct` | `true`/`false` (high risk vs died or pivoted, low risk vs survived or bought); `null` when the risk was medium, there was no sourced signal at all, or the outcome is unknown. `dead` includes bankruptcy or liquidation even if the assets were then sold; `acquired` means bought as a going business |
| `limitations` | What the replay can't rule out (e.g. Claude's own knowledge of the future) |

Runs in the background (`POST /backtests`, events `backtest_step` / `backtest_done`); results are cached and listed by `GET /backtests`. At most 4 causes are checked per replay.

---

## Launcher

Turns what the twins teach into positioning and up to three price tiers, then creates them on the startup's CREEM store.

**Plan** (`POST /startups/:id/launch/plan`): Claude reads the twins, what they charged over time (from history), and current competitors' pricing pages.

| Field | Meaning |
|---|---|
| `positioning` | One sentence: who it's for and why it wins where the twins failed |
| `tiers[]` | `name`, `price` (minor units, tax included), `billing` (`monthly`, `yearly`, `one_time`), `description`, `rationale` (citing what twins or competitors charged), `evidence` |

The founder can also send an edited plan instead.

**Launch** (`POST /startups/:id/launch`): one CREEM product and checkout link per paid tier (`launched[]` adds `productId` and `checkoutUrl`). **Event:** `store_launched`.

---

## Watcher

Reacts to CREEM events on each startup's store: webhooks when deployed, otherwise pulled every 3 seconds.

**Every sale:** records the payment once (a subscription sale arrives twice from CREEM and counts once), pays out active deals ([Dealmaker](#dealmaker)), refreshes traction and re-checks every investor's thesis ([Matchmaker](#matchmaker)). Each step is recorded, so a failure halfway (e.g. CREEM down) resumes on the next delivery without counting anything twice.

**Traction** (`traction` in `GET /startups/:id`), from CREEM aggregates, never customer names:

| Field | Meaning |
|---|---|
| `mrr` | Monthly recurring revenue, minor units |
| `activeSubscriptions`, `customers` | Counts |
| `totalRevenue` | Gross revenue over the last 12 months |
| `growthPct` | Month over month, `null` with fewer than two months of revenue. With a baseline: MRR growth over the last completed month |
| `churnPct` | Share of subscriptions that ended, `null` without subscriptions |
| `series[]` | Monthly gross and net revenue, oldest first |

**First-year baseline (demo data).** `npm run year-one` gives a startup months from before its CREEM store existed (Seizury: 300 customers over Dec 2025 to Nov 2026 at €1,000/year). Live CREEM sales are added on top, so every sale still moves the numbers. **These months are not verified by CREEM, and the response doesn't mark which part is baseline**: say so on stage, or don't call the total "verified".

**Events:** `sale`, `traction_updated`, `churn`.

---

## Matchmaker

Checks every investor's thesis against each startup's verified traction, and runs the double-consent intro.

**Thesis check** (one per investor and startup): `matches`, plus one line per rule (sector, country, MRR, subscriptions, growth, churn) with whether it holds and the numbers ("3700 ≥ 2000"). An alert fires only on the day a startup first crosses the bar.

**Thesis update** (`PATCH /investors/:id/thesis`): re-checks every startup. An `alerted` match the new thesis no longer fits goes back to `none`; a startup that now fits raises `threshold_crossed`. Intros already requested, matched or declined stay as they are.

**Match status:** `none` → `alerted` (crossed the thesis) → `intro_requested` (a ticket was sent) → `matched` (accepted; names revealed) or `declined` (the fare stays spent). Tickets: see [Tickets and wallets](#tickets-and-wallets).

**Anonymous profile** (in the investor's feed): codename (e.g. "Aurora Line 4F2A"), sector, country, verified traction; the name only once matched.

**Events:** `threshold_crossed`, `intro_requested`, `matched`, `intro_declined`.

---

## Dealmaker

Turns an agreed revenue-share deal into a CREEM split on the startup's store, and tracks it until the investors are repaid.

**Risk** (`assessRisk` in `server/src/domain/deal.ts`): a balance of sourced market signals.
- Red −1: a market cause still alive. Green: gone +1, weaker +0.5, each twin still operating +1 (at most 2). `unclear` verdicts and lessons (team, money) add nothing.
- Score ≥ 1 → `low`, ≤ −1 → `high`, in between `medium`. No sourced signal at all → `high`: unknown risk is never low.
- The level is in `GET /startups/:id` → `risk` (`null` for investors who can't see the research).

**Offer** (`POST /startups/:id/offer`): terms sized from verified MRR and the risk (amount, share of sales, cap multiple), plus `assessment: { level, score, signals, reasons }` explaining it ("1 market cause that killed a twin still holds", "2 twins still operating").

**Deal:**

| Field | Meaning |
|---|---|
| `terms` | Amount, share of every sale (whole %), cap multiple |
| `recipients[]` | Each investor's whole-percent share (they add up exactly to the agreed share), `received` so far, their `cap`, `capital` (`pledged` / `confirmed`); plus the platform's cut if any |
| `repayment` | Cap, repaid, remaining, progress (0–1), cap reached |
| `status` | `active`, `repaid` (split removed at the cap) or `split_missing` (the startup deleted it) |
| `estimated` | Always `true`: payouts are our computation from recorded sales |

Investors pay their capital to the startup directly; the founder confirms receipt per investor. The split health check runs every minute. `GET /investors/:id/deals` gives each investor their positions.

**Events:** `deal_opened`, `split_payout`, `capital_confirmed`, `deal_repaid`, `split_missing`, `demo_reset`.

---

## Tickets and wallets

Ticket v2 (Matteo; design in [design/tickets.md](../design/tickets.md)). **A ticket buys an answer within 7 days, not a yes.**

**Ticket** (one per investor–startup pair, in either direction):

| Field | Meaning |
|---|---|
| `direction` | `investor_to_startup` (the investor asks to board) or `startup_to_investor` (the startup invites the investor) |
| `status` | `requested` → `boarded` (yes), `declined` (no: the fare stays spent) or `returned` (no answer in time: paid back) |
| `paidWith` | `earned`, `allowance` or `credits`: what paid for it, and what comes back on a return |
| `expiresAt` | When the answer is due (default 7 days), `null` once answered |
| `stamps[]` | `intro` / `invite` (sender), `accept` / `decline` (receiver), `return` (platform), `invest` (investor, pledged amount), each with who and what it was worth |

A ticket can be sent only when the startup's verified traction matches the investor's thesis, one open ticket per pair. An investor's ticket keeps the startup anonymous until boarded; a startup's invitation shows its name at once.

**Wallets** (`GET /investors/:id/wallet`, `GET /startups/:id/wallet`): `plan` (`free` or `season`), `credits` (`null` before the first pack), `earned` (founders only), `allowance` (included, used, resets at), `fares` (ticket 10 credits, agent query 1), `ticketTtlHours`. A ticket is paid in this order: earned tickets, the monthly allowance, then credits; `402` when nothing is left.

**Plans** (`GET /plans`): Free (2 tickets a month), Season ticket (founder €29/month: 5 tickets; investor €149/month: 20 tickets and the agent API), bought as CREEM subscriptions on the platform store. Credit packs: €49 for 100 credits, for both sides.

**Earned tickets:** a founder gets one ticket the first time verified MRR reaches €1k, €5k, €10k, then every further €10k.

**Agent queries** (`POST /agent/startups`, bearer token): verified anonymous profiles matching a thesis, 1 credit per call.

A paid pack or plan is granted exactly once even if CREEM's event is delivered several times.

**Events:** `intro_requested`, `invite_sent`, `matched`, `intro_declined`, `invite_declined`, `ticket_returned`, `credits_granted`, `plan_changed`, `tickets_earned`, `agent_query`.

---

## Killer watch

One Keenable search monitor per why-now indicator, running daily; created hours before the demo, because a monitor only reports pages published after it was created.

**Signals** (`GET /startups/:id/watch`, newest 200): `twin`, `category`, `at`, and the page found (`url`, `title`, `summary`, `importance` 1–5, `publishedAt`). A signal is an observation that something was published about that cause, not proof the risk got worse. **Event:** `killer_signal`.

---

## Market intelligence

Keenable SELECT queries (20 s to 1.5 min, paid per query), run on request and then served from cache.

**What a fund actually invests in** (`GET /investors/:id/real-deals`): its recent sourced deals (company, sector, round, date, source), and stated vs actual focus with a one-line drift summary ("6 of 8 recent sourced deals match the stated sectors"). Refresh with `POST /investors/:id/real-deals/refresh`; **events** `real_deals_ready`, `real_deals_failed`.

**Who backed our twins** (`GET /startups/:id/twin-investors`): investors ranked with backers of surviving twins first, with a score, the twins they backed, and `platformInvestorId` when that fund is also an investor on our platform.

---

## Fund watch

One daily Keenable monitor per startup's sector, looking for newly announced funds. A fund is kept only with a grounded quote from a page retrieved in that run.

**New funds** (`GET /funds/new`): fund name, size (only if stated), focus, sectors, source and quotes, and the startups whose sector it matches. **Event:** `new_fund`.

---

## Conductor and narration

**Conductor** (`POST /voice/turn`): the founder asks a question out loud; Claude answers using the stored research, the twins' past pages, the comparison and, if needed, a live Keenable search. The answer streams back as 1–4 spoken segments, each with scene commands (`focus_twin`, `highlight_signal`, `set_year`, `play_history`, `follow_train`, `open_office`, `ring_station`, `reset_camera`), plus the sources quoted. Commands are checked to name things that exist, and quotes are checked like all other evidence. Founders only for now; `503` without Claude.

**Narration** (`POST /voice/narrate`): a fixed spoken line, instant and free, for live events (sale, threshold crossed, intro requested, match, intro declined, deal opened, payout, deal repaid, capital confirmed, killer signal, store launched, research done), with the matching scene command. Other events get no line.

Design: [voice-conductor.md](voice-conductor.md).
