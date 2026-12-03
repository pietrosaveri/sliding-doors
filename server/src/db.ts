import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_TICKET_TTL_HOURS, HOUR_MS } from "./domain/ticket.js";

export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS startups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  one_liner TEXT NOT NULL,
  sector TEXT NOT NULL,
  country TEXT NOT NULL,
  creem_store_id TEXT NOT NULL,
  creem_api_key TEXT NOT NULL,
  webhook_id TEXT,
  webhook_secret TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS traction (
  startup_id TEXT PRIMARY KEY REFERENCES startups(id),
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS investors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  creem_store_id TEXT NOT NULL,
  thesis TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS matches (
  investor_id TEXT NOT NULL REFERENCES investors(id),
  startup_id TEXT NOT NULL REFERENCES startups(id),
  matches INTEGER NOT NULL,
  check_data TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'none',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (investor_id, startup_id)
);
CREATE TABLE IF NOT EXISTS research (
  startup_id TEXT NOT NULL REFERENCES startups(id),
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (startup_id, kind)
);
CREATE TABLE IF NOT EXISTS deals (
  id TEXT PRIMARY KEY,
  startup_id TEXT NOT NULL REFERENCES startups(id),
  terms TEXT NOT NULL,
  split_id TEXT,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  -- When the CREEM split began paying (ms); null while a milestone cheque waits for its first tranche.
  split_started_at INTEGER
);
CREATE TABLE IF NOT EXISTS deal_recipients (
  deal_id TEXT NOT NULL REFERENCES deals(id),
  store_id TEXT NOT NULL,
  investor_id TEXT,
  share_pct REAL NOT NULL,
  received INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (deal_id, store_id)
);
-- B09: investors pay their capital outside the platform; the founder confirms receipt here.
CREATE TABLE IF NOT EXISTS capital_receipts (
  deal_id TEXT NOT NULL REFERENCES deals(id),
  investor_id TEXT NOT NULL,
  confirmed_at INTEGER NOT NULL,
  PRIMARY KEY (deal_id, investor_id)
);
CREATE TABLE IF NOT EXISTS payments (
  transaction_id TEXT PRIMARY KEY,
  startup_id TEXT NOT NULL REFERENCES startups(id),
  amount_paid INTEGER NOT NULL,
  tax_amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
-- An event is marked processed only once every step it triggers has finished.
CREATE TABLE IF NOT EXISTS processed_events (
  event_id TEXT PRIMARY KEY,
  processed_at INTEGER NOT NULL
);
-- Steps already done for one transaction or event, so a redelivery resumes where it failed.
CREATE TABLE IF NOT EXISTS processing_steps (
  key TEXT NOT NULL,
  step TEXT NOT NULL,
  done_at INTEGER NOT NULL,
  PRIMARY KEY (key, step)
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_keys (
  token_hash TEXT PRIMARY KEY,
  investor_id TEXT NOT NULL REFERENCES investors(id),
  credits_account_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS earned_ticket_milestones (
  startup_id TEXT NOT NULL REFERENCES startups(id),
  milestone INTEGER NOT NULL,
  PRIMARY KEY (startup_id, milestone)
);
CREATE TABLE IF NOT EXISTS season_subscriptions (
  id TEXT PRIMARY KEY,
  side TEXT,
  owner_id TEXT,
  expires_at INTEGER,
  event_at INTEGER
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  startup_id TEXT,
  investor_id TEXT,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`;

const TICKETS_SCHEMA = `
CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  investor_id TEXT NOT NULL REFERENCES investors(id),
  startup_id TEXT NOT NULL REFERENCES startups(id),
  status TEXT NOT NULL,
  stamps TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  direction TEXT NOT NULL,
  paid_with TEXT,
  expires_at INTEGER
);
`;

export function openDb(path: string, ticketTtlHours = DEFAULT_TICKET_TTL_HOURS): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  db.exec("BEGIN IMMEDIATE");
  try {
    // Databases from before milestone cheques: every deal with a split started paying when it opened.
    if (!db.prepare("PRAGMA table_info(deals)").all().some((column) => column.name === "split_started_at")) {
      db.exec("ALTER TABLE deals ADD COLUMN split_started_at INTEGER; UPDATE deals SET split_started_at = created_at WHERE split_id IS NOT NULL;");
    }
    const columns = db.prepare("PRAGMA table_info(tickets)").all();
    const legacy = columns.length > 0 && !columns.some((column) => column.name === "direction");
    if (legacy) db.exec("ALTER TABLE tickets RENAME TO legacy_tickets");
    db.exec(TICKETS_SCHEMA);
    if (legacy) {
      db.prepare(`
        INSERT INTO tickets (id, investor_id, startup_id, status, stamps, updated_at, direction, paid_with, expires_at)
        SELECT id, investor_id, startup_id, status, stamps, updated_at, 'investor_to_startup',
          CASE WHEN (
            SELECT json_extract(value, '$.credits') FROM json_each(stamps)
            WHERE json_extract(value, '$.action') = 'intro' ORDER BY key DESC LIMIT 1
          ) > 0 THEN 'credits' END,
          CASE WHEN status = 'requested' THEN COALESCE(json_extract(stamps, '$[#-1].at'), updated_at) + ? END
        FROM legacy_tickets
      `).run(ticketTtlHours * HOUR_MS);
      db.exec("DROP TABLE legacy_tickets");
    }
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS tickets_open_pair ON tickets (investor_id, startup_id)
        WHERE status IN ('issuing', 'requested', 'boarded');
      CREATE INDEX IF NOT EXISTS tickets_pair ON tickets (investor_id, startup_id, updated_at);
      CREATE INDEX IF NOT EXISTS tickets_startup ON tickets (startup_id, updated_at);
      CREATE INDEX IF NOT EXISTS tickets_expiry ON tickets (status, expires_at);
      COMMIT;
    `);
  } catch (error) {
    db.exec("ROLLBACK");
    db.close();
    throw error;
  }
  return db;
}
