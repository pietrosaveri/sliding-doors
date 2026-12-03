/**
 * Gives a startup its first year of traction (before its CREEM store existed):
 * a linear year of yearly subscriptions, no churn. Live CREEM sales are added
 * on top of it, so the numbers keep moving during the demo.
 *
 * DEMO DATA: these months are not verified by CREEM.
 *
 *   npm start                                   # in another terminal
 *   npm run year-one -- --startup Studiolo [--customers 216] [--months 12] [--yearly-price 120000] [--api http://localhost:8787]
 *   npm run year-one -- --startup Studiolo --clear   # remove it again
 */
import { openDb } from "../src/db.js";
import { linearYear } from "../src/domain/traction.js";
import { Store } from "../src/store.js";

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};
const API = option("api", "http://localhost:8787");
const name = option("startup", "Studiolo");

const store = new Store(openDb(option("db", new URL("../../.data/app.db", import.meta.url).pathname)));
const startup = store.listStartups().find((s) => s.name === name);
if (!startup) throw new Error(`No startup named ${name}`);

if (args.includes("--clear")) {
  store.deleteResearch(startup.id, "traction_baseline");
  console.log(`Removed ${name}'s first-year baseline`);
} else {
  const now = new Date();
  const baseline = linearYear({
    customers: Number(option("customers", "216")),
    months: Number(option("months", "12")),
    yearlyPrice: Number(option("yearly-price", "120000")),
    currency: "EUR",
    until: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
  });
  store.saveResearch(startup.id, "traction_baseline", baseline);
  const last = baseline.months.at(-1)!;
  console.log(`${name}: ${last.customers} customers by ${new Date(last.timestamp).toISOString().slice(0, 7)}, MRR €${(last.mrr / 100).toFixed(2)}`);
}

// Recompute traction now (live CREEM numbers + baseline), so matches and the UI update.
const res = await fetch(`${API}/api/startups/${startup.id}/refresh`, { method: "POST", headers: { "X-Actor": `founder:${startup.id}` } });
const t = (await res.json()) as { mrr?: number; customers?: number; growthPct?: number | null; error?: string };
if (!res.ok) throw new Error(`Refresh failed (${res.status}): ${t.error}. Is the server running?`);
console.log(`Traction now: MRR €${((t.mrr ?? 0) / 100).toFixed(2)}, ${t.customers} customers, growth ${t.growthPct}%`);
