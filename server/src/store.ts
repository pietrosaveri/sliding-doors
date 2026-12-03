import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { SQLInputValue } from "node:sqlite";
import type { Db } from "./db.js";
import type { DealTerms } from "./domain/deal.js";
import type { Ticket, TicketStamp, TicketStatus } from "./domain/ticket.js";
import type { Thesis, ThesisCheck } from "./domain/thesis.js";
import type { Traction } from "./domain/traction.js";

export interface Startup {
  id: string;
  name: string;
  oneLiner: string;
  sector: string;
  country: string;
  creemStoreId: string;
  creemApiKey: string;
  webhookId: string | null;
  webhookSecret: string | null;
}

export interface InvestorRecord {
  id: string;
  name: string;
  creemStoreId: string;
  thesis: Thesis;
}

export type MatchStatus = "none" | "alerted" | "intro_requested" | "matched" | "declined";

export interface MatchRecord {
  investorId: string;
  startupId: string;
  matches: boolean;
  check: ThesisCheck;
  status: MatchStatus;
}

export type DealStatus = "active" | "repaid" | "split_missing";

export interface DealRecord {
  id: string;
  startupId: string;
  terms: DealTerms;
  splitId: string | null;
  status: DealStatus;
  /** `received` is computed by us from sales, not confirmed by CREEM. `capitalConfirmedAt`: when the founder confirmed this investor's money arrived (B09). */
  recipients: { storeId: string; investorId: string | null; sharePct: number; received: number; capitalConfirmedAt?: number | null }[];
  /** Unix ms. Payments recorded before this moment never went through this deal's split. */
  createdAt: number;
}

export interface AppEvent {
  id: number;
  type: string;
  startupId: string | null;
  investorId: string | null;
  payload: unknown;
  createdAt: number;
}

/** Typed access to the SQLite tables, plus a live feed of app events. */
export class Store {
  /** Emits "event" with every AppEvent as it is recorded. */
  readonly feed = new EventEmitter();
  /** Nesting depth of atomic(); events recorded inside reach the feed only after the outermost commit. */
  private depth = 0;
  private pendingFeed: AppEvent[] = [];

  constructor(private readonly db: Db) {}

  // --- startups ---

  addStartup(s: Omit<Startup, "id" | "webhookId" | "webhookSecret">): Startup {
    const startup: Startup = { ...s, id: randomUUID(), webhookId: null, webhookSecret: null };
    this.db
      .prepare(
        `INSERT INTO startups (id, name, one_liner, sector, country, creem_store_id, creem_api_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(startup.id, s.name, s.oneLiner, s.sector, s.country, s.creemStoreId, s.creemApiKey, Date.now());
    return startup;
  }

  setWebhook(startupId: string, webhookId: string, secret: string | null): void {
    this.db.prepare("UPDATE startups SET webhook_id = ?, webhook_secret = ? WHERE id = ?").run(webhookId, secret, startupId);
  }

  getStartup(id: string): Startup | null {
    const row = this.row<StartupRow>("SELECT * FROM startups WHERE id = ?", id);
    return row ? toStartup(row) : null;
  }

  listStartups(): Startup[] {
    return this.rows<StartupRow>("SELECT * FROM startups ORDER BY created_at").map(toStartup);
  }

  // --- traction ---

  saveTraction(startupId: string, traction: Traction): void {
    this.db
      .prepare("INSERT INTO traction (startup_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(startup_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at")
      .run(startupId, JSON.stringify(traction), Date.now());
  }

  getTraction(startupId: string): Traction | null {
    const row = this.row<{ data: string }>("SELECT data FROM traction WHERE startup_id = ?", startupId);
    return row ? (JSON.parse(row.data) as Traction) : null;
  }

  // --- investors ---

  addInvestor(i: Omit<InvestorRecord, "id">): InvestorRecord {
    const investor = { ...i, id: randomUUID() };
    this.db
      .prepare("INSERT INTO investors (id, name, creem_store_id, thesis, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(investor.id, i.name, i.creemStoreId, JSON.stringify(i.thesis), Date.now());
    return investor;
  }

  getInvestor(id: string): InvestorRecord | null {
    const row = this.row<InvestorRow>("SELECT * FROM investors WHERE id = ?", id);
    return row ? toInvestor(row) : null;
  }

  listInvestors(): InvestorRecord[] {
    return this.rows<InvestorRow>("SELECT * FROM investors ORDER BY created_at").map(toInvestor);
  }

  // --- matches ---

  getMatch(investorId: string, startupId: string): MatchRecord | null {
    const row = this.row<MatchRow>("SELECT * FROM matches WHERE investor_id = ? AND startup_id = ?", investorId, startupId);
    return row ? toMatch(row) : null;
  }

  saveMatch(m: MatchRecord): void {
    this.db
      .prepare(
        `INSERT INTO matches (investor_id, startup_id, matches, check_data, status, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(investor_id, startup_id) DO UPDATE SET matches = excluded.matches, check_data = excluded.check_data, status = excluded.status, updated_at = excluded.updated_at`,
      )
      .run(m.investorId, m.startupId, m.matches ? 1 : 0, JSON.stringify(m.check), m.status, Date.now());
  }

  listMatchesForInvestor(investorId: string): MatchRecord[] {
    return this.rows<MatchRow>("SELECT * FROM matches WHERE investor_id = ?", investorId).map(toMatch);
  }

  listMatchesForStartup(startupId: string): MatchRecord[] {
    return this.rows<MatchRow>("SELECT * FROM matches WHERE startup_id = ?", startupId).map(toMatch);
  }

  // --- tickets ---

  getTicket(investorId: string, startupId: string): Ticket | null {
    const row = this.row<TicketRow>("SELECT * FROM tickets WHERE investor_id = ? AND startup_id = ?", investorId, startupId);
    return row ? toTicket(row) : null;
  }

  /** Adds a stamp to the investor's ticket for this startup (issuing it on first use) and sets its status. */
  stampTicket(investorId: string, startupId: string, stamp: Omit<TicketStamp, "at">, status: TicketStatus): Ticket {
    const current = this.getTicket(investorId, startupId);
    const ticket: Ticket = {
      id: current?.id ?? randomUUID(),
      investorId,
      startupId,
      status,
      stamps: [...(current?.stamps ?? []), { ...stamp, at: Date.now() }],
    };
    this.db
      .prepare(
        `INSERT INTO tickets (id, investor_id, startup_id, status, stamps, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(investor_id, startup_id) DO UPDATE SET status = excluded.status, stamps = excluded.stamps, updated_at = excluded.updated_at`,
      )
      .run(ticket.id, investorId, startupId, status, JSON.stringify(ticket.stamps), Date.now());
    return ticket;
  }

  listTicketsForInvestor(investorId: string): Ticket[] {
    return this.rows<TicketRow>("SELECT * FROM tickets WHERE investor_id = ? ORDER BY updated_at DESC", investorId).map(toTicket);
  }

  listTicketsForStartup(startupId: string): Ticket[] {
    return this.rows<TicketRow>("SELECT * FROM tickets WHERE startup_id = ? ORDER BY updated_at DESC", startupId).map(toTicket);
  }

  // --- research (twins, killers, why-now, launch plan) ---

  saveResearch(startupId: string, kind: string, data: unknown): void {
    this.db
      .prepare("INSERT INTO research (startup_id, kind, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(startup_id, kind) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at")
      .run(startupId, kind, JSON.stringify(data), Date.now());
  }

  getResearch<T>(startupId: string, kind: string): T | null {
    const row = this.row<{ data: string }>("SELECT data FROM research WHERE startup_id = ? AND kind = ?", startupId, kind);
    return row ? (JSON.parse(row.data) as T) : null;
  }

  // --- deals ---

  addDeal(d: Omit<DealRecord, "id" | "createdAt">): DealRecord {
    const deal: DealRecord = { ...d, id: randomUUID(), createdAt: Date.now() };
    this.atomic(() => {
      this.db
        .prepare("INSERT INTO deals (id, startup_id, terms, split_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(deal.id, d.startupId, JSON.stringify(d.terms), d.splitId, d.status, deal.createdAt);
      for (const r of d.recipients) {
        this.db
          .prepare("INSERT INTO deal_recipients (deal_id, store_id, investor_id, share_pct, received) VALUES (?, ?, ?, ?, ?)")
          .run(deal.id, r.storeId, r.investorId, r.sharePct, r.received);
      }
    });
    return deal;
  }

  listDeals(startupId: string, status?: DealStatus): DealRecord[] {
    const rows = status
      ? this.rows<DealRow>("SELECT * FROM deals WHERE startup_id = ? AND status = ? ORDER BY created_at", startupId, status)
      : this.rows<DealRow>("SELECT * FROM deals WHERE startup_id = ? ORDER BY created_at", startupId);
    return rows.map((row) => this.toDeal(row));
  }

  /** Every deal (any status) in which this investor is a split recipient, newest first. */
  listDealsForInvestor(investorId: string): DealRecord[] {
    const rows = this.rows<DealRow>(
      "SELECT d.* FROM deals d WHERE EXISTS (SELECT 1 FROM deal_recipients r WHERE r.deal_id = d.id AND r.investor_id = ?) ORDER BY d.created_at DESC",
      investorId,
    );
    return rows.map((row) => this.toDeal(row));
  }

  addReceived(dealId: string, storeId: string, amount: number): void {
    this.db.prepare("UPDATE deal_recipients SET received = received + ? WHERE deal_id = ? AND store_id = ?").run(amount, dealId, storeId);
  }

  /** Records that the founder received this investor's capital (outside the platform). False if already recorded. */
  confirmCapital(dealId: string, investorId: string, at = Date.now()): boolean {
    return this.db.prepare("INSERT OR IGNORE INTO capital_receipts (deal_id, investor_id, confirmed_at) VALUES (?, ?, ?)").run(dealId, investorId, at).changes > 0;
  }

  setDealStatus(dealId: string, status: DealStatus): void {
    this.db.prepare("UPDATE deals SET status = ? WHERE id = ?").run(status, dealId);
  }

  resetDealsAndMatches(startupId: string): void {
    this.atomic(() => {
      this.db.prepare("DELETE FROM capital_receipts WHERE deal_id IN (SELECT id FROM deals WHERE startup_id = ?)").run(startupId);
      this.db.prepare("DELETE FROM deal_recipients WHERE deal_id IN (SELECT id FROM deals WHERE startup_id = ?)").run(startupId);
      this.db.prepare("DELETE FROM deals WHERE startup_id = ?").run(startupId);
      this.db.prepare("DELETE FROM tickets WHERE startup_id = ?").run(startupId);
      this.db.prepare("UPDATE matches SET status = CASE WHEN matches = 1 THEN 'alerted' ELSE 'none' END, updated_at = ? WHERE startup_id = ?").run(Date.now(), startupId);
    });
  }

  // --- payments & idempotency ---

  /** Records a payment once; returns false if this transaction was already recorded. */
  recordPayment(p: { transactionId: string; startupId: string; amountPaid: number; taxAmount: number; currency: string }): boolean {
    const result = this.db
      .prepare("INSERT OR IGNORE INTO payments (transaction_id, startup_id, amount_paid, tax_amount, currency, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(p.transactionId, p.startupId, p.amountPaid, p.taxAmount, p.currency, Date.now());
    return result.changes === 1;
  }

  /** When a payment was first recorded (Unix ms), or null if it never was. */
  paymentRecordedAt(transactionId: string): number | null {
    return this.row<{ created_at: number }>("SELECT created_at FROM payments WHERE transaction_id = ?", transactionId)?.created_at ?? null;
  }

  /** True once every step of this webhook event has finished. */
  isProcessed(eventId: string): boolean {
    return this.row("SELECT 1 FROM processed_events WHERE event_id = ?", eventId) !== undefined;
  }

  /** Marks a webhook event as fully processed; returns false if it already was. Call it after the event's last step. */
  markProcessed(eventId: string): boolean {
    return this.db.prepare("INSERT OR IGNORE INTO processed_events (event_id, processed_at) VALUES (?, ?)").run(eventId, Date.now()).changes === 1;
  }

  stepDone(key: string, step: string): boolean {
    return this.row("SELECT 1 FROM processing_steps WHERE key = ? AND step = ?", key, step) !== undefined;
  }

  markStep(key: string, step: string): void {
    this.db.prepare("INSERT OR IGNORE INTO processing_steps (key, step, done_at) VALUES (?, ?, ?)").run(key, step, Date.now());
  }

  /**
   * Runs a local step at most once: its writes and its done-marker commit together,
   * so a crash or a redelivery can neither skip it nor apply it twice.
   */
  onceAtomic(key: string, step: string, fn: () => void): boolean {
    return this.atomic(() => {
      if (this.stepDone(key, step)) return false;
      fn();
      this.markStep(key, step);
      return true;
    });
  }

  /**
   * Runs a step that calls an outside service, until it succeeds once. The step must be
   * safe to repeat (idempotent), because a crash between it and the marker repeats it.
   */
  async onceRemote(key: string, step: string, fn: () => Promise<void>): Promise<void> {
    if (this.stepDone(key, step)) return;
    await fn();
    this.markStep(key, step);
  }

  // --- settings (platform store, products) ---

  getSetting<T>(key: string): T | null {
    const row = this.row<{ value: string }>("SELECT value FROM settings WHERE key = ?", key);
    return row ? (JSON.parse(row.value) as T) : null;
  }

  setSetting(key: string, value: unknown): void {
    this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));
  }

  // --- agent API keys (stored hashed) ---

  addAgentKey(tokenHash: string, investorId: string, creditsAccountId: string): void {
    this.db.prepare("INSERT INTO agent_keys (token_hash, investor_id, credits_account_id, created_at) VALUES (?, ?, ?, ?)").run(tokenHash, investorId, creditsAccountId, Date.now());
  }

  getAgentKey(tokenHash: string): { investorId: string; creditsAccountId: string } | null {
    const row = this.row<{ investor_id: string; credits_account_id: string }>("SELECT investor_id, credits_account_id FROM agent_keys WHERE token_hash = ?", tokenHash);
    return row ? { investorId: row.investor_id, creditsAccountId: row.credits_account_id } : null;
  }

  // --- event feed ---

  emit(type: string, payload: unknown, refs: { startupId?: string; investorId?: string } = {}): AppEvent {
    const createdAt = Date.now();
    const result = this.db
      .prepare("INSERT INTO events (type, startup_id, investor_id, payload, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(type, refs.startupId ?? null, refs.investorId ?? null, JSON.stringify(payload), createdAt);
    const event: AppEvent = { id: Number(result.lastInsertRowid), type, startupId: refs.startupId ?? null, investorId: refs.investorId ?? null, payload, createdAt };
    if (this.depth > 0) this.pendingFeed.push(event);
    else this.feed.emit("event", event);
    return event;
  }

  listEvents(afterId = 0, limit = 200): AppEvent[] {
    const rows = this.rows<EventRow>("SELECT * FROM events WHERE id > ? ORDER BY id LIMIT ?", afterId, limit);
    return rows.map((r) => ({ id: r.id, type: r.type, startupId: r.startup_id, investorId: r.investor_id, payload: JSON.parse(r.payload), createdAt: r.created_at }));
  }

  private rows<T>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.db.prepare(sql).all(...params) as unknown as T[];
  }

  private row<T>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.db.prepare(sql).get(...params) as unknown as T | undefined;
  }

  /**
   * Runs fn in one SQLite transaction (nested calls join the outer one). Events
   * recorded inside reach live listeners only after the commit, and never after a rollback.
   * fn must be synchronous: node:sqlite is, and an await would let other writes in.
   */
  atomic<T>(fn: () => T): T {
    if (this.depth > 0) {
      this.depth++;
      try {
        return fn();
      } finally {
        this.depth--;
      }
    }
    this.db.exec("BEGIN");
    this.depth = 1;
    let result: T;
    try {
      result = fn();
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      this.pendingFeed = [];
      throw err;
    } finally {
      this.depth = 0;
    }
    const committed = this.pendingFeed;
    this.pendingFeed = [];
    for (const e of committed) this.feed.emit("event", e);
    return result;
  }

  private toDeal(row: DealRow): DealRecord {
    const confirmed = new Map(
      this.rows<{ investor_id: string; confirmed_at: number }>("SELECT investor_id, confirmed_at FROM capital_receipts WHERE deal_id = ?", row.id).map((c) => [c.investor_id, c.confirmed_at]),
    );
    const recipients = this.rows<RecipientRow>("SELECT * FROM deal_recipients WHERE deal_id = ?", row.id).map((r) => ({
      storeId: r.store_id,
      investorId: r.investor_id,
      sharePct: r.share_pct,
      received: r.received,
      capitalConfirmedAt: r.investor_id ? (confirmed.get(r.investor_id) ?? null) : null,
    }));
    return { id: row.id, startupId: row.startup_id, terms: JSON.parse(row.terms) as DealTerms, splitId: row.split_id, status: row.status as DealStatus, recipients, createdAt: row.created_at };
  }
}

interface StartupRow {
  id: string;
  name: string;
  one_liner: string;
  sector: string;
  country: string;
  creem_store_id: string;
  creem_api_key: string;
  webhook_id: string | null;
  webhook_secret: string | null;
}
interface InvestorRow {
  id: string;
  name: string;
  creem_store_id: string;
  thesis: string;
}
interface MatchRow {
  investor_id: string;
  startup_id: string;
  matches: number;
  check_data: string;
  status: string;
}
interface DealRow {
  id: string;
  startup_id: string;
  terms: string;
  split_id: string | null;
  status: string;
  created_at: number;
}
interface RecipientRow {
  store_id: string;
  investor_id: string | null;
  share_pct: number;
  received: number;
}
interface TicketRow {
  id: string;
  investor_id: string;
  startup_id: string;
  status: string;
  stamps: string;
}
function toTicket(r: TicketRow): Ticket {
  return { id: r.id, investorId: r.investor_id, startupId: r.startup_id, status: r.status as TicketStatus, stamps: JSON.parse(r.stamps) as TicketStamp[] };
}
interface EventRow {
  id: number;
  type: string;
  startup_id: string | null;
  investor_id: string | null;
  payload: string;
  created_at: number;
}

function toStartup(r: StartupRow): Startup {
  return {
    id: r.id,
    name: r.name,
    oneLiner: r.one_liner,
    sector: r.sector,
    country: r.country,
    creemStoreId: r.creem_store_id,
    creemApiKey: r.creem_api_key,
    webhookId: r.webhook_id,
    webhookSecret: r.webhook_secret,
  };
}
function toInvestor(r: InvestorRow): InvestorRecord {
  return { id: r.id, name: r.name, creemStoreId: r.creem_store_id, thesis: JSON.parse(r.thesis) as Thesis };
}
function toMatch(r: MatchRow): MatchRecord {
  return { investorId: r.investor_id, startupId: r.startup_id, matches: r.matches === 1, check: JSON.parse(r.check_data) as ThesisCheck, status: r.status as MatchStatus };
}
