import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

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
  created_at INTEGER NOT NULL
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
CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  investor_id TEXT NOT NULL REFERENCES investors(id),
  startup_id TEXT NOT NULL REFERENCES startups(id),
  status TEXT NOT NULL,
  stamps TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (investor_id, startup_id)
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

export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  return db;
}
