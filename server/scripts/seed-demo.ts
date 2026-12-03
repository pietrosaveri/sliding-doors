/**
 * Fills a running server with a demo world on the real CREEM test API:
 * one startup with a store and products, three angels who enter at milestones
 * and two background startups, real test-card purchases (its first paying
 * companies, at the price the Launcher proposed) so the numbers are verified, and a credit
 * pack for each angel so they can pay intro fares.
 *
 * This is TEST data (no research). For the real demo startup's research, use
 * `npm run prep -- --brief <file>` (scripts/prepare.ts).
 *
 * Safe to run again: everything is found by name first, and sales already made
 * count toward --sales.
 *
 *   npm start            # in another terminal
 *   npm run seed -- [--brief briefs/studiolo.json] [--sales 3] [--api http://localhost:8787]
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
const brief = JSON.parse(readFileSync(flag("brief", new URL("../briefs/studiolo.json", import.meta.url).pathname), "utf8")) as {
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

let tiers = (await call<{ research: { launched: { name: string; productId: string; price: number; billing: string }[] | null } }>("GET", `/api/startups/${main.id}`)).research.launched ?? [];
if (tiers.length === 0) {
  // Without a launchPlan in the brief, Claude plans the prices from the research (run prep first).
  await call("POST", `/api/startups/${main.id}/launch/plan`, brief.launchPlan);
  tiers = await call("POST", `/api/startups/${main.id}/launch`);
}
console.log("products", tiers.map((t) => `${t.name} ${t.productId}`).join(", "));

// Fictional investors (test data). Studiolo is at its beginning, so they enter
// at milestones of paying companies verified by CREEM, not at an MRR: the first
// two are alerted by the seed's sales; `npm run rehearse -- --arm-only` puts the
// third one customer above today's count, so the demo sale crosses it live.
const angels = [
  { name: "Navigli Angels", thesis: { sectors: ["AI"], countries: ["IT"], minCustomers: 1 } },
  { name: "Alpine AI Fund", thesis: { sectors: ["AI", "SaaS"], minCustomers: 2, maxChurnPct: 20 } },
  { name: "Brera Seed", thesis: { sectors: ["AI"], minCustomers: 4 } },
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
  // The first companies buy the entry plan the Launcher priced, a subscription when there is one.
  const tier = entryTier(tiers);
  const { checkoutUrl } = await call("POST", `/api/startups/${main.id}/checkout`, { productId: tier.productId });
  await withBrowserHint(() => testPurchase(checkoutUrl, { email: `buyer${i + 1}@example.com`, name: `Demo Buyer ${i + 1}` }));
  console.log(`sale ${i + 1}/${SALES}: ${tier.name}`);
}
if (made >= SALES) console.log(`${made} sales already made`);
console.log(`Done. The server picks up new sales within a few seconds: ${API}/api/startups/${main.id}`);

/** The cheapest recurring tier, else the cheapest. */
function entryTier<T extends { price: number; billing?: string }>(all: T[]): T {
  const byPrice = [...all].sort((a, b) => a.price - b.price);
  return byPrice.find((t) => t.billing && t.billing !== "one_time") ?? byPrice[0]!;
}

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
