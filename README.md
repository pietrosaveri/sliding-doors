# Sliding Doors

Startups learn how to sell from the startups that came before them, and get funded by their own sales.

- **Founders** get their historical twins (who tried this before, what killed them, whether that is still true today), a price plan turned into a real CREEM store, and verified traction.
- **Investors** get alerts the day a startup's verified CREEM revenue crosses their thesis, anonymous profiles until both sides say yes, and repayment through a CREEM revenue split.
- **Founders and investors** can send tickets to each other. Each side spends its monthly allowance before using CREEM credits, and founders spend earned tickets first. A reply settles the ticket. If nobody answers in seven days, the sender gets their fare back. An investor's agent pays 1 credit per query.

See [PLAN.md](PLAN.md) for the full plan.

## Layout

| Folder | What |
|---|---|
| `server/` | API (TypeScript, Hono, Node's built-in SQLite). Agents, CREEM and Keenable integration, tests |
| `web/` | Frontend: the 3D train world (React + react-three-fiber) |
| `.data/` | Local database and CREEM sandbox credentials (git-ignored) |

## Run

Needs Node 22.13+.

```bash
cp .env.example .env      # optional: add keys as you get them
cd server && npm install && npm start      # API on :8787
npm run seed                                # demo world on the real CREEM test API: 3 real test sales + a credit pack per investor
cd ../web && npm install && npm run dev     # UI
```

Check that both sides have tickets in their wallets. Use `cd server && npm run credits` to top up demo investors or buy packs through either wallet's checkout endpoint.

Fire a live sale during the demo: `POST /api/startups/:id/demo-sale` (the UI's button), or by hand `cd server && npm run buy -- <checkout-url>`. Both complete a CREEM test-card purchase in a headless browser, installed once with `npx playwright install chromium`.

To rehearse a timeout, call `POST /api/demo/expire-tickets` in test mode. To rehearse again from a clean state, call `POST /api/demo/reset` (removes splits, deals and tickets; keeps research, products, investors and credits).

## What each integration does

| Agent | Does | CREEM | Keenable |
|---|---|---|---|
| **Scout** (`server/src/agents/scout.ts`) | Twins, what killed them, Why now, twins' pages over time | | `POST /v1/search` (with `query_time` for the past), Time Machine `versions` + `fetch` |
| **Launcher** (`launcher.ts`) | Price tiers from twins + competitors → real products and checkouts | `products.create`, `checkouts.create` | search |
| **Watcher** (`watcher.ts`) | Every sale → verified traction → thesis checks → split payouts | webhooks (HTTP or pull mode), `stats.getSummary`, `subscriptions.search` | |
| **Killer watch** (`monitors.ts`) | Alerts when a cause that killed a twin comes back | | Monitors (SDK): signed webhooks when deployed, `results()` pulled every minute locally |
| **Matchmaker** (`matchmaker.ts`) | Threshold alerts, anonymous profiles, double consent and tickets in both directions, twins' investors, funds' real deals | Customer Credits (via the ticket desk) | SELECT (MCP) |
| **Dealmaker** (`dealmaker.ts`) | Revenue-share split for 1–9 investors (+ platform cut), payouts, removal at the cap | `splits.create/retrieve/delete` | |
| **Wallet / agent desk** (`agent-desk.ts`) | Investors' credit wallet: packs, ticket fares, paid API for their agents | Customer Credits (`createAccount`, `creditAccount`, `debitAccount`, balance), one-time product + checkout on our store | |

Platform setup: every startup that joins gets its own CREEM sandbox store (`POST /v1/sandboxes`) with a webhook on it, and the platform has its own store that sells credit packs and Season tickets and receives its cut of splits (`server/src/platform.ts`).

Claude (`claude-opus-5-5`, structured outputs, server-side refusal fallback) does the reasoning in Scout and Launcher. Every claim it stores must quote a page Keenable returned, or it is dropped (`server/src/domain/evidence.ts`).

## Tests

```bash
cd server
npm test              # unit + full flow with CREEM faked (fast, offline)
npm run test:live     # real CREEM test API (sandboxes, real test-card purchases, real splits) + real Keenable
```

Live tests create throwaway CREEM sandbox stores (they expire after 7 days).

## Things we learned about the APIs (so nobody loses time on them)

- `POST https://test-api.creem.io/v1/sandboxes` creates a test store with no account. Send a named `User-Agent`.
- Splits work between sandbox stores in test mode. CREEM doesn't expose split payouts through the API, so we compute them: `(amount_paid − tax) × 0.98 × share`.
- Split shares must be **whole percentages** (1–100). `2.5` gets `400 "recipients.0.amount must be an integer number"`, so a syndicate's shares are rounded to whole points that still add up to the agreed total (`server/src/domain/deal.ts`).
- A subscription sale fires both `checkout.completed` and `subscription.paid` for the same transaction: dedupe on the transaction id.
- `delivery_mode: "cli"` webhooks queue events you pull with `listPendingEvents` + `acknowledgeEvent`, so no public URL is needed. Events keep their `creem-signature`.
- One-time products must **not** send `billing_period` (CREEM rejects even `"once"`).
- Keenable's keyless search accepts `query_time` (web as of a date). Time Machine, SELECT and Monitors need an API key; Time Machine also needs Early Access.
- Pay with the test card through the checkout's card iframe; the fields need real keystrokes (see `server/scripts/test-purchase.ts`).
- Time Machine's `as_of` must be a full RFC 3339 timestamp (`2021-06-01T00:00:00Z`); a bare date gets a 400. The client converts dates for you.
- SELECT returns `rows[N]{col1,col2}:` followed by indented CSV lines, not a Markdown table. A big table comes back only as a 3-row `preview:` with a `result_set_id`; page it with `SELECT * FROM <id> LIMIT … OFFSET …` (done in `KeenableSelect.query`). Shape queries to return few rows (GROUP BY + LIMIT).
- SELECT runs DuckDB: no `GROUP BY` at the same level as `UNNEST` (extract in a CTE, unnest, then group). Never put example values in `SEM_EXTRACT` descriptions. Describe the company in `SEM_MATCH`, or namesakes slip in (another "Nile").
- A Keenable search monitor only reports pages published after it was created, so create monitors hours before the demo. The webhook is optional: without a public URL we pull `monitors.results()`.
