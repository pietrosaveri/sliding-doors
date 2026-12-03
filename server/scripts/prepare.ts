/**
 * Prepares a startup for the demo from its brief, through the running API:
 * finds or creates the startup, runs the research pipeline (twins → killers →
 * why now → history → verified revenue → curves → twins' investors) as a background job, starts the
 * killer monitors, then has the Launcher plan how to sell and what to charge, and
 * launches those prices on CREEM.
 *
 * Safe to run again: the startup is found by name, research steps already done
 * are skipped (history resumes twin by twin), and a launched store is kept.
 *
 *   npm start                                   # in another terminal
 *   npm run prep -- --brief briefs/studiolo.json [--force] [--steps twins,killers] [--no-launch] [--no-watch] [--api http://localhost:8787]
 *
 * A brief is JSON: { name, oneLiner, sector, country, launchPlan? }. Without a
 * launchPlan, Claude proposes the go-to-market and the tiers from the research.
 */
import { readFileSync } from "node:fs";

interface Brief {
  name: string;
  oneLiner: string;
  sector: string;
  country: string;
  launchPlan?: unknown;
}

interface JobStep {
  name: string;
  status: string;
  detail: string | null;
  error: string | null;
}

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string, fallback?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};

const API = option("api", "http://localhost:8787")!;
const briefPath = option("brief");
if (!briefPath) {
  console.error("Usage: npm run prep -- --brief <file.json> [--force] [--steps a,b] [--no-launch] [--no-watch]");
  process.exit(1);
}
const brief = JSON.parse(readFileSync(briefPath, "utf8")) as Brief;
for (const field of ["name", "oneLiner", "sector", "country"] as const) {
  if (!brief[field]) throw new Error(`The brief needs "${field}"`);
}

let actor: string | null = null;

async function call<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json", ...(actor ? { "X-Actor": actor } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as T };
}

async function must<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await call<T>(method, path, body);
  if (res.status >= 400) throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(res.json)}`);
  return res.json;
}

const health = await must<{ claude: string; keenable: string }>("GET", "/api/health").catch(() => {
  throw new Error(`Can't reach the API at ${API}. Start it with: npm start`);
});
if (health.claude !== "configured") throw new Error("The server has no Claude credentials (ANTHROPIC_API_KEY)");
if (health.keenable !== "api_key") console.warn("! No Keenable key on the server: history, twins' investors and monitors will be skipped or fail");

// 1. The startup, found by name or created (with its own CREEM sandbox store).
const existing = (await must<{ id: string; name: string }[]>("GET", "/api/startups")).find((s) => s.name.toLowerCase() === brief.name.toLowerCase());
const startup = existing ?? (await must<{ id: string; name: string }>("POST", "/api/startups", { name: brief.name, oneLiner: brief.oneLiner, sector: brief.sector, country: brief.country }));
actor = `founder:${startup.id}`;
console.log(`${existing ? "Found" : "Created"} ${startup.name} (${startup.id})`);

// 2. Research, in the background; print each step as it changes.
const steps = option("steps")?.split(",");
const run = await must<{ jobId: string }>("POST", `/api/startups/${startup.id}/research/run`, { ...(steps ? { steps } : {}), force: flag("force") });
console.log(`Research job ${run.jobId}`);
const seen = new Map<string, string>();
for (;;) {
  const job = await must<{ status: string; error: string | null; steps: JobStep[] }>("GET", `/api/jobs/${run.jobId}`);
  for (const s of job.steps) {
    if (seen.get(s.name) === s.status) continue;
    seen.set(s.name, s.status);
    if (s.status !== "queued") console.log(`  ${s.name.padEnd(15)} ${s.status}${s.detail ? `: ${s.detail}` : ""}${s.error ? `: ${s.error}` : ""}`);
  }
  if (job.status === "failed") throw new Error(`Research failed: ${job.error}. Run again to resume.`);
  if (job.status === "done") break;
  await new Promise((r) => setTimeout(r, 3000));
}

const detail = await must<{ research: Record<string, any> }>("GET", `/api/startups/${startup.id}`);

// 3. Killer monitors: they only see news published after they exist, so start them early (before the launch plan).
if (flag("no-watch")) console.log("Monitors skipped (--no-watch)");
else if (!detail.research.whyNow?.length) console.log("No why-now verdicts: no monitors to start");
else {
  const watch = await call<{ monitorId: string }[] | { error: string }>("POST", `/api/startups/${startup.id}/watch`);
  if (watch.status >= 400) console.warn(`! Monitors not started: ${JSON.stringify(watch.json)}`);
  else console.log(`Watching ${(watch.json as { monitorId: string }[]).length} killers with Keenable Monitors`);
}

// 4. How to sell and what to charge (the Launcher reads the research and any monitor news), then the prices on CREEM.
if (flag("no-launch")) console.log("Launch skipped (--no-launch)");
else if (detail.research.launched?.length) console.log(`Already launched: ${detail.research.launched.map((t: { name: string }) => t.name).join(", ")}`);
else {
  if (brief.launchPlan) await must("POST", `/api/startups/${startup.id}/launch/plan`, brief.launchPlan);
  else if (!detail.research.launchPlan) {
    console.log("Planning how to sell and what to charge with Claude…");
    await must("POST", `/api/startups/${startup.id}/launch/plan`);
  }
  const gtm = (await must<{ research: Record<string, any> }>("GET", `/api/startups/${startup.id}`)).research.launchPlan?.goToMarket;
  if (gtm) {
    console.log(`  first customer: ${gtm.firstCustomer}`);
    for (const c of gtm.channels) console.log(`  channel: ${c.channel}`);
  }
  const tiers = await must<{ name: string; price: number; checkoutUrl: string }[]>("POST", `/api/startups/${startup.id}/launch`);
  for (const t of tiers) console.log(`  launched ${t.name} (${(t.price / 100).toFixed(2)}): ${t.checkoutUrl}`);
}

const final = (await must<{ research: Record<string, any> }>("GET", `/api/startups/${startup.id}`)).research;
console.log(
  `\nReady: ${final.twins?.length ?? 0} twins, ${final.killers?.length ?? 0} killers, ${final.whyNow?.length ?? 0} why-now verdicts, ` +
    `history for ${Object.keys(final.history ?? {}).length} twins, ${final.curves?.twins?.length ?? 0} curves, ${final.twinInvestors?.length ?? 0} twin-investor rows.\n` +
    `${API}/api/startups/${startup.id}`,
);
