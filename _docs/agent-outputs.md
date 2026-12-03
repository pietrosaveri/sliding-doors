# Our agents and what they return

What each backend agent does, when it runs, and what it gives back, as of 3 Dec 2026. Exact JSON shapes and endpoints are in [API_CONTRACT.md](../API_CONTRACT.md); this file explains what the data means, how much of it there is, and how far to trust it.

## Overview

| Agent | Owner | Does | Runs | Uses |
|---|---|---|---|---|
| [Scout](#scout) | Pietro | Twins, what killed them, whether those causes still hold, the twins' pages over time | Before the demo (minutes) | Keenable search, Time Machine, Claude |
| [Curves and compare](#curves-and-compare) | Pietro | The twins' growth over time; us vs the twins at the same age | Instantly, from stored data | none |
| [Backtester](#backtester) | Pietro | Replays the method on a real company as of a past date | Before the demo (minutes) | Keenable, Claude |
| [Launcher](#launcher) | Pietro | Price tiers learned from the twins, created as real CREEM products | Before the demo | Keenable, Claude, CREEM |
| [Watcher](#watcher) | Sebastiano | Every sale: verified traction, payouts, investor checks | Live, every few seconds | CREEM |
| [Matchmaker](#matchmaker) | Sebastiano | Theses vs traction, alerts, anonymous profiles, intros, tickets | Live | none (CREEM credits via the wallet) |
| [Dealmaker](#dealmaker) | Sebastiano | Revenue-share split, estimated payouts, removal at the cap | Live | CREEM splits |
| [Wallet and agent desk](#wallet-and-agent-desk) | Sebastiano | Investors' credits: packs, intro fares, paid queries for their own AI agents | Live | CREEM Customer Credits |
| [Killer watch](#killer-watch) | Matteo | News that a cause that killed a twin is coming back | Daily monitors, pulled every minute | Keenable Monitors |
| [Market intelligence](#market-intelligence) | Matteo | What funds actually invest in; who backed our twins | On demand (20 s to 1.5 min), then cached | Keenable SELECT |
| [Fund watch](#fund-watch) | Matteo | Newly launched funds that match our sector | Daily monitor | Keenable Monitors |
| [Conductor and narration](#conductor-and-narration) | Pietro | Spoken answers with scene moves; a spoken line for live events | Live | Claude, Keenable |

## Rules every agent follows

- **Every research claim has a source.** Claims carry `evidence: { url, quote, capturedAt, publishedAt }[]`. A quote is kept only if its words appear on a page Keenable actually returned (`server/src/domain/evidence.ts`); otherwise the claim is dropped before it is stored. So anything the UI receives can be shown with its quote and link.
- **Expensive work runs once and is cached.** Research results live in the database (`research` table, one entry per startup and step). Reading them is instant; recomputing costs Claude and Keenable calls. Live demo moments never wait on research.
- **Numbers say what they are.**
  - *Verified*: MRR, subscribers, revenue, churn come from CREEM's own aggregates.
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
| `name`, `url` | The company and its own website (looked up separately when the search didn't show it) |
| `status` | `dead`, `pivoted`, `acquired`, `alive` or `unknown` |
| `startYear`, `endYear` | When it started and ended, if the sources say |
| `similarity` | One sentence: how it resembles our startup |
| `evidence` | At least one quote |

**How much:** up to 6 (enforced). Claude is asked to put dead ones first and include at most two still operating (an instruction, not enforced). **Event:** `twins_found`.

### Killers

Why each dead or pivoted twin failed, from searches like "<twin> shut down why" and "<twin> post-mortem".

| Field | Meaning |
|---|---|
| `twin` | Which twin |
| `category` | One of nine fixed causes: no distribution channel, nobody pays, price, market not ready, regulation, competition, ran out of money, technology, team |
| `explanation` | One or two plain sentences |
| `diedAround` | When it failed (ISO date), if stated |
| `evidence` | Quotes |

**How much:** up to 3 per dead or pivoted twin, most important first; none when the sources don't say why. **Event:** `killers_found`.

### Why now

For each killer: is that cause still out there? Claude writes one indicator search (e.g. "digital therapeutics reimbursement Germany"), which runs twice: on the web as it was when the twin died (`then.asOf` = `diedAround`, or mid-year of the twin's end year), and on pages published in the last 18 months (`now`).

| Field | Meaning |
|---|---|
| `twin`, `category`, `indicator` | The killer and the search used to measure it |
| `then: { asOf, evidence }`, `now: { evidence }` | Quotes from each moment |
| `verdict` | `gone`, `weaker`, `still_alive` or `unclear` |
| `explanation` | Two sentences: then vs now |
| `insufficientEvidence` | `true` when either side had no grounded quote; the verdict is then forced to `unclear` |

**How much:** one per killer. **Event:** `why_now_ready`. These verdicts also set the default deal risk (see [Dealmaker](#dealmaker)).

### Twins' history

Each twin's own website as Keenable's Time Machine captured it over the years: home, pricing and about pages, at up to 5 moments spread across the captured months.

| Field | Meaning |
|---|---|
| `asOf` | When the pages were captured |
| `tagline` | The site's positioning line, verbatim |
| `priceTiers` | `{ name, price }` as written ("$29/month", "Free") |
| `teamSize`, `openJobs` | Only when the pages state a number |
| `sources`, `evidence` | The captured pages used, and quotes |

**How much:** up to 5 snapshots per twin, keyed by twin name. Twins without a website, or never captured, have none. Slow (about 90 Claude calls for 6 twins); it resumes twin by twin. **Event:** `history_progress` per twin.

**Quality depends on the startup chosen:** billboards are only as good as the twins' captured pricing pages (see [possible_startups.md](possible_startups.md)).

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

## Backtester

Proof that the method works: runs twins, killers and why-now on a real company **as of a past date**, using only pages published and captured before it, then checks what actually happened from pages published after it.

| Field | Meaning |
|---|---|
| `case` | The company and the date replayed |
| `predicted` | Risk level, twins, killers and verdicts as of that date |
| `actual` | Outcome (`dead`, `pivoted`, `acquired`, `alive`, `unknown`), explanation, quotes |
| `correct` | `true`/`false` (high risk vs died or pivoted, low risk vs survived or bought); `null` when the risk was medium, no verdict had sourced evidence, or the outcome is unknown |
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

**Traction** (`traction` in `GET /startups/:id`), from CREEM aggregates only, never customer names:

| Field | Meaning |
|---|---|
| `mrr` | Monthly recurring revenue, minor units |
| `activeSubscriptions`, `customers` | Counts |
| `totalRevenue` | Gross revenue over the last 12 months |
| `growthPct` | Month over month, `null` with fewer than two months of revenue |
| `churnPct` | Share of subscriptions that ended, `null` without subscriptions |
| `series[]` | Monthly gross and net revenue, oldest first |

**Events:** `sale`, `traction_updated`, `churn`.

---

## Matchmaker

Checks every investor's thesis against each startup's verified traction, and runs the double-consent intro.

**Thesis check** (one per investor and startup): `matches`, plus one line per rule (sector, country, MRR, subscriptions, growth, churn) with whether it holds and the numbers ("3700 ≥ 2000"). An alert fires only on the day a startup first crosses the bar.

**Match status:** `none` → `alerted` (crossed the thesis) → `intro_requested` (the investor paid the fare) → `matched` (the founder accepted; names revealed) or `declined` (fare refunded).

**Anonymous profile** (in the investor's feed): codename (e.g. "Aurora Line 4F2A"), sector, country, verified traction; the name only once matched.

**Ticket** (one per investor per startup): stamps with who put them and what they were worth: `intro` (investor, 10 credits), `accept` (startup), `return` (startup, credits back), `invest` (investor, pledged amount). Status `requested`, `boarded` or `returned`.

**Events:** `threshold_crossed`, `intro_requested`, `matched`, `intro_declined`.

---

## Dealmaker

Turns an agreed revenue-share deal into a CREEM split on the startup's store, and tracks it until the investors are repaid.

**Offer** (`POST /startups/:id/offer`): terms sized from verified MRR and risk (amount, share of sales, cap multiple). Default risk comes from the why-now verdicts and is conservative: `high` without verdicts or sourced evidence, `low` only when every killer is verifiably gone.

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

## Wallet and agent desk

Investors' credits are CREEM Customer Credits, sold as packs (100 credits, €49) on the platform's own store.

| What | Cost |
|---|---|
| Asking for an intro | 10 credits, refunded if the founder declines |
| One query from the investor's own AI agent (`POST /agent/startups`) | 1 credit |

`GET /investors/:id/wallet` gives the balance (`null` before the first pack) and the fares. A paid pack is granted exactly once even if CREEM's event is delivered several times. **Events:** `credits_granted`, `agent_query`.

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
