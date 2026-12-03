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
| 402 | No tickets or credits left, or insufficient credits for an agent action | Offer the caller’s credit-pack checkout |
| 404 | Unknown startup/investor | — |
| 409 | A step must run first (e.g. "Run the twins step first", "Refresh traction first", investor not matched) | Show the message |
| 503 | Claude or Keenable key not configured (`needs: "keenable"` when it's Keenable) | Fall back to cached/fixture data |
| 202 | Accepted, runs in the background; results arrive as events | Show progress from the event stream |

**Who is calling (B02, Matteo): backend implemented; UI switch pending.** Send `X-Actor: founder:<startupId>` or `X-Actor: investor:<investorId>`. Native EventSource can't send headers, so use `/events/stream?actor=<URL-encoded actor>` there. The referenced startup/investor must exist. This is demo-grade identity selected by the role switcher, **not authentication**: someone who knows another ID can impersonate that role.

- The investor sees the startup’s codename in lists and detail. Before a match, `oneLiner` and `creemStoreId` are `null`, and `name` is `null` until a match or invitation. The feed keeps its existing `AnonymousProfile` shape (`name` omitted when anonymous). A founder's invitation reveals the startup name immediately to its recipient in the startup list, detail, investor feed and `invite_sent` event. Only that recipient gets the name, including after decline or return.
- Anonymous startup detail keeps traction but sets every research field to `null` (research text, pricing and checkout links can reveal identity). It returns only the calling investor's matches/tickets and no deals. After matching, research is visible, but matches, tickets and deal recipients remain limited to that investor; deals are returned only when they participate. A founder sees their own full detail; other startups remain anonymous to them.
- All non-read actions under `/startups/:id/*` require that startup's founder (`403` otherwise), including invites, intro responses, checkout, launch, research, offer, deals/reset/verify, watch, and traction refresh. Startup wallet and ticket lists also require that founder. Private `/investors/:id/*` resources/actions require that investor; `GET /investors/:id/real-deals` is the public market-intelligence exception for either role.
- Event history and SSE share one visibility policy. Investor-scoped events go only to that investor and, when startup-scoped, that startup's founder. Unmatched startup event payloads use an allowlist. The recipient of `invite_sent` sees the startup name. Other names, pricing/checkout text, URLs and unknown payload fields are withheld. Wallet and plan events are private to the wallet owner. Unknown anonymous event types have `{}` payloads. Matched investors see only their own entries in `deal_opened.recipients` / `split_payout.payouts`. `tranche_unlocked` goes to the founder and the investors of that deal only. Global `new_fund` events expose public fund information but filter `matchedStartupIds` to startups the actor may identify. Global backtest events expose only `jobId`, `step` and `status` (no error/detail text); other unknown global events are withheld. Identity visibility is rechecked at delivery, including on an already-open stream.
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
  growthPct: number | null;    // month over month, null with < 2 months of revenue. With a first-year baseline (below): MRR growth over the last completed month
  churnPct: number | null;     // null without subscriptions
  series: { timestamp: number; grossRevenue: number; netRevenue: number }[]; // monthly, oldest first
}

type KillerCategory = "no_distribution_channel" | "nobody_pays" | "price" | "market_not_ready" | "regulation" | "competition" | "ran_out_of_money" | "technology" | "team";

// Twin.url: null when research found no site; the history step looks it up and fills it in when the domain matches the name.
interface Twin { name: string; url: string | null; status: "alive" | "dead" | "acquired" | "pivoted" | "unknown"; startYear: number | null; endYear: number | null; similarity: string; evidence: Evidence[];
                 filledFrom?: { startYear?: string; endYear?: string; url?: string } }  // values filled by step twin_dates, and where from (e.g. "TrustMRR founding date")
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
interface GoToMarket {
  firstCustomer: string;                                                // who to sell to first, one sentence
  channels: { channel: string; why: string; evidence: Evidence[] }[];  // 1–3, each citing a twin or competitor
  firstSteps: string[];                                                 // 2–5, in order
  avoid: { twin: string; lesson: string }[];                            // the twins' mistakes, from why they died
}
interface LaunchPlan { positioning: string; goToMarket?: GoToMarket /* absent on older or hand-edited plans */; tiers: Tier[] }

interface TwinInvestorRow { company: string; investor: string; rounds: string; first_seen: string; source: string; twin: string; twinStatus: Twin["status"] } // all strings from SELECT, "" when unknown

interface Thesis { sectors?: string[]; countries?: string[]; minMrr?: number; minGrowthPct?: number; maxChurnPct?: number; minActiveSubscriptions?: number; minCustomers?: number /* paying customers verified by CREEM, one-time buyers included */ }
interface ThesisCheck { matches: boolean; reasons: { rule: string; ok: boolean; detail: string }[] }
type MatchStatus = "none" | "alerted" | "intro_requested" | "matched" | "declined";
interface Match { investorId: string; startupId: string; matches: boolean; check: ThesisCheck; status: MatchStatus; investorName?: string }

interface TicketStamp { action: "intro" | "invite" | "accept" | "decline" | "return" | "invest"; by: "investor" | "startup" | "platform"; credits: number; amount: number; ref: string | null; at: number }
interface Ticket {
  id: string; investorId: string; startupId: string;
  status: "requested" | "boarded" | "declined" | "returned";
  direction: "investor_to_startup" | "startup_to_investor";
  paidWith: "earned" | "allowance" | "credits" | null;
  expiresAt: number | null; // Unix ms while awaiting a response, otherwise null
  stamps: TicketStamp[];
  value: { credits: number; invested: number };
}
// Legacy tickets keep their original history and read as investor_to_startup.
// A historical return stamped by the startup records a refund under the old decline policy.
interface DealTerms { amount: number; sharePct: number; capMultiple: number; tranches?: Tranche[] }  // amount in cents, sharePct a whole number 1–50, cap 1–3×
interface Milestone { kind: "customers" | "mrr"; value: number /* customers, or MRR in cents */; label: string /* "3 paying customers", "€1,000 MRR" */ }
interface Tranche { milestone: Milestone; amount: number /* cents */; unlockedAt: number | null /* Unix ms */ }
// A milestone cheque: `tranches` set, `amount` = their sum (committed). Only unlocked tranches are funded.
interface Repayment { cap: number; repaid: number; remaining: number; progress: number /* 0–1 */; capReached: boolean }
interface Deal {
  id: string; startupId: string; terms: DealTerms; splitId: string | null;
  status: "active" | "repaid" | "split_missing";
  recipients: { storeId: string; investorId: string | null /* null = platform cut */; sharePct: number; received: number; cap: number | null;
    capital: "pledged" | "confirmed" | null /* null for the platform cut */; capitalConfirmedAt: number | null }[];
  repayment: Repayment;
  createdAt: number;  // live: when the deal was opened
  splitStartedAt: number | null;  // live: when its CREEM split began paying; sales before it aren't paid out through it. null while a milestone cheque waits for its first tranche (then splitId is null too)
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
  risk: "low" | "medium" | "high" | null;  // [live] the B04 policy on the why-now verdicts, same as /offer; null for investors who can't see the research
  research: {
    twins: Twin[] | null;
    killers: Killer[] | null;
    whyNow: WhyNowVerdict[] | null;
    history: Record<string /* twin name */, TwinSnapshot[]> | null;
    launchPlan: LaunchPlan | null;
    launched: LaunchedTier[] | null;
    twinInvestors: TwinInvestorRow[] | null;
    curves: TwinCurves | null;          // as of the last research run (see /curves)
    verifiedRevenue: Record<string /* twin name */, TrustMrrProfile | null> | null; // null value = twin not on TrustMRR
    revenueHistory: Record<string /* twin name */, TwinRevenueHistory> | null;     // [live] see "Research step revenue_history"
    favors: Favor[] | null;             // [live] what made each twin grow
    favorsNow: FavorVerdict[] | null;   // [live] is each market favor still available today
    newFactors: NewFactor[] | null;     // [live] new killers / favors in today's market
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

**[live] `POST /startups/:id/research/run`** body `{ steps?: ("twins"|"killers"|"why_now"|"favors"|"favors_now"|"new_factors"|"history"|"verified_revenue"|"twin_dates"|"revenue_history"|"revenue_fill"|"curves"|"twin_investors")[], force?: boolean }` → `202 { jobId, job: Job }`. Runs the steps in this order in the background (all of them by default). A step whose result is already stored is `skipped` unless `force`. History resumes per twin; `twin_investors` is skipped without a Keenable key. If a run is already going for this startup, you get that job back instead of a second run. Progress: `research_step` events, then `research_done`. Then refetch `GET /startups/:id`.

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

**[live] `GET /startups/:id/curves`** → `TwinCurves`. F3: the twins' growth over time, for moving the ghost trains with the slider. Computed from stored history, no API calls (`409` before twins exist). Month 0 is the month Time Machine first captured the twin's site, or the twin's founding month on TrustMRR if earlier (a public-launch proxy).
```json
{ "twins": [
  { "twin": "Pear Therapeutics", "status": "dead", "month0": "2019-01-01",
    "points": [
      { "month": 0,  "asOf": "2019-01-14T00:00:00Z", "teamSize": 40,  "openJobs": 12,  "minPrice": 0,    "currency": null, "tagline": "…", "trust": "reported", "source": "https://..." },
      { "month": 24, "asOf": "2021-01-10T00:00:00Z", "teamSize": null, "openJobs": null, "minPrice": 2900, "currency": "$",  "tagline": "…", "trust": "reported", "source": "https://..." } ],
    "endMonth": 54, "endTrust": "estimated", "verifiedRevenue": null },
  { "twin": "AI SuitUp", "status": "alive", "month0": "2023-02-01",
    "points": [ { "month": 35, "asOf": "2026-01-01", "teamSize": null, "openJobs": null, "minPrice": null, "currency": null, "tagline": null,
                  "revenue": 542700, "revenueCurrency": "USD", "trust": "verified", "source": "https://trustmrr.com/startup/ai-suitup" } ],
    "endMonth": null, "endTrust": null,
    "verifiedRevenue": { "source": "TrustMRR", "url": "https://trustmrr.com/startup/ai-suitup", "provider": "Stripe", "allTime": 64945500, "last30Days": 71200, "mrr": 0, "syncedAt": "2026-12-03T08:36:06.253Z" } } ] }
```
- `trust`: `verified` (payment-provider revenue) · `filed` (official filings) · `reported` (the company's own pages) · `estimated` (our approximation). Points read from the twins' own sites are `reported`. Twins listed on [TrustMRR](https://trustmrr.com) add one `verified` point per month (up to the last 12 months) with `revenue` in **USD cents** as their payment provider recorded it; `verifiedRevenue.provider` names that provider (`Stripe`, `Creem`, …). Show the provider and link `verifiedRevenue.url`. Website points have `revenue: null`.
- **Research step `verified_revenue`** (between `history` and `curves`): looks each twin up on TrustMRR's public pages (no key) and keeps a profile only when it is the same company (same website or name). Stored as `research.verifiedRevenue`; event `verified_revenue_found { count, names }`.
- **[live] Research step `revenue_history`** (after `verified_revenue`): each twin's revenue **month by month from its start to its end (or today)**, every month labelled with how far it can be trusted. Stored as `research.revenueHistory`; event `revenue_history_ready { count, names }`. Sources, in order of trust:
  - `verified`: monthly revenue from the twin's TrustMRR page, plus older months from archived copies of it (Keenable Time Machine);
  - verified totals (`checkpoints`): all-time revenue on the live page and on each archived copy; a stretch of months must add up to the difference between two totals;
  - `reported`: dated figures published on the web (MRR, ARR, a month's or a year's revenue), kept only when the quote is on the retrieved page, contains the number and names the twin;
  - `estimated`: every other month, interpolated between known ones and scaled to the verified totals. `basis: "average_of_total"` marks a stretch where only the total is known: a flat average, not a real shape.
```ts
interface TwinRevenueHistory {
  twin: string; status: Twin["status"]; currency: string /* "USD" from TrustMRR */; start: string | null; end: string | null; // YYYY-MM
  months: { month: string; revenue: number /* minor units */; trust: "verified" | "reported" | "estimated";
            basis: "payment_provider" | "reported_figure" | "interpolated" | "average_of_total" | "reference_class"; source: string | null;
            smooth?: number /* estimated months: the smooth estimate before variability */ }[];
  checkpoints: { through: string /* YYYY-MM */; cumulative: number; observedAt: string | null; source: string }[];
  figures: { period: string /* YYYY-MM or YYYY */; kind: "mrr" | "arr" | "monthly_revenue" | "annual_revenue" | "total_to_date";
             amount: number; currency: string; url: string; quote: string; used: boolean /* false: not placed on the series */ }[];
  coverage: { verified: number; reported: number; estimated: number }; // months of each kind
  notes: string[]; // e.g. "2023-06: sources disagree (100,000 vs 8,000 USD a month); shown as their median."
  variability?: { sigma: number; measuredSigma: number | null; samples: number; basis: "measured" | "capped" | "default" }; // given to estimated months (step revenue_fill)
}
```
  Show the trust of each month (e.g. solid line for verified, dashed for estimated) and the figures' quotes on hover.
- **[live] Research step `twin_dates`** (after `verified_revenue`, no API calls, always run): fills a twin's empty `startYear` (earliest of its TrustMRR founding date, first Time Machine capture of its site, first real revenue month), `endYear` for a dead or pivoted twin (latest stated failure date, else last Time Machine capture of its site) and `url` (TrustMRR profile), and records the source in `filledFrom`. Never overwrites a value the twins step found.
- **[live] Research step `revenue_fill`** (after `revenue_history`, no API calls, always recomputed):
  - a twin with no revenue figure gets an estimate from the twins with data: their typical curve (median revenue at each month of age) over its own lifetime; a twin that closed runs at half that level and fades to zero by its closure. Its months are `estimated` with basis `reference_class` and no source;
  - estimated months (every basis but `payment_provider` / `reported_figure`) get the month-to-month variability measured on this market's real months: `variability.measuredSigma` is the spread of real consecutive months around their local trend (log scale); estimates get `sigma` = that spread capped at 30% (`basis: "capped"` when the cap applied; the twins mostly sell one-time purchases, which swing more than subscriptions), default 20% with fewer than 6 samples. Deterministic per twin and month; each stretch between verified totals still adds up; the smooth estimate stays in `smooth`. Verified and reported months are never changed.
- `minPrice` is in minor units in the twin's own currency (not converted): `0` = only a free plan listed, `null` = no price found.
- `endMonth` is mid-year of the twin's end year (so `endTrust: "estimated"`), and `null` for twins still alive. Twins with no captured history have no curve.

**[live] `GET /startups/:id/compare`** → F12: us vs our twins at the same age. Our month 0 is our first month with revenue on CREEM. `409` before our first sale.
```json
{ "ourMonth": 2, "ourMinPrice": 900, "closestTwin": "Pear Therapeutics",
  "rows": [ { "twin": "Pear Therapeutics", "status": "dead",
              "theirsAtSameMonth": { "month": 0, "asOf": "…", "teamSize": 40, "openJobs": 12, "minPrice": 900, "currency": "$", "tagline": "…", "trust": "reported", "source": "https://..." },
              "stillAliveAtOurAge": true, "monthsLeftAtOurAge": 52, "priceGapPct": 0 } ] }
```
- `theirsAtSameMonth` is the twin's latest **website** point at or before our month (its first one if we're younger), or `null` if it has none.
- `ourRevenue` `{ month, revenue, currency }`: our gross revenue in our last completed month (`ourMonth − 1`); `rows[].theirRevenueAtSameMonth` `{ month, revenue, currency, source, trust }`: the twin's verified revenue (TrustMRR, USD cents) in that same month of its life, or the latest month before it (`trust: "verified"`); without one, the month at that age in its revenue history (`trust` as there: `reported` or `estimated`; month 0 when we have no completed month yet); `null` when there is none. Currencies are not converted: show both with their own symbol.
- `priceGapPct`: our lowest launched price vs theirs at that month, in percent (`+` = we charge more); currencies aren't converted.
- `closestTwin`: the twin with the smallest price gap; `null` when no prices compare.

**[live] Favors, favors now, new factors.** Research steps after `why_now`, same evidence rules as killers (a quote on a retrieved page, or dropped):
```ts
interface Favor { twin: string; category: "distribution_channel" | "willingness_to_pay" | "pricing" | "market_timing" | "regulation" | "weak_competition" | "technology" | "funding" | "team";
                  explanation: string; helpedAround: string | null /* ISO date */; evidence: Evidence[] }  // up to 3 per twin, dead twins too
interface FavorVerdict { twin: string; category: Favor["category"]; indicator: string; then: { asOf: string; evidence: Evidence[] }; now: { evidence: Evidence[] };
                         verdict: "still_available" | "weaker" | "gone" | "unclear"; explanation: string; insufficientEvidence: boolean }  // market favors only
interface NewFactor { kind: "killer" | "favor"; category: string; explanation: string; evidence: Evidence[] }  // from pages of the last 18 months, not in any twin's story
```
`funding` and `team` were the twin's own (shown, not checked or scored), like `team` and `ran_out_of_money` for killers. Events `favors_found { count }`, `favors_now_ready { verdicts }`, `new_factors_found { killers, favors }`.

**[live] `GET /startups/:id/forecast`** → our revenue over the next 12 months, **by analogy with the twins** (`agents/forecast.ts`). Pure computation, instant, no model call; founder or a matched investor (`403` otherwise); `409` before the `revenue_history` step. How it works:
1. `ourLevel`: our CREEM-verified monthly revenue now (average of the last 3 full months, or this month's run rate in the first month); `null` before the first sale (no bands).
2. Each twin with a revenue history is matched **by size**: the month its revenue was closest to ours, on the way up when possible. What it did over the next 12 months, applied to our level, is one future (`analogs[].path`); a twin that closed goes to zero (`closesAfter`).
3. Each future is weighted by size fit × data quality (verified 1, reported 0.8, interpolated 0.5, launch ramp 0.3, flat average 0.15) × relevance today: each killer or favor of that twin that still holds ×1.3, gone ×0.7; each new killer adds 15% to the twins that failed, each new favor to those that survived (capped 0.25–4). Matching prefers months with real data over a twin's assumed launch ramp (weight 0.15) and estimates from other twins (0.3). `reasons` says why, in plain words.
4. `bands`: weighted 10th / 50th / 90th percentile and mean per month; `stillSelling`: weighted share of futures with revenue after 12 months.
5. `validation`: each twin forecast from its own past with only the other twins, at real (verified or reported) months with a real month 12 later; `coverage` = share landing inside the 10–90% band, `medianAbsErrorPct` = median error of the 50% line. Factor verdicts are today's, so it isn't blind to hindsight.
```json
{ "horizonMonths": 12, "currency": "EUR", "fx": { "eurToUsd": 1.08, "note": "…" },
  "ourLevel": 120000, "ourLevelBasis": "Average of the last 3 full months of CREEM-verified revenue",
  "ours": [ { "month": "2026-11", "revenue": 120000 } ],
  "bands": [ { "monthsAhead": 1, "month": "2027-01", "p10": 90000, "p50": 130000, "p90": 180000, "mean": 132000 } ],
  "stillSelling": 0.72,
  "analogs": [ { "twin": "Photo AI", "status": "alive", "weight": 0.41, "matchedMonth": "2023-02", "matchedRevenue": 118000, "sizeRatio": 1.02,
                 "dataQuality": 0.74, "relevance": 1.5, "reasons": ["Distribution channel, which helped it, is still available"],
                 "path": [125000, 140000], "closesAfter": null } ],
  "skipped": [ { "twin": "GPTImage", "reason": "Not 12 months of history after a month near our size" } ],
  "newFactors": { "killers": 1, "favors": 0 },
  "validation": { "cases": 9, "inBand": 6, "coverage": 0.667, "medianAbsErrorPct": 38, "detail": [] },
  "chart": { "twins": [ { "twin": "Photo AI", "status": "alive", "points": [ { "offset": 0, "month": "2023-02", "revenue": 118000, "trust": "reported" } ] } ] },
  "notes": [] }
```
Chart: x = months from our "now" (`offset`; each twin's curve is shifted so its matched month is at 0), y = revenue in EUR; our past (`ours`) up to 0, the band from 1 to 12, the twins' curves through both. It supersedes `/projection`'s `scenarios` once merged.

**[live] `GET /startups/:id/projection`** → where we could go, read against the twins' verified revenue (TrustMRR). Pure computation, instant; works before our first sale (`ourMonth: null`, no `following`). Founder, or a matched investor.
```json
{ "ourMonth": 0, "ourMrr": 29700, "currency": "EUR",
  "ours": [ { "month": 0, "revenue": 29700 } ],
  "atOurAge": [ { "twin": "gptimage", "status": "alive", "month": 0, "revenue": 4100, "currency": "USD", "provider": "Creem", "source": "https://trustmrr.com/startup/gptimage" } ],
  "following": { "twin": "gptimage", "ratio": 7.24 },
  "scenarios": [ { "twin": "AI SuitUp", "status": "alive", "provider": "Stripe", "monthlyGrowthPct": 4.2, "basedOnMonths": 11,
                   "mrrIn": [ { "months": 3, "mrr": 33600 }, { "months": 6, "mrr": 38000 }, { "months": 12, "mrr": 48500 } ],
                   "source": "https://trustmrr.com/startup/ai-suitup", "trust": "estimated" } ],
  "endings": [ { "twin": "GenPic", "status": "dead", "endMonth": 18 } ] }
```
- `atOurAge`: twins with a verified revenue month at our month of life. `following`: the one closest to our revenue now (`ratio` = ours ÷ theirs, currencies not converted), i.e. "you are on the line of X". `null` when none.
- `scenarios`: our MRR carried 3, 6 and 12 months ahead at each twin's own compound monthly growth over its verified months (at least 3, the current partial month left out, clamped to −50%…+100% a month). Sorted fastest first. Always `estimated`: say "if you grow like X did".
- `endings`: the month of life at which dead twins closed (estimated), as markers on the same timeline.

**[live] `GET /backtests`** → `BacktestResult[]`. F6: cached replays of the method as of a past date.
```json
[ { "id": "bt_1a2b3c4d", "asOf": "2021-01-01",
    "case": { "name": "Teamflow", "oneLiner": "Virtual office for remote teams", "sector": "Remote work", "asOf": "2021-01-01" },
    "predicted": { "risk": "high", "twins": ["…"], "killers": [ { "twin": "…", "category": "market_not_ready" } ],
                   "verdicts": [ { "twin": "…", "category": "market_not_ready", "verdict": "still_alive" } ],
                   "survivors": ["…"], "score": -0.5, "reasons": ["1 market cause that killed a twin still holds", "1 weaker"] },
    "actual": { "outcome": "dead", "explanation": "…", "evidence": [ { "url": "https://...", "quote": "…" } ] },
    "correct": true,
    "limitations": ["…"], "ranAt": 1764756000000 } ]
```
`outcome`: `dead | pivoted | acquired | alive | unknown`. `correct` is `true`/`false` (high risk vs died or pivoted, low risk vs survived or acquired), or `null` when the risk was medium, there was no sourced signal at all (the risk is then "high" by policy, not by evidence), or the outcome unknown. `dead` includes bankruptcy, liquidation or administration even when the assets were then sold; `acquired` means bought as a going business. `survivors`, `score` and `reasons` are missing on results recorded before the balanced score. The "predicted" side uses only pages from before `asOf`; the "actual" side uses only pages from after it.

**[live] `POST /backtests`** body `{ name, oneLiner, sector, country?, asOf: "YYYY-MM-DD" }` → `202 { jobId, job }`. Runs in the background (steps `twins`, `killers`, `why_now`, `outcome`; events `backtest_step`, then `backtest_done`). Re-running the same name and date replaces its result. Slow and paid: run before the demo, not on stage.

### Launch (Launcher)

**[live] `POST /startups/:id/launch/plan`**, with no body: Claude proposes how to sell (`goToMarket`) and what to charge (`tiers`) for a startup with a working product and no customers. It reads the twins, their past prices, their verified revenue (TrustMRR), why the dead ones died and whether that still holds, fresh Killer Watch news, current competitor pricing and how survivors found their first customers. Or send your own `LaunchPlan` (1–3 tiers; `rationale`/`evidence`/`goToMarket` optional) to save an edited plan. → `LaunchPlan`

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

**[live] `PATCH /investors/:id/thesis`** body `Thesis` → `Investor & { matches: Match[] }`. That investor only. Re-checks every startup: an `alerted` match the new thesis no longer fits goes back to `none`; a startup that now fits raises `threshold_crossed`. Intros already requested, matched or declined stay as they are.

Traction can include a **first-year baseline** set by `npm run year-one` (months before the startup's CREEM store existed). Live CREEM sales are added on top, so every sale still moves `mrr`, `customers` and `series`. The Studiolo demo uses none: it has just launched, and all its traction is real CREEM test sales.

Early-stage investors enter at **milestones**: `minCustomers` (paying companies) or a small `minMrr`. The demo angels enter at 1, 2 and 4 paying companies; the last one is re-armed one company above today's count (`npm run rehearse -- --arm-only`), so the demo sale crosses it live.

**[live] `GET /investors/:id/feed`** → the investor's deal flow (anonymous until matched or invited):
```ts
{ status: MatchStatus; check: ThesisCheck; profile: AnonymousProfile; ticket: Ticket | null }[]
```

**[live] `POST /investors/:id/intro`** body `{ startupId }` → `{ match: Match; ticket: Ticket }`. Issues a requested ticket with an `intro` stamp by the investor. Repeating an open intro returns the same ticket without another charge. A pending invite returns `409` with `{ error, ticket }`. Event `intro_requested`.

**[live] `POST /startups/:id/intro/respond`** body `{ investorId, accept: boolean }` → `{ match: Match; ticket: Ticket }`. Accepting boards the ticket, reveals the startup name and emits `matched`. Declining stamps `decline` by the startup, keeps the fare spent and emits `intro_declined` with `{ refundedCredits: 0, direction }`.

**[live] `POST /startups/:id/invite`** (founder) body `{ investorId }` → `{ match: Match; ticket: Ticket }`. Issues a requested ticket with direction `startup_to_investor` and an `invite` stamp by the startup. The invited investor learns the startup name immediately. If a ticket is already open for the pair, returns `409` with `{ error, ticket }`. Event `invite_sent`.

**[live] `POST /investors/:id/invite/respond`** (investor) body `{ startupId, accept: boolean }` → `{ match: Match; ticket: Ticket }`. Accepting stamps `accept` by the investor, boards the ticket, sets the match to `matched` and emits `matched`. Declining stamps `decline` by the investor, keeps the fare spent and emits `invite_declined` with `{ direction }`.

Both send routes require verified traction that matches the investor's thesis. A decline starts a 30-day cooldown for that sender and pair. These checks return `409`. Both sides pay with the monthly allowance before spending credits at 10 per ticket, and founders use earned tickets first. When all payment sources are empty, sending returns `402`. Answering an expired ticket or a ticket in the opposite direction returns `409`.

**[live] Answer guarantee.** The server checks for expired requested tickets in both webhook delivery modes. Each expires after `TICKET_TTL_HOURS` (default 168), receives a `return` stamp by `platform` and is marked `returned`. The sender gets back the earned ticket, the allowance slot for the original month, or the credits, using the ticket ID as the refund idempotency key. Event `ticket_returned` carries `{ ticketId, direction, paidWith }`. **[live] `POST /demo/expire-tickets`** returns all open tickets immediately and responds with `{ returned: number }`. Available in CREEM test mode to founders or in the legacy no-actor mode.

**[live] `GET /investors/:id/tickets`** → `(Ticket & { codename: string })[]`. **[live] `GET /startups/:id/tickets`** (founder) → `(Ticket & { investorName: string })[]`. Both lists include ticket history in both directions.

**[live] `GET /investors/:id/wallet`** and **[live] `GET /startups/:id/wallet`** share the same response shape.

```json
{ "plan": "free", "credits": 90, "earned": 1,
  "allowance": { "included": 2, "used": 1, "resetsAt": 1767225600000 },
  "fares": { "intro": 10, "ticket": 10, "agentQuery": 1 }, "perPack": 100, "ticketTtlHours": 168 }
```
`plan` is `free | season`. `credits` is `null` before the first pack. `earned` is always `0` for investors. Allowance resets at midnight UTC on the first of each month. `fares.intro` is an alias of `fares.ticket`.

**[live] `POST /investors/:id/credits/checkout`** and **[live] `POST /startups/:id/credits/checkout`** → `{ checkoutUrl }`. The €49 pack grants 100 credits to the wallet owner on a paid checkout and emits `credits_granted`.

**[live] `GET /plans`** returns the pricing table.

```json
[ { "side": "founder", "plan": "free", "price": 0, "ticketsPerMonth": 2, "features": ["Twins summary"] },
  { "side": "founder", "plan": "season", "price": 2900, "ticketsPerMonth": 5, "features": ["Full twins research", "Earned tickets"] },
  { "side": "investor", "plan": "free", "price": 0, "ticketsPerMonth": 2, "features": ["Alerts 24 h later"] },
  { "side": "investor", "plan": "season", "price": 14900, "ticketsPerMonth": 20, "features": ["Instant alerts", "Agent API"] } ]
```
Alerts currently arrive immediately on both plans.

**[live] `POST /startups/:id/plan/checkout`** and **[live] `POST /investors/:id/plan/checkout`** body `{ plan: "season" }` → `{ checkoutUrl }`. CREEM confirmation (`subscription.active` or `subscription.paid`) activates the season through the confirmed period end. Cancellation, expiration or reaching the period end reverts the wallet to free. Event `plan_changed` carries `{ plan }`.

**[live] Earned tickets.** A verified EUR MRR refresh grants the founder one ticket when MRR first reaches €1k, €5k, €10k or a subsequent €10k milestone. Event `tickets_earned` carries the resulting balance and milestone in cents.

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

**[live] `POST /startups/:id/offer`** body `{ risk?: "low"|"medium"|"high" }` → `{ risk, assessment: { level, score, signals, reasons: string[] }, terms: DealTerms, repayment: Repayment }`. Proposed terms from verified MRR; risk defaults to the research (below), `assessment` explains it. `409` without traction.
[live] **Below €2,000 MRR the offer is a milestone cheque**: €50,000 committed in three tranches, €5,000 at 3 paying customers, €15,000 at €1,000 MRR, €30,000 at €5,000 MRR. Share and cap follow the risk as usual. Tranches unlock only from traction verified by CREEM: when the deal opens (milestones already reached) and on every later traction refresh, each with a `tranche_unlocked` event. `unlockedAt` values sent in the terms are ignored. The repayment cap counts only unlocked money (`fundedAmount × capMultiple`); with nothing unlocked the cap is 0 and the deal isn't repaid. **No split before the first tranche:** a cheque with nothing unlocked opens with `splitId: null` and pays no one; the CREEM split is created when the first tranche unlocks (event `split_started`), and only sales from then on are paid out. If CREEM fails to create it, the next traction refresh retries.
[live] The default risk policy (`assessRisk` in `server/src/domain/deal.ts`), a balance of sourced signals:
- Only **market causes** count (`nobody_pays`, `price`, `no_distribution_channel`, `market_not_ready`, `regulation`, `competition`, `technology`). A twin's own `team` or `ran_out_of_money` are lessons, shown but not scored (and not sent to why-now).
- **Red** −1: a market cause still alive. **Green**: gone +1, weaker +0.5, each twin still operating +1 (at most 2). `unclear` verdicts add nothing.
- Score ≥ 1 → `low`, ≤ −1 → `high`, in between `medium`. **No sourced signal at all → `high`** (B04: unknown risk is never low).

Sending `risk` in the body overrides the policy.

**[live] `POST /startups/:id/deals`** body:
```json
{ "terms": { "amount": 1000, "sharePct": 8, "capMultiple": 1.2 },
  "participants": [ { "investorId": "...", "weight": 0.5 }, { "investorId": "...", "weight": 0.25 }, { "investorId": "...", "weight": 0.25 } ],
  "platform": { "storeId": "...", "sharePct": 1 },
  "requireMatch": true }
```
Weights must add up to 1; 1–9 investors; `platform` optional. → `201 Deal`. Creates the real CREEM split and adds an `invest` stamp to each boarded ticket. Event `deal_opened`. `409` if an investor hasn't matched, or the startup already has an active deal.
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

**[live] `POST /voice/narrate`** body `{ eventId: number }` → `{ say: string, scene: SceneCommand[] }`, or `204` when the event doesn't get a line, `404` for an unknown id. Instant (fixed lines, no Claude). Call it for live events from the stream (`sale`, `threshold_crossed`, `intro_requested`, `matched`, `intro_declined`, `deal_opened`, `tranche_unlocked`, `split_payout`, `deal_repaid`, `killer_signal`, `store_launched`, `research_done`) and queue the line; never talk over the founder's question.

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
| [live] `intro_declined` | `{ refundedCredits: 0, direction }` | startup + investor | DECLINED stamp |
| [live] `deal_opened` | `{ dealId, terms, splitId, recipients }` | startup | Branch lines appear |
| [live] `split_started` | `{ dealId, splitId, funded, committed }` | startup | The branch line connects: payouts begin |
| [live] `tranche_unlocked` | `{ dealId, milestone: Milestone, amount, funded, committed }` | startup; investors only of that deal | Milestone flag on the branch line, money unlocks |
| [live] `split_payout` | `{ dealId, estimated: true, payouts: { storeId, investorId, amount }[] }` (B09) | startup | Coins fly to stations (label as estimated) |
| [live] `deal_repaid` | `{ dealId, repaid, estimated: true }` | startup | Branch decouples |
| [live] `capital_confirmed` | `{ dealId, investorId, amount, confirmedBy: "founder" }` | that investor + the startup's founder | The investor's station lights up as "capital received (founder-confirmed)" |
| [live] `split_missing` | `{ dealId }`, checked every minute | startup | Warning |
| [live] `demo_reset` | `{ deletedSplits }` | startup | Reload state |
| [live] `demo_sale_failed` | `{ productId, checkoutUrl, error, browserMissing }` | startup | Toast with the error; offer paying `checkoutUrl` by hand |
| [live] `credits_granted` | `{ credits }` | startup or investor | Wallet updates |
| [live] `invite_sent` | `{ ticketId, startupName }` | startup + investor | A pale-blue ticket slides to the investor |
| [live] `invite_declined` | `{ direction }` | startup + investor | DECLINED stamp |
| [live] `ticket_returned` | `{ ticketId, direction, paidWith }` | startup + investor | RETURNED stamp, the ticket flies back |
| [live] `plan_changed` | `{ plan }` | startup or investor | Season-ticket badge |
| [live] `tickets_earned` | `{ earned, milestone }` | startup | A ticket prints out of the ticket office |
| [live] `agent_query` | `{ results, credits }` | investor | — |
| [live] `twins_found` | `{ count, names }` | startup | Ghost trains appear |
| [live] `killers_found` | `{ count }` | startup | Signs on dead tracks |
| [live] `why_now_ready` | `{ verdicts: { twin, category, verdict }[] }` | startup | Signals light up |
| [live] `killer_signal` | `{ twin, category, type, result: { url, title, summary, importance, publishedAt } \| null }` | startup | Storm cloud |
| [live] `research_step` | `{ jobId, step, status: "running" \| "done" \| "skipped" \| "failed", detail?, error? }` | startup | Progress |
| [live] `research_done` | `{ jobId, status: "done" \| "failed", error }` | startup | Refetch `/startups/:id` |
| [live] `history_progress` | `{ twin, done, total, snapshots?, skipped?, error? }` | startup | Progress per twin |
| [live] `revenue_history_ready` | `{ count, names }` | startup | Twins' revenue curves ready |
| [live] `favors_found` | `{ count }` | startup | Green markers on the twins' tracks |
| [live] `favors_now_ready` | `{ verdicts: { twin, category, verdict }[] }` | startup | Favor signals light up |
| [live] `new_factors_found` | `{ killers, favors }` | startup | New signals along our track |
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
