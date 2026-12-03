/**
 * Fills a running server with a demo world on the real CREEM test API:
 * one startup with a store and products, three angels and a few background
 * startups, plus real test-card purchases so the numbers are verified, and a
 * credit pack for each angel so they can pay intro fares.
 *
 *   npm start            # in another terminal
 *   npm run seed -- [--sales 3] [--api http://localhost:8787]
 */
import { buyCreditsForAll } from "./buy-credits.js";
import { testPurchase } from "./test-purchase.js";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};
const API = flag("api", "http://localhost:8787");
const SALES = Number(flag("sales", "3"));

async function call<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(API + path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(json)}`);
  return json as T;
}

const main = await call("POST", "/api/startups", {
  name: "Seizury Diary",
  oneLiner: "A seizure diary app for people with epilepsy and their caregivers",
  sector: "Digital health",
  country: "FI",
});
console.log("startup", main.id, main.codename);

await call("POST", `/api/startups/${main.id}/launch/plan`, {
  positioning: "The diary people with epilepsy actually keep, sold directly to patients and families.",
  tiers: [
    { name: "Diary Plus", price: 900, billing: "monthly", description: "Unlimited entries, reminders and reports for your neurologist" },
    { name: "Family", price: 1900, billing: "monthly", description: "Up to four caregivers on one diary" },
  ],
});
const tiers = await call<{ name: string; productId: string; checkoutUrl: string }[]>("POST", `/api/startups/${main.id}/launch`);
console.log("products", tiers.map((t) => `${t.name} ${t.productId}`).join(", "));

const angels = [
  { name: "Aurora Angels", thesis: { sectors: ["Digital health"], minMrr: 2000 } },
  { name: "Northern Health Fund", thesis: { sectors: ["Digital health", "Medtech"], minMrr: 1500, maxChurnPct: 20 } },
  { name: "Lapland Seed", thesis: { countries: ["FI", "SE", "NO"], minMrr: 3000 } },
];
for (const a of angels) console.log("investor", (await call("POST", "/api/investors", a)).id, a.name);

await buyCreditsForAll(API);

for (const s of [
  { name: "Fjord Notes", oneLiner: "AI meeting notes for small teams", sector: "Productivity", country: "NO" },
  { name: "Glacier Pay", oneLiner: "Invoicing for freelancers", sector: "Fintech", country: "SE" },
]) {
  console.log("background startup", (await call("POST", "/api/startups", s)).codename);
}

for (let i = 0; i < SALES; i++) {
  const tier = tiers[i % tiers.length]!;
  const { checkoutUrl } = await call("POST", `/api/startups/${main.id}/checkout`, { productId: tier.productId });
  await testPurchase(checkoutUrl, { email: `buyer${i + 1}@example.com`, name: `Demo Buyer ${i + 1}` });
  console.log(`sale ${i + 1}/${SALES}: ${tier.name}`);
}
console.log(`Done. The server picks up the sales within a few seconds: ${API}/api/startups/${main.id}`);
