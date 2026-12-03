import { serve } from "@hono/node-server";
import { SdkCreemGateway } from "./clients/creem-gateway.js";
import { KeenableClient } from "./clients/keenable.js";
import { ClaudeLlm } from "./agents/llm.js";
import { KillerWatch } from "./agents/monitors.js";
import { KeenableSelect } from "./clients/keenable-select.js";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { createApp } from "./http/app.js";
import { Store } from "./store.js";
import { AgentDesk } from "./agents/agent-desk.js";
import { creemClient } from "./clients/creem.js";
import { ensurePlatformStore } from "./platform.js";

const config = loadConfig();
const store = new Store(openDb(config.DATABASE_PATH, config.TICKET_TTL_HOURS));
const hasClaude = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const creem = new SdkCreemGateway(config.CREEM_MODE);
const platform = await ensurePlatformStore(store, creem, { mode: config.CREEM_MODE, publicUrl: config.PUBLIC_URL, apiKey: config.PLATFORM_CREEM_API_KEY, storeId: config.PLATFORM_CREEM_STORE_ID });
const agentDesk = new AgentDesk(store, creem, (key) => creemClient(key, config.CREEM_MODE), platform);

const killerWatch = config.KEENABLE_API_KEY ? new KillerWatch(config.KEENABLE_API_KEY, store, config.PUBLIC_URL) : null;

const { app, watcher, dealmaker, ticketDesk } = createApp({
  store,
  creem,
  keenable: new KeenableClient(config.KEENABLE_API_KEY),
  llm: hasClaude ? new ClaudeLlm(config.CLAUDE_MODEL) : null,
  creemMode: config.CREEM_MODE,
  publicUrl: config.PUBLIC_URL,
  select: config.KEENABLE_API_KEY ? new KeenableSelect(config.KEENABLE_API_KEY) : null,
  killerWatch,
  agentDesk,
  ticketTtlHours: config.TICKET_TTL_HOURS,
  autoAcceptInvites: config.AUTO_ACCEPT_INVITES,
  platformWebhookSecret: platform.webhookSecret,
});

serve({ fetch: app.fetch, port: config.PORT }, (info) => {
  console.log(`API on http://localhost:${info.port} (CREEM ${config.CREEM_MODE}, Keenable ${config.KEENABLE_API_KEY ? "key" : "keyless"}, Claude ${hasClaude ? "on" : "off"})`);
});

// With a public URL, Keenable monitor results are also pulled once a minute, as a fallback to their webhooks.
if (config.PUBLIC_URL && killerWatch) setInterval(() => void killerWatch.pollOnce().catch(() => console.error("Keenable monitor poll failed")), 60_000);
// Without a public URL, CREEM queues events for us; drain them every few seconds.
// Keenable monitors run daily at most, so their results are pulled once a minute.
if (!config.PUBLIC_URL) {
  let running = false;
  let lastMonitorPoll = 0;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await watcher.pollOnce();
      await agentDesk.pollOnce();
      if (killerWatch && Date.now() - lastMonitorPoll > 60_000) {
        lastMonitorPoll = Date.now();
        await killerWatch.pollOnce();
      }
    } catch (err) {
      console.error("Poll failed:", err instanceof Error ? err.message : err);
    } finally {
      running = false;
    }
  }, 3000);
}

// The answer guarantee and season expiry run with either webhook delivery mode.
let sweepingTickets = false;
async function sweepTickets() {
  if (sweepingTickets) return;
  sweepingTickets = true;
  try {
    agentDesk.expireSeasons();
    await ticketDesk.sweep();
  } catch (error) {
    console.error("Ticket sweep failed:", error instanceof Error ? error.message : error);
  } finally {
    sweepingTickets = false;
  }
}
setInterval(() => void sweepTickets(), 3000);
void sweepTickets();

// A startup could delete its revenue split on CREEM; check active deals' splits once a minute
// (in both delivery modes) and flag missing ones with a `split_missing` event.
let checkingSplits = false;
setInterval(async () => {
  if (checkingSplits) return;
  checkingSplits = true;
  try {
    await dealmaker.verifyAllSplits();
  } finally {
    checkingSplits = false;
  }
}, 60_000);
