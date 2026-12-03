# API contract: backend ⇄ UI

The single source of truth for what the UI calls and what it gets back. Both teams work from this file in parallel.

- **Backend:** when you add or change an endpoint, update this file in the same commit. Never change a shape marked [live] without telling the UI team.
- **UI:** build against the shapes here. For [planned] endpoints, mock with the example JSON given; the real one will return the same shape.

| Mark | Meaning |
|---|---|
| [live] | Live now on `http://localhost:8787` |
| [planned] | Agreed, being built (owner in brackets). Mock it until it's live |

Marks are plain text: no emojis in this file (or anywhere in the repo).

---

## Conventions

- **Base URL:** `http://localhost:8787/api` (the web dev server proxies `/api`). CORS is open on `/api/*`.
- **JSON** in and out. Send `Content-Type: application/json` on POST bodies.
- **Money is always in minor units (cents), EUR**, as integers. `3700` = €37.00. Format it in the UI.
- **Dates:** `createdAt`/`at`/`timestamp` are Unix **milliseconds**; research dates (`asOf`, `diedAround`, `capturedAt`) are ISO strings.
- **IDs** are opaque strings (UUIDs). Never parse them.
- **Nullable** fields are `null`, never missing, unless marked optional (`?`).
- **Errors:** always `{ "error": string }`, sometimes with extra fields.

| Status | Meaning | UI should |
|---|---|---|
| 400 | Invalid body (`issues` lists Zod errors) | Show the message |
| 401 | Bad/missing agent token; malformed/unknown actor; missing actor when `REQUIRE_ACTOR=true` | Send the selected actor (or the agent's bearer token) |
| 403 | Actor cannot access this resource or perform this action | Keep the action on the owning founder/investor's view |
| 402 | Not enough credits | Offer "Buy credits" (`POST /investors/:id/credits/checkout`) |
| 404 | Unknown startup/investor | — |
| 409 | A step must run first (e.g. "Run the twins step first", "Refresh traction first", investor not matched) | Show the message |
| 503 | Claude or Keenable key not configured (`needs: "keenable"` when it's Keenable) | Fall back to cached/fixture data |
| 202 | Accepted, runs in the background; results arrive as events | Show progress from the event stream |

**Who is calling (B02, Matteo): backend implemented; UI switch pending.** Send `X-Actor: founder:<startupId>` or `X-Actor: investor:<investorId>`. Native EventSource can't send headers, so use `/events/stream?actor=<URL-encoded actor>` there. The referenced startup/investor must exist. This is demo-grade identity selected by the role switcher, **not authentication**: someone who knows another ID can impersonate that role.

- An unmatched investor gets `name: null`, `oneLiner: null`, `creemStoreId: null` and the `codename` in startup lists/detail. The feed keeps its existing `AnonymousProfile` shape (`name` omitted until matched). Each investor's accepted match is checked independently; another investor's match grants no visibility.
- Anonymous startup detail keeps traction but sets every research field to `null` (research text, pricing and checkout links can reveal identity). It returns only the calling investor's matches/tickets and no deals. After matching, research is visible, but matches, tickets and deal recipients remain limited to that investor; deals are returned only when they participate. A founder sees their own full detail; other startups remain anonymous to them.
- All non-read actions under `/startups/:id/*` require that startup's founder (`403` otherwise), including intro responses, launch, research, offer, deals/reset/verify, watch, traction refresh and checkout creation. Private `/investors/:id/*` resources/actions require that investor; `GET /investors/:id/real-deals` is the public market-intelligence exception for either role.
- Event history and SSE share one visibility policy. Investor-scoped events go only to that investor and, when startup-scoped, that startup's founder. Unmatched startup event payloads use an allowlist: names, pricing/checkout text, URLs and unknown payload fields are withheld. Unknown anonymous event types have `{}` payloads. Matched investors see only their own entries in `deal_opened.recipients` / `split_payout.payouts`. Global `new_fund` events expose public fund information but filter `matchedStartupIds` to startups the actor may identify. Global backtest events expose only `jobId`, `step` and `status` (no error/detail text); other unknown global events are withheld. Identity visibility is rechecked at delivery, including on an already-open stream.
- **Compatibility:** without `REQUIRE_ACTOR=true`, requests with no actor retain the legacy full-access behaviour, as agreed for the UI transition. An explicit malformed or unknown actor always returns `401`; an actor never falls back to legacy access. **This mode does not enforce privacy against callers that omit the header.** After the UI sends actors, set `REQUIRE_ACTOR=true` in the server environment and restart; missing actor then returns `401`. `createApp({ requireActor: true })` provides the same strict mode for tests.
- Health, `POST /startups` and `POST /investors` onboarding are actor-exempt (new IDs do not yet exist). Webhooks retain their signature checks; `/agent/*` retains bearer authentication. CORS preflight needs no actor. `?actor=` is accepted only on SSE; conflicting header/query identities or repeated actor query parameters return `400`.
- Actor responses use `Cache-Control: no-store`; do not share cached founder responses with investor views. Both event endpoints accept a nonnegative safe-integer cursor; malformed cursors return `400`. Replay and live delivery apply the same policy and reconnect supports `Last-Event-ID`.

**For new backend routes:** middleware automatically guards startup mutations and investor resources. Use `actorFor`, `requireFounder`, `requireInvestor` and `canSeeStartup` from `src/http/auth.ts` when adding other resource paths or startup-specific GETs (including jobs, curves, compare, watch and market research). Return only explicitly safe fields before a match; do not expose raw cached research. Global demo/admin mutations need a separate explicit permission policy. Add projections for new event types here and in `eventFor`; do not bypass it by writing raw SSE events.

**Research refactor checked:** the shared middleware also guards startup `curves`, `compare`, `watch` (including fund-watch) and `twin-investors` GETs: owning founder or matched investor, otherwise `403`. Research job detail is founder-only for the job's startup. Starting a paid backtest requires a founder actor; backtest jobs are founder-only. Backtests are public known-company examples: their cached cases/results are shared, so do not submit a confidential startup brief there.

**Slow endpoints.** Research POSTs call Claude and Keenable and take from 10 s to minutes. The UI should **never call research POSTs during the demo**: read cached research from `GET /startups/:id`. Live demo moments go through the event stream.

---

## Shared types

TypeScript, mirrored in `web/src/api/types.ts`.

```ts
interface Evidence { url: string; quote: string; capturedAt?: string | null; publishedAt?: string | null }

interface Traction {
  currency: string;            // "EUR"
  mrr: number;                 // cents
  activeSubscriptions: number;
  customers: number;
  totalRevenue: number;        // cents, last 12 months
  growthPct: number | null;    // month over month, null with < 2 months of revenue
  churnPct: number | null;     // null without subscriptions
  series: { timestamp: number; grossRevenue: number; netRevenue: number }[]; // monthly, oldest first
}

type KillerCategory = "no_distribution_channel" | "nobody_pays" | "price" | "market_not_ready" | "regulation" | "competition" | "ran_out_of_money" | "technology" | "team";

// Twin.url: null when research found no site; the history step looks it up and fills it in when the domain matches the name.
interface Twin { name: string; url: string | null; status: "alive" | "dead" | "acquired" | "pivoted" | "unknown"; startYear: number | null; endYear: number | null; similarity: string; evidence: Evidence[] }
interface Killer { twin: string; category: KillerCategory; explanation: string; diedAround: string | null; evidence: Evidence[] }
interface WhyNowVerdict {
  twin: string; category: KillerCategory; indicator: string;
  then: { asOf: string; evidence: Evidence[] }; now: { asOf?: string /* only in backtests */; evidence: Evidence[] };
  verdict: "gone" | "weaker" | "still_alive" | "unclear";   // gone = green, weaker = yellow, still_alive = red, unclear = grey
  explanation: string;
  insufficientEvidence: boolean; // true → THEN or NOW had no grounded quote, so the verdict is forced to "unclear"
}
interface TwinSnapshot {
  url: string;                  // the twin's site (origin)
  asOf: string;                 // when Time Machine captured the pages used
  tagline: string | null; priceTiers: { name: string; price: string /* as written */ }[]; teamSize: number | null; openJobs: number | null;
  sources: { url: string; acquiredAt: string | null }[];  // the captured pages read (home, /pricing, /about)
  evidence: Evidence[];         // a quote from those pages for the facts
}

interface Tier { name: string; price: number; billing: "monthly" | "yearly" | "one_time"; description: string; rationale: string; evidence: Evidence[] }
interface LaunchedTier extends Tier { productId: string; checkoutUrl: string }
interface LaunchPlan { positioning: string; tiers: Tier[] }

interface TwinInvestorRow { company: string; investor: string; rounds: string; first_seen: string; source: string; twin: string; twinStatus: Twin["status"] } // all strings from SELECT, "" when unknown

interface Thesis { sectors?: string[]; countries?: string[]; minMrr?: number; minGrowthPct?: number; maxChurnPct?: number; minActiveSubscriptions?: number }
interface ThesisCheck { matches: boolean; reasons: { rule: string; ok: boolean; detail: string }[] }
type MatchStatus = "none" | "alerted" | "intro_requested" | "matched" | "declined";
interface Match { investorId: string; startupId: string; matches: boolean; check: ThesisCheck; status: MatchStatus; investorName?: string }

interface TicketStamp { action: "intro" | "accept" | "return" | "invest"; by: "investor" | "startup"; credits: number; amount: number; ref: string | null; at: number }
interface Ticket { id: string; investorId: string; startupId: string; status: "requested" | "boarded" | "returned"; stamps: TicketStamp[]; value: { credits: number; invested: number } }
// [planned] T1 (Sebastiano), ticket model v2 (design/tickets.md). Additive: existing fields keep their meaning.
//   TicketStamp.action adds "invite" (startup sends) and "decline"; by adds "platform" (for "return" on timeout).
//   Ticket.status adds "declined". "returned" now means only "no answer within the TTL".
//   Ticket adds: direction: "investor_to_startup" | "startup_to_investor"; paidWith: "earned" | "allowance" | "credits" | null;
//                expiresAt: number | null /* ms; null once answered */.

interface DealTerms { amount: number; sharePct: number; capMultiple: number }  // amount in cents, sharePct a whole number 1–50, cap 1–3×
interface Repayment { cap: number; repaid: number; remaining: number; progress: number /* 0–1 */; capReached: boolean }
interface Deal {
  id: string; startupId: string; terms: DealTerms; splitId: string | null;
  status: "active" | "repaid" | "split_missing";
  recipients: { storeId: string; investorId: string | null /* null = platform cut */; sharePct: number; received: number; cap: number | null;
    capital: "pledged" | "confirmed" | null /* null for the platform cut */; capitalConfirmedAt: number | null }[];
  repayment: Repayment;
  createdAt: number;  // live: when the deal (and its split) was opened; sales before it aren't paid out through it
  estimated: true; // [live] B09: `received` and `repayment` are computed by us from recorded sales; CREEM doesn't confirm payouts. Always show "estimated"
}

interface StartupSummary { id: string; name: string | null; codename: string; oneLiner: string | null; sector: string; country: string; creemStoreId: string | null }
// B02: identity fields are null before this actor's match (except for the owning founder). Render `codename` when name is null.
interface Investor { id: string; name: string; creemStoreId: string; thesis: Thesis }
interface AnonymousProfile { startupId: string; codename: string; sector: string; country: string; traction: Traction | null; verified: true; name?: string /* only once matched */ }
```

---

## Endpoints

### Health

**[live] `GET /health`** → `{ creemMode: "test" | "prod", webhookDelivery: "http" | "poll", keenable: "api_key" | "keyless", claude: "configured" | "missing" }`

### Startups (founder side)

**[live] `GET /startups`** → `StartupSummary[]`

**[live] `GET /startups/:id`** → the whole founder view in one call:
```ts
StartupSummary & {
  traction: Traction | null;
  research: {
    twins: Twin[] | null;
    killers: Killer[] | null;
    whyNow: WhyNowVerdict[] | null;
    history: Record<string /* twin name */, TwinSnapshot[]> | null;
    launchPlan: LaunchPlan | null;
    launched: LaunchedTier[] | null;
    twinInvestors: TwinInvestorRow[] | null;
    curves: TwinCurves | null;          // as of the last research run (see /curves)
  };
  deals: Deal[];
  matches: Match[];                       // with investorName
  tickets: Ticket[];
}
```
`null` means "this step hasn't run yet".
For anonymous actors, research fields are also `null` when withheld by B02; this does not mean research should be regenerated. The shape above is the owning founder's full view; other actors receive the filtered view described under **Who is calling**.

**[live] `POST /startups`** body `{ name, oneLiner, sector, country, creemApiKey?, creemStoreId? }` → `201 StartupSummary`. Without a key, a CREEM sandbox store is created.

**[live] `POST /startups/:id/refresh`** → `Traction`. Re-reads CREEM stats; also re-checks every investor's thesis.

**[live] `POST /startups/:id/checkout`** body `{ productId }` → `{ checkoutUrl }`. A fresh checkout link for a launched tier (QR code / "buy" button).

**[live] `POST /startups/:id/demo-sale`** body `{ productId? }` → `202 { ok: true, productId, tier, price, checkoutUrl }`. The server pays a checkout with the test card in a headless browser, in the background. A `sale` event arrives on the stream ~5–15 s later. Without `productId`, it uses the cheapest launched tier. If the payment fails, a `demo_sale_failed` event comes instead. `browserMissing: true` means the server needs `npx playwright install chromium`. `checkoutUrl` is there so the sale can be paid by hand as a fallback (`npm run buy -- <checkoutUrl>`, or open it in a browser). `409` before launch or while a demo sale for this startup is still being paid; `404` for a product the startup doesn't sell.

### Research (Scout). Slow: precomputed before the demo

**[live] `POST /startups/:id/research/twins`** → `Twin[]` · event `twins_found`
**[live] `POST /startups/:id/research/killers`** → `Killer[]` (needs twins) · event `killers_found`
**[live] `POST /startups/:id/research/why-now`** → `WhyNowVerdict[]` (needs killers) · event `why_now_ready`
**[live] `POST /startups/:id/research/history`** body `{ force?: boolean }` → `Record<string /* twin name */, TwinSnapshot[]>` (needs twins; minutes). Resumes twin by twin: twins already stored are skipped unless `force` · event `history_progress` per twin
**[live] `POST /startups/:id/research/twin-investors`** → `TwinInvestorRow[]` (Keenable SELECT, 20 s–1.5 min)

These single-step calls block until done, and each one recomputes its step. For the UI and scripts, prefer `research/run`.

**[live] `POST /startups/:id/research/run`** body `{ steps?: ("twins"|"killers"|"why_now"|"history"|"curves"|"twin_investors")[], force?: boolean }` → `202 { jobId, job: Job }`. Runs the steps in this order in the background (all of them by default). A step whose result is already stored is `skipped` unless `force`. History resumes per twin; `twin_investors` is skipped without a Keenable key. If a run is already going for this startup, you get that job back instead of a second run. Progress: `research_step` events, then `research_done`. Then refetch `GET /startups/:id`.

**[live] `GET /jobs/:jobId`** → `Job` (`404` after a server restart: jobs live in memory, results don't)
```json
{ "id": "job_1a2b3c4d", "kind": "research", "startupId": "…", "status": "running",
  "steps": [
    { "name": "twins",   "status": "skipped", "detail": "Already done (send force to redo)", "error": null },
    { "name": "killers", "status": "done",    "detail": "4 killers; failed: Akili: overloaded", "error": null },
    { "name": "why_now", "status": "running", "detail": null, "error": null },
    { "name": "history", "status": "queued",  "detail": null, "error": null } ],
  "error": null, "startedAt": 1764756000000, "finishedAt": null }
```
Job `status`: `queued | running | done | failed`. Step `status`: `queued | running | done | skipped | failed`. `detail` is a short human summary; `error` is set when a step failed. A failed step stops the job; the steps after it become `skipped`.

**[live] `GET /startups/:id/curves`** → `TwinCurves`. F3: the twins' growth over time, for moving the ghost trains with the slider. Computed from stored history, no API calls (`409` before twins exist). Month 0 is the month Time Machine first captured the twin's site (a public-launch proxy).
```json
{ "twins": [
  { "twin": "Pear Therapeutics", "status": "dead", "month0": "2019-01-01",
    "points": [
      { "month": 0,  "asOf": "2019-01-14T00:00:00Z", "teamSize": 40,  "openJobs": 12,  "minPrice": 0,    "currency": null, "tagline": "…", "trust": "reported", "source": "https://..." },
      { "month": 24, "asOf": "2021-01-10T00:00:00Z", "teamSize": null, "openJobs": null, "minPrice": 2900, "currency": "$",  "tagline": "…", "trust": "reported", "source": "https://..." } ],
    "endMonth": 54, "endTrust": "estimated" } ] }
```
- `trust`: `verified` (payment-provider revenue) · `filed` (official filings) · `reported` (the company's own pages) · `estimated` (our approximation). Points read from the twins' own sites are `reported`; `verified` isn't produced yet (no TrustMRR).
- `minPrice` is in minor units in the twin's own currency (not converted): `0` = only a free plan listed, `null` = no price found.
- `endMonth` is mid-year of the twin's end year (so `endTrust: "estimated"`), and `null` for twins still alive. Twins with no captured history have no curve.

**[live] `GET /startups/:id/compare`** → F12: us vs our twins at the same age. Our month 0 is our first month with revenue on CREEM. `409` before our first sale.
```json
{ "ourMonth": 2, "ourMinPrice": 900, "closestTwin": "Pear Therapeutics",
  "rows": [ { "twin": "Pear Therapeutics", "status": "dead",
              "theirsAtSameMonth": { "month": 0, "asOf": "…", "teamSize": 40, "openJobs": 12, "minPrice": 900, "currency": "$", "tagline": "…", "trust": "reported", "source": "https://..." },
              "stillAliveAtOurAge": true, "monthsLeftAtOurAge": 52, "priceGapPct": 0 } ] }
```
- `theirsAtSameMonth` is the twin's latest point at or before our month (its first point if we're younger), or `null` if it has no curve.
- `priceGapPct`: our lowest launched price vs theirs at that month, in percent (`+` = we charge more); currencies aren't converted.
- `closestTwin`: the twin with the smallest price gap; `null` when no prices compare.

**[live] `GET /backtests`** → `BacktestResult[]`. F6: cached replays of the method as of a past date.
```json
[ { "id": "bt_1a2b3c4d", "asOf": "2021-01-01",
    "case": { "name": "Teamflow", "oneLiner": "Virtual office for remote teams", "sector": "Remote work", "asOf": "2021-01-01" },
    "predicted": { "risk": "high", "twins": ["…"], "killers": [ { "twin": "…", "category": "market_not_ready" } ],
                   "verdicts": [ { "twin": "…", "category": "market_not_ready", "verdict": "still_alive" } ] },
    "actual": { "outcome": "dead", "explanation": "…", "evidence": [ { "url": "https://...", "quote": "…" } ] },
    "correct": true,
    "limitations": ["…"], "ranAt": 1764756000000 } ]
```
`outcome`: `dead | pivoted | acquired | alive | unknown`. `correct` is `true`/`false` (high risk vs died or pivoted, low risk vs survived or acquired), or `null` when the risk was medium, no why-now verdict had sourced evidence (the risk is then "high" by policy, not by evidence), or the outcome unknown. The "predicted" side uses only pages from before `asOf`; the "actual" side uses only pages from after it.

**[live] `POST /backtests`** body `{ name, oneLiner, sector, country?, asOf: "YYYY-MM-DD" }` → `202 { jobId, job }`. Runs in the background (steps `twins`, `killers`, `why_now`, `outcome`; events `backtest_step`, then `backtest_done`). Re-running the same name and date replaces its result. Slow and paid: run before the demo, not on stage.

### Launch (Launcher)

**[live] `POST /startups/:id/launch/plan`**, with no body: Claude proposes tiers. Or send your own `LaunchPlan` (1–3 tiers; `rationale`/`evidence` optional) to save an edited plan. → `LaunchPlan`

**[live] `POST /startups/:id/launch`** → `LaunchedTier[]`. Creates real CREEM products + checkouts for paid tiers · event `store_launched`

### Killer watch (Keenable Monitors)

**[live] `POST /startups/:id/watch`** with no body or `{}` uses cached why-now indicators; alternatively send `{ "indicators": [{ "twin": "Ghost", "category": "competition", "indicator": "competitor pricing changes" }] }` to start before research is ready. `category` uses `KillerCategory`; at most 12 distinct `(twin, category)` monitors per startup. → `{ monitorId, twin, category, query, lastResultId, lastTriggeredAt? }[]`. Repeated indicators reuse the stored monitor (also after restart); a changed indicator updates that monitor. Successful creates are saved before the next one starts.
**[live] `DELETE /startups/:id/watch`** → `{ deleted: number }`
**[live] `POST /startups/:id/watch/trigger`** → `{ triggered: number }`. Forces a run now; results arrive as `killer_signal` events (can take minutes). Each monitor is limited to one explicit trigger per minute; skipped monitors do not count as triggered. Partial failures retain successful trigger timestamps.
**[live] `GET /startups/:id/watch`** → cache-only:
```json
{ "monitors": [ { "monitorId": "mon_1", "twin": "Pear Therapeutics", "category": "nobody_pays", "query": "digital therapeutics reimbursement Germany" } ],
  "signals": [ { "twin": "Pear Therapeutics", "category": "nobody_pays", "at": 1764756000000,
                 "result": { "url": "https://...", "title": "...", "summary": "...", "importance": 4, "publishedAt": "2026-12-03" } } ], "error": null }
```
Secrets are never returned. `signals` keeps the newest 200 observations; `error` is a generic poll-failure message or `null`. `importance` is `number | null` (1–5 when known). Reads work from existing cache even without a key. Polling paginates results, deduplicates push/pull deliveries durably and isolates failing monitors. A result is **news about the indicator**, not an automatic assertion that the cause got worse; do not change a verdict to red solely because an observation arrived.

### Investors and matchmaking

**[live] `GET /investors`** → `Investor[]`

**[live] `POST /investors`** body `{ name, thesis: Thesis, creemStoreId? }` → `201 Investor` (re-checks every startup against the thesis)

**[live] `GET /investors/:id/feed`** → the investor's deal flow (anonymous until matched):
```ts
{ status: MatchStatus; check: ThesisCheck; profile: AnonymousProfile; ticket: Ticket | null }[]
```

**[live] `POST /investors/:id/intro`** body `{ startupId }` → `{ match: Match; ticket: Ticket | null }`. Charges the **10-credit** intro fare and issues the ticket (`requested`). `402` without credits. `409` when the startup doesn't match the thesis or has no verified traction yet. Asking twice charges once · event `intro_requested`

**[live] `POST /startups/:id/intro/respond`** body `{ investorId, accept: boolean }` → `{ match: Match; ticket: Ticket | null }`. `accept: true` → ticket `boarded`, name revealed · event `matched`. `false` → ticket `returned`, fare refunded · event `intro_declined`
[planned] T2 (Sebastiano): `accept: false` → ticket `declined` with a `decline` stamp, **no refund** (a "no" is an answer); `intro_declined` payload becomes `{ refundedCredits: 0, direction }`. The same investor can't send this startup another ticket for 30 days (`409`).
[planned] T5/T6: the intro is paid in this order: earned tickets (founders only), the plan's monthly allowance, then credits; the ticket records it in `paidWith`. `402` when none is left.

**[live] `GET /investors/:id/tickets`** → `(Ticket & { codename: string })[]`

**[planned] Ticket model v2: both directions, plans, answer guarantee** (design/tickets.md; tasks T1–T6 in BACKEND_TASKS.md). Until these are live, the UI mocks them with the shapes below.

- **[planned] `POST /startups/:id/invite`** (founder; T4) body `{ investorId }` → `{ match: Match; ticket: Ticket }`. The startup invites an investor on board: a ticket with `direction: "startup_to_investor"`, an `invite` stamp by the startup, status `requested`, `expiresAt` = now + TTL. `409` when the startup's verified traction doesn't match the investor's thesis, when a ticket between them is already open (the body then carries `{ ticket }` so the UI can show it), or within 30 days of a decline. `402` without earned tickets, allowance or credits · event `invite_sent` (refs startup + investor). The startup's **name is visible** to that investor from now on (it chose to reach out).
- **[planned] `POST /investors/:id/invite/respond`** (investor; T4) body `{ startupId, accept: boolean }` → `{ match: Match; ticket: Ticket }`. `true` → `accept` stamp by the investor, ticket `boarded`, match `matched` · event `matched`. `false` → `decline` stamp, ticket `declined`, no refund · event `invite_declined` `{ direction }`.
- **[planned] Answer guarantee** (T3): a `requested` ticket not answered by `expiresAt` (TTL `TICKET_TTL_HOURS`, default 168 = 7 days) gets a `return` stamp by `"platform"`, status `returned`, and the sender gets back exactly what paid for it (earned ticket, allowance or credits; credits refunded once, idempotent on the ticket id) · event `ticket_returned` `{ ticketId, direction, paidWith }`. **[planned] `POST /demo/expire-tickets`** returns every open ticket now, for the stage.
- **[planned] `GET /startups/:id/tickets`** (founder; T4) → `(Ticket & { investorName: string })[]`, both directions.
- **[planned] Wallets** (T5/T6). `GET /investors/:id/wallet` keeps its current fields and adds plan and allowance; `GET /startups/:id/wallet` is new with the same shape:
```json
{ "plan": "free", "credits": 90, "earned": 1,
  "allowance": { "included": 2, "used": 1, "resetsAt": 1767225600000 },
  "fares": { "intro": 10, "ticket": 10, "agentQuery": 1 }, "perPack": 100, "ticketTtlHours": 168 }
```
  `plan`: `free | season`. `credits`: `null` before the first pack. `earned`: founders only (always `0` for investors). `fares.intro` stays for compatibility (= `fares.ticket`).
- **[planned] `POST /startups/:id/credits/checkout`** (T6) → `{ checkoutUrl }`: the same €49 / 100-credit pack as investors · event `credits_granted` (refs startup).
- **[planned] `GET /plans`** (T5) → the plans table, for the pricing panel:
```json
[ { "side": "founder", "plan": "free", "price": 0, "ticketsPerMonth": 2, "features": ["Twins summary"] },
  { "side": "founder", "plan": "season", "price": 2900, "ticketsPerMonth": 5, "features": ["Full twins research", "Earned tickets"] },
  { "side": "investor", "plan": "free", "price": 0, "ticketsPerMonth": 2, "features": ["Alerts 24 h later"] },
  { "side": "investor", "plan": "season", "price": 14900, "ticketsPerMonth": 20, "features": ["Instant alerts", "Agent API"] } ]
```
- **[planned] `POST /startups/:id/plan/checkout`** and **`POST /investors/:id/plan/checkout`** (T5) body `{ plan: "season" }` → `{ checkoutUrl }`: a CREEM subscription on our platform store. When CREEM confirms it (`subscription.active` / `subscription.paid`), the plan becomes `season` until the period ends; `subscription.canceled` / `expired` → `free` · event `plan_changed` `{ plan }`.
- **[planned] Earned tickets** (T6): each time a startup's verified MRR first crosses €1k, €5k, €10k, then every further €10k, it earns one ticket · event `tickets_earned` `{ earned, milestone }`.

**[live] `GET /investors/:id/real-deals?fund=<name>`** → served from cache, instant. **UI migration:** this now returns the agreed object below, replacing the former array; GET never starts SELECT. `fund` defaults to the investor's name (a query override reads that fund's cache only).
```json
{ "fund": "Aurora Angels", "refreshedAt": 1764756000000, "status": "ready", "error": null,
  "deals": [ { "company": "...", "sector": "digital health", "round": "seed", "announced": "2026-09", "source": "https://..." } ],
  "focus": { "stated": ["Digital health"], "actual": [ { "sector": "digital health", "count": 6 }, { "sector": "fintech", "count": 2 } ],
             "lastDealAt": "2026-09", "drift": "6 of 8 recent sourced deals match the stated sectors; 2 differ and 0 have unknown sector." } }
```
`deals: []`, `refreshedAt: null`, `status: "idle"` before the first refresh. Status is `idle | refreshing | ready | failed`. A failed/interrupted refresh retains the last good deals/date and exposes a generic error. Focus compares at most the 10 latest sourced, deduplicated companies with the calling investor's stated sectors, using whole-phrase matching; it is a heuristic, not semantic thesis verification. Missing dates/sectors remain unknown.
**[live] `POST /investors/:id/real-deals/refresh`** body `{ fund?: string }` (or no body) → `202 { ok: true }` immediately. Owner-investor only with actor-aware requests; simultaneous refreshes for the same fund share a single SELECT and notify every requesting investor. Success emits `real_deals_ready`; failure emits `real_deals_failed`. A later explicit POST retries. No key → `503`. The fund-level cache uses existing SQLite settings because research rows require a startup; no schema migration.

**[live] `GET /startups/:id/twin-investors`** → F16, ranked, cache-only:
```json
[ { "investor": "Example Ventures", "score": 0.9, "survivorsBacked": 1, "twinsBacked": 2,
    "twins": [ { "twin": "MySeizureDiary", "twinStatus": "alive", "rounds": "seed", "firstSeen": "2018-05", "source": "https://..." } ],
    "platformInvestorId": null } ]
```
Only sourced rows whose company matches a cached twin (case/punctuation/legal suffixes normalised) are included. Backers of `alive`/`acquired` twins sort first, then weighted score and name. Score = `(survivorsBacked + 0.25 × otherTwinsBacked) / numberOfTwins`; repeated rounds of the same twin do not inflate it. `platformInvestorId` is set only for a unique exact normalised platform name; ambiguity/namesakes stay `null`. Empty cache → `[]`; owning founder or matched investor only.

**[live] `GET /funds/new`** → F18, cache-only new funds spotted by monitors:
```json
[ { "fund": "Nordic Health Seed II", "size": "€40M", "focus": "digital health, Nordics", "url": "https://...", "foundAt": 1764756000000, "matchedStartupIds": ["..."], "sectors": ["Digital health"], "evidence": [{ "url": "https://...", "quote": "A verbatim supporting passage" }] } ]
```
`[]` before any discovery; works without a key for already-cached funds. `size` is `null` unless found in the cited page. Matching is conservative whole-phrase sector matching; both focus and retrieved source must support a matched sector. The actor sees associations only with their own/matched startups.

**[live] `POST /startups/:id/funds/watch`** → `{ monitors: [{ monitorId, query, sector, lastRunId }] }`. Starts one daily new-fund search for the startup's sector, idempotently; no research prerequisite. Does not run automatically on startup creation.
**[live] `GET /startups/:id/funds/watch`** → `{ monitors: [...], error: string | null }`, cached, no secrets. Owning founder or matched investor only.
**[live] `DELETE /startups/:id/funds/watch`** → `{ deleted: number }`.
**[live] `POST /startups/:id/funds/watch/trigger`** → `{ triggered: number }`, at most once per minute.

Mutations are founder-only. The monitor asks for structured fund-launch records with verbatim quotes. Only completed outputs with a valid HTTP(S) source actually retrieved in that run, grounded quote, supported fund name and relevant sector create `new_fund` events. Deduplication persists across deliveries/restarts and uses fund name + canonical source URL (tracking parameters ignored); separate sources are kept rather than incorrectly merging namesakes. Newly created monitors may have no news; triggering does not guarantee a result.

Killer and fund monitors share the existing minute poll locally; a one-line deployed poll hook also provides fallback alongside signed webhooks. Fund webhooks use `POST /webhooks/keenable-funds/:startupId` and validate the run's monitor ID. Polling scans completed runs without skipping an older run that finishes late. Inventory and results are stored per startup in existing research rows. Do not start case-specific monitors/precomputation until the demo startup/dataset is selected; temporary live-test monitors are deleted.

### Deals (Dealmaker)

**[live] `POST /startups/:id/offer`** body `{ risk?: "low"|"medium"|"high" }` → `{ risk, terms: DealTerms, repayment: Repayment }`. Proposed terms from verified MRR; risk defaults to the why-now verdicts. `409` without traction.
[live] B04, the default risk policy (`riskFromWhyNow` in `server/src/domain/deal.ts`). What can't be shown with sources counts against the startup. A verdict is *supported* when it isn't `unclear` and has no `insufficientEvidence`. *Risky* means `still_alive` or unsupported.
- `high`: no verdicts yet, no supported verdict, or at least half of them risky.
- `low`: only when every verdict is a supported `gone`.
- `medium`: everything in between, e.g. a `weaker`.

Sending `risk` in the body overrides the policy.

**[live] `POST /startups/:id/deals`** body:
```json
{ "terms": { "amount": 1000, "sharePct": 8, "capMultiple": 1.2 },
  "participants": [ { "investorId": "...", "weight": 0.5 }, { "investorId": "...", "weight": 0.25 }, { "investorId": "...", "weight": 0.25 } ],
  "platform": { "storeId": "...", "sharePct": 1 },
  "requireMatch": true }
```
Weights must add up to 1; 1–9 investors; `platform` optional. → `201 Deal`. Creates the real CREEM split; stamps `invest` on each ticket · event `deal_opened`. `409` if an investor hasn't matched, or the startup already has an active deal.
[live] B05: CREEM split shares are **whole percentages, at least 1% each**. `sharePct` and `platform.sharePct` must be whole numbers. The investors' shares always add up to exactly `sharePct`. Each one is `sharePct × weight` rounded by largest remainder, e.g. 8% at 1/3 each gives `[3, 3, 2]`. The platform cut goes on top. `Deal.recipients[].sharePct` holds the rounded shares actually used. When the agreement can't be kept, the answer is `400 { error }` and no split is created; the message says what to change. Cases: a fractional %, fewer % points than investors (6% across 9), an investor whose stake rounds to 0%, the same CREEM store twice, more than 10 recipients, or more than 100% in total.
[live] B09: **investors pay their capital to the startup directly, outside the platform** (e.g. bank transfer). Opening a deal creates the CREEM split only; it doesn't move or verify anyone's money. The ticket's `invest` stamp and the portfolio's `invested` are the **pledged** amount; each investor recipient has `capital: "pledged"` until the founder confirms receipt (below), then `"confirmed"`. A confirmation is the founder's word, not a verification by us or CREEM: say "confirmed by the founder". Payout amounts are always estimates.

**[live] `POST /startups/:id/deals/:dealId/capital`** body `{ investorId }` → `200 Deal` with that investor's `capital: "confirmed"`. The founder says the investor's money arrived. Founder only. Repeating it changes nothing (no second event). `404` for an unknown deal or an investor not in it · event `capital_confirmed`

**[live] `POST /startups/:id/deals/verify`** → `{ missing: string[] }` (deal ids whose split was deleted). The server also runs this check for every startup once a minute.
**[live] `POST /startups/:id/reset-deals`** → `{ deletedSplits: number }`. Rehearsal reset for one startup · event `demo_reset`

**[live] `GET /investors/:id/deals`** → the investor's positions, newest first, any status. That investor only (`403` for other actors). `sharePct` is this investor's whole-percent share of the split, `invested` the amount stamped on their ticket (pledged; `capital` says whether the founder confirmed it arrived), `received` our estimate (`estimated: true`), and `cap` their part of the deal's cap. `progress` = received / cap (0–1). `404` for an unknown investor:
```json
[ { "dealId": "...", "startupId": "...", "codename": "Fjord Line 98FB", "name": "Seizury Diary",
    "sharePct": 4, "invested": 500, "capital": "pledged", "received": 120, "estimated": true, "cap": 600, "progress": 0.2, "status": "active" } ]
```
`name` is present only once matched.

**[live] `POST /demo/reset`** → `{ deletedSplits: number, startups: number }`. Resets deals, tickets and match progress for every startup: splits are removed on CREEM and matches go back to `alerted`. Keeps research, products, investors and credits; intro fares already paid are not refunded · one `demo_reset` event per startup. A demo-operator action: any actor (or none) may call it.

### Wallet and agents (CREEM Customer Credits)

**[live] `GET /investors/:id/wallet`** → `{ credits: number | null /* null = never bought a pack */, fares: { intro: 10, agentQuery: 1 }, perPack: 100 }`
**[live] `POST /investors/:id/credits/checkout`** → `{ checkoutUrl }`. A €49 pack of 100 credits; credits land a few seconds after payment · event `credits_granted`
**[live] `POST /investors/:id/agent-key`** → `201 { token }` (shown once)
**[live] `GET /agent/balance`** (header `Authorization: Bearer <token>`) → `{ credits: number }`
**[live] `POST /agent/startups`** (bearer) body `Thesis` → `{ results: { codename, sector, country, verified: true, mrr, growthPct, churnPct, activeSubscriptions }[], creditsUsed: 1 }` · event `agent_query`

### Voice: the Conductor (Pietro). Design: [_docs/voice-conductor.md](_docs/voice-conductor.md)

Founders only for now: `X-Actor: investor:…` → `403` until B02. No header is allowed (today's behaviour). `503` without Claude. The UI does speech-to-text and text-to-speech (browser Web Speech API); the server receives and returns text.

**[live] `POST /voice/turn`** body `{ startupId, text /* 1–500 chars, what the founder said */, conversationId?, screen?: { year?: number } }` → **Server-Sent Events** on the response (read it with `fetch` + a stream reader; `EventSource` can't POST). ~4 s to the first `segment` today.

| Event | Data | UI should |
|---|---|---|
| `status` | `{ type, text: "Checking the web…" }` | Say it as a filler line while a web search runs |
| `segment` | `{ type, say: string, scene: SceneCommand[] }` (1–4 per turn, in order) | Run the scene commands, then speak `say` and show it as a caption |
| `source` | `{ type, url, quote, capturedAt: string \| null }` | Show in the source card (quotes are checked against what Claude was shown; ungrounded ones never arrive) |
| `done` | `{ type, conversationId }` | Send `conversationId` with the next question to keep the conversation |
| `error` | `{ type, error }` | Show it; the next turn starts a fresh conversation |

```ts
type SceneCommand =
  | { type: "focus_twin"; twin: string }          // camera to that ghost train + open its panel: select({kind:"twin", name})
  | { type: "highlight_signal"; index: number }   // index into research.whyNow: select({kind:"signal", index})
  | { type: "set_year"; year: number }            // animate the time slider to that year
  | { type: "play_history" }                      // like the slider's ▶ button
  | { type: "follow_train"; seconds: number }     // cameraIntent.followTrain
  | { type: "open_office" }                       // select({kind:"office"})
  | { type: "ring_station"; investorId: string }  // fx.bells
  | { type: "reset_camera" };
```
Every command names something that exists (twin names, signal indexes and investor ids are checked server-side). Ignore unknown `type`s.

**[live] `POST /voice/narrate`** body `{ eventId: number }` → `{ say: string, scene: SceneCommand[] }`, or `204` when the event doesn't get a line, `404` for an unknown id. Instant (fixed lines, no Claude). Call it for live events from the stream (`sale`, `threshold_crossed`, `intro_requested`, `matched`, `intro_declined`, `deal_opened`, `split_payout`, `deal_repaid`, `killer_signal`, `store_launched`, `research_done`) and queue the line; never talk over the founder's question.

---

## Live events

**[live] `GET /events/stream`**: Server-Sent Events. Each message has `event: <type>`, `id: <event id>`, `data: AppEvent` (JSON). On connect it replays history after `?after=<id>` (or `Last-Event-ID` on reconnect), then streams live. Heartbeat every 15 s.
**[live] `GET /events?after=<id>`** → `AppEvent[]` (max 200, oldest first). Polling fallback.

```ts
interface AppEvent<P = unknown> { id: number; type: string; startupId: string | null; investorId: string | null; payload: P; createdAt: number }
```

The UI should ignore event types it doesn't know.

| Type | Payload | Refs | In the train world |
|---|---|---|---|
| [live] `startup_joined` | `{ name, sector }` | startup | New train |
| [live] `store_launched` | `{ tiers: { name, price }[] }` | startup | Ticket booths open |
| [live] `sale` | `{ amount, currency, eventType }` | startup | Coin, train moves |
| [live] `traction_updated` | `Traction` | startup | Wagons / speed |
| [live] `threshold_crossed` | `{ codename, sector, mrr, reasons }` | startup + investor | Investor station rings |
| [live] `churn` | `{ eventType }` | startup | — |
| [live] `intro_requested` | `{ investorName, ticketId, credits }` | startup + investor | Investor holds a ticket |
| [live] `matched` | `{ startupName }` | startup + investor | Frosted windows clear |
| [live] `intro_declined` | `{ refundedCredits }` | startup + investor | Ticket returned |
| [live] `deal_opened` | `{ dealId, terms, splitId, recipients }` | startup | Branch lines appear |
| [live] `split_payout` | `{ dealId, estimated: true, payouts: { storeId, investorId, amount }[] }` (B09) | startup | Coins fly to stations (label as estimated) |
| [live] `deal_repaid` | `{ dealId, repaid, estimated: true }` | startup | Branch decouples |
| [live] `capital_confirmed` | `{ dealId, investorId, amount, confirmedBy: "founder" }` | that investor + the startup's founder | The investor's station lights up as "capital received (founder-confirmed)" |
| [live] `split_missing` | `{ dealId }`, checked every minute | startup | Warning |
| [live] `demo_reset` | `{ deletedSplits }` | startup | Reload state |
| [live] `demo_sale_failed` | `{ productId, checkoutUrl, error, browserMissing }` | startup | Toast with the error; offer paying `checkoutUrl` by hand |
| [live] `credits_granted` | `{ credits }` | investor | Wallet updates |
| [planned] `invite_sent` (T4) | `{ ticketId, startupName }` | startup + investor | A pale-blue ticket slides to the investor |
| [planned] `invite_declined` (T4) | `{ direction }` | startup + investor | DECLINED stamp |
| [planned] `ticket_returned` (T3) | `{ ticketId, direction, paidWith }` | startup + investor | RETURNED stamp, the ticket flies back |
| [planned] `plan_changed` (T5) | `{ plan }` | startup or investor | Season-ticket badge |
| [planned] `tickets_earned` (T6) | `{ earned, milestone }` | startup | A ticket prints out of the ticket office |
| [live] `agent_query` | `{ results, credits }` | investor | — |
| [live] `twins_found` | `{ count, names }` | startup | Ghost trains appear |
| [live] `killers_found` | `{ count }` | startup | Signs on dead tracks |
| [live] `why_now_ready` | `{ verdicts: { twin, category, verdict }[] }` | startup | Signals light up |
| [live] `killer_signal` | `{ twin, category, type, result: { url, title, summary, importance, publishedAt } \| null }` | startup | Storm cloud |
| [live] `research_step` | `{ jobId, step, status: "running" \| "done" \| "skipped" \| "failed", detail?, error? }` | startup | Progress |
| [live] `research_done` | `{ jobId, status: "done" \| "failed", error }` | startup | Refetch `/startups/:id` |
| [live] `history_progress` | `{ twin, done, total, snapshots?, skipped?, error? }` | startup | Progress per twin |
| [live] `backtest_step` / `backtest_done` | same as `research_step` / `research_done` | — | Backtest progress |
| [live] `real_deals_ready` | `{ fund, deals: number }` | investor | Departure board updates |
| [live] `real_deals_failed` | `{ fund, error }` (generic error) | investor | Keep previous board; offer retry |
| [live] `new_fund` | `{ fund, size, focus, url, foundAt, matchedStartupIds, sectors, evidence }` | — | New station being built; associations filtered per actor |

**Refetch rule.** After `sale`, `traction_updated`, `threshold_crossed`, `matched`, `intro_*`, `deal_*`, `capital_confirmed`, `split_payout` or `demo_reset`, refetch `GET /startups/:id` and the current investor's `GET /investors/:id/feed`. Events carry enough to animate right away; the refetch brings the full state.

---

## Differences from `web/src/api/types.ts` today

The UI's types are slightly behind the server. Add these fields (they're already returned):

- B02: `StartupSummary.name`, `oneLiner` and `creemStoreId` are nullable for actor-aware requests; send `X-Actor` on API requests and URL-encoded `?actor=` on SSE before enabling `REQUIRE_ACTOR=true`.
- `StartupDetail.tickets: Ticket[]`
- `StartupDetail.research.twinInvestors: TwinInvestorRow[] | null`
- `FeedItem.ticket: Ticket | null`
- `Deal.recipients[].cap: number | null`
- `requestIntro` / `respondIntro` return `{ match, ticket }`, not only `{ match }`
- Event types `credits_granted`, `agent_query`, `demo_reset`, `demo_sale_failed` exist but aren't in `EVENT_TYPES`

## Local data to develop against

This is **test data on the backend laptop only**: `.data/` isn't committed, and the demo startup hasn't been chosen. Running `npm start` in `server/` with that seeded DB (`.data/app.db`) gives you: startup **Seizury Diary** (codename shown in `/startups`) with 2 launched tiers (€9 and €19/month) and 3 test sales (MRR €37); investors **Aurora Angels**, **Northern Health Fund** and **Lapland Seed**, all `alerted`, with 100 credits each; 2 background startups with no sales. Research is empty until the demo startup is chosen and the research is run. Until then, use `web/src/dev/sample-research.json`.
