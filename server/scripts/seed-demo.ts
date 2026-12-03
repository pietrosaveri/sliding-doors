/**
 * Fills a running server with a demo world on the real CREEM test API:
 * one startup with a store and products, three angels and two background
 * startups, real test-card purchases so the numbers are verified, and a credit
 * pack for each angel so they can pay intro fares.
 *
 * This is TEST data (no research). For the real demo startup's research, use
 * `npm run prep -- --brief <file>` (scripts/prepare.ts).
 *
 * Safe to run again: everything is found by name first, and sales already made
 * count toward --sales.
 *
 *   npm start            # in another terminal
 *   npm run seed -- [--brief briefs/seizury.json] [--sales 3] [--api http://localhost:8787]
 */
import { readFileSync } from "node:fs";
import { buyCreditsForAll } from "./buy-credits.js";
import { testPurchase } from "./test-purchase.js";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};
const API = flag("api", "http://localhost:8787");
const SALES = Number(flag("sales", "3"));
const brief = JSON.parse(readFileSync(flag("brief", new URL("../briefs/seizury.json", import.meta.url).pathname), "utf8")) as {
  name: string;
  oneLiner: string;
  sector: string;
  country: string;
  launchPlan?: unknown;
};

async function call<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(API + path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(json)}`);
  return json as T;
}

/** Finds a startup by name, or creates it (with its own CREEM sandbox store). */
async function startupNamed(s: { name: string; oneLiner: string; sector: string; country: string }): Promise<{ id: string; codename: string; created: boolean }> {
  const found = (await call<{ id: string; name: string; codename: string }[]>("GET", "/api/startups")).find((x) => x.name === s.name);
  return found ? { ...found, created: false } : { ...(await call("POST", "/api/startups", s)), created: true };
}

const main = await startupNamed(brief);
console.log(`startup ${main.id} ${main.codename}${main.created ? "" : " (existing)"}`);

let tiers = (await call<{ research: { launched: { name: string; productId: string }[] | null } }>("GET", `/api/startups/${main.id}`)).research.launched ?? [];
if (tiers.length === 0) {
  // Without a launchPlan in the brief, Claude plans the prices from the research (run prep first).
  await call("POST", `/api/startups/${main.id}/launch/plan`, brief.launchPlan);
  tiers = await call("POST", `/api/startups/${main.id}/launch`);
}
console.log("products", tiers.map((t) => `${t.name} ${t.productId}`).join(", "));

// Fictional investors (test data). Thresholds are MRR in cents, set for the
// Seizury demo (run `npm run year-one` first: about €25k MRR). The first two are
// alerted before the demo; `npm run rehearse -- --arm-only` puts the third just
// above the current MRR, so the demo sale crosses it live.
const angels = [
  { name: "Navigli Health Angels", thesis: { sectors: ["Digital health"], countries: ["IT"], minMrr: 1_500_000 } },
  { name: "Alpine Neurotech Fund", thesis: { sectors: ["Digital health", "Medtech"], minMrr: 2_000_000, maxChurnPct: 20 } },
  { name: "Brera Seed", thesis: { sectors: ["Digital health"], minMrr: 3_000_000 } },
];
const investors = await call<{ id: string; name: string }[]>("GET", "/api/investors");
for (const a of angels) {
  const found = investors.find((i) => i.name === a.name);
  console.log("investor", found?.id ?? (await call("POST", "/api/investors", a)).id, a.name, found ? "(existing)" : "");
}

await withBrowserHint(() => buyCreditsForAll(API));

for (const s of [
  { name: "Fjord Notes", oneLiner: "AI meeting notes for small teams", sector: "Productivity", country: "NO" },
  { name: "Glacier Pay", oneLiner: "Invoicing for freelancers", sector: "Fintech", country: "SE" },
]) {
  const bg = await startupNamed(s);
  console.log("background startup", bg.codename, bg.created ? "" : "(existing)");
}

// Sales already made (CREEM-verified customers) count toward the target.
const made = (await call<{ traction: { customers: number } | null }>("GET", `/api/startups/${main.id}`)).traction?.customers ?? 0;
for (let i = made; i < SALES; i++) {
  const tier = tiers[i % tiers.length]!;
  const { checkoutUrl } = await call("POST", `/api/startups/${main.id}/checkout`, { productId: tier.productId });
  await withBrowserHint(() => testPurchase(checkoutUrl, { email: `buyer${i + 1}@example.com`, name: `Demo Buyer ${i + 1}` }));
  console.log(`sale ${i + 1}/${SALES}: ${tier.name}`);
}
if (made >= SALES) console.log(`${made} sales already made`);
console.log(`Done. The server picks up new sales within a few seconds: ${API}/api/startups/${main.id}`);

/** Test purchases drive a real browser; say how to install it instead of a stack trace. */
async function withBrowserHint<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Error && /Executable doesn't exist|playwright install/i.test(err.message)) {
      console.error("Playwright's browser is missing. Install it with:  npx playwright install chromium   then run the seed again.");
      process.exit(1);
    }
    throw err;
  }
}
