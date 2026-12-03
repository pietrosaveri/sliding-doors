import { NotFoundError } from "../domain/errors.js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Creem } from "creem";
import { CreemError } from "creem/models/errors";
import { parseCreemEvent } from "../clients/creem.js";
import type { CreemGateway } from "../clients/creem-gateway.js";
import { checkThesis, type Thesis } from "../domain/thesis.js";
import { FARES } from "../domain/ticket.js";
import type { Store } from "../store.js";
import { codename } from "./matchmaker.js";

/**
 * Agent desk: the investor's credit wallet, made of CREEM Customer Credits
 * sold as packs on the platform's own store. Credits pay the fares on the
 * investor's tickets (see domain/ticket.ts: an intro costs FARES.intro,
 * refunded on a decline) and every query from the investor's own AI agent
 * (FARES.agentQuery).
 *
 * Flow: the investor buys a credit pack (one-time product) → CREEM's
 * checkout.completed creates a credits account for that customer → fares and
 * agent calls (with a minted API token) debit it.
 */
export const CREDITS_PER_PACK = 100;
const PACK_PRICE = 4900;
/** CREEM account names are unique per customer (case-insensitive). */
const ACCOUNT_NAME = "Agent queries";

export interface PlatformStore {
  apiKey: string;
  storeId: string;
  webhookId: string;
  webhookSecret: string | null;
  creditsProductId: string;
}

export class InsufficientCreditsError extends Error {}

export class AgentDesk {
  constructor(
    private readonly store: Store,
    private readonly creem: CreemGateway,
    private readonly sdk: (apiKey: string) => Creem,
    private readonly platform: PlatformStore,
  ) {}

  /** Creates (once) the platform's credit-pack product. */
  static async ensureProduct(sdk: Creem): Promise<string> {
    const { result } = await sdk.products.create({
      createProductRequestEntity: {
        name: `Credit pack: ${CREDITS_PER_PACK} credits`,
        description: `Board startups' trains: ${FARES.intro} credits per intro ticket (refunded if declined), ${FARES.agentQuery} per query from your deal-sourcing agent.`,
        price: PACK_PRICE,
        currency: "EUR",
        // One-time products must not send a billing period (CREEM rejects even "once").
        billingType: "onetime",
      },
    });
    return result.id;
  }

  async checkoutFor(investorId: string): Promise<string> {
    if (!this.store.getInvestor(investorId)) throw new NotFoundError("Unknown investor");
    const checkout = await this.sdk(this.platform.apiKey).checkouts.create({ productId: this.platform.creditsProductId, metadata: { investorId } });
    return checkout.checkoutUrl ?? "";
  }

  /**
   * Drains the platform store's CREEM events and grants credits for paid packs.
   * An event whose grant fails stays unacknowledged and is retried on the next poll.
   */
  async pollOnce(): Promise<number> {
    const events = await this.creem.pendingEvents(this.platform.apiKey, this.platform.webhookId);
    let handled = 0;
    for (const e of events) {
      try {
        await this.handle(e.body, e.id);
      } catch (err) {
        console.error(`Credit pack event ${e.id} will be retried: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      await this.creem.ackEvent(this.platform.apiKey, this.platform.webhookId, e.id);
      handled++;
    }
    return handled;
  }

  /**
   * Grants a paid credit pack, once, as resumable steps: find or open the investor's
   * credits account, credit it (CREEM idempotency key per checkout, so a retry never
   * pays twice), then announce it. The event is marked processed only at the end;
   * on failure it throws so the delivery is retried.
   */
  async handle(rawBody: string, eventId: string): Promise<void> {
    if (eventId && this.store.isProcessed(eventId)) return;
    const event = parseCreemEvent(rawBody, eventId);
    const pack = event.eventType === "checkout.completed" ? this.packFrom(event.object) : null;
    if (pack) {
      const key = `pack:${pack.checkoutId ?? event.id}`;
      const accountId = await this.ensureAccount(pack.investorId, pack.customerId);
      await this.store.onceRemote(key, "credit", async () => {
        try {
          await this.sdk(this.platform.apiKey).customerCredits.creditAccount({
            id: accountId,
            creditDebitRequestDto: { amount: String(CREDITS_PER_PACK), reference: event.id || key, idempotencyKey: key },
          });
        } catch (err) {
          // 409: CREEM already applied this idempotency key (a retry after a lost response).
          if (!(err instanceof CreemError && err.statusCode === 409)) throw err;
        }
      });
      this.store.onceAtomic(key, "announce", () => this.store.emit("credits_granted", { credits: CREDITS_PER_PACK }, { investorId: pack.investorId }));
    }
    if (eventId) this.store.markProcessed(eventId);
  }

  /** The credit-pack purchase in a checkout.completed payload, or null for any other sale. */
  private packFrom(o: Record<string, unknown>): { investorId: string; customerId: string; checkoutId: string | null } | null {
    const product = o.product as { id?: string } | string | undefined;
    const productId = typeof product === "string" ? product : product?.id;
    if (productId !== this.platform.creditsProductId) return null;
    const investorId = (o.metadata as Record<string, string> | undefined)?.investorId;
    const customer = o.customer as { id?: string } | string | undefined;
    const customerId = typeof customer === "string" ? customer : customer?.id;
    if (!investorId || !customerId) return null;
    return { investorId, customerId, checkoutId: typeof o.id === "string" ? o.id : null };
  }

  /**
   * The investor's credits account: the one we saved, else the one CREEM already has for
   * this customer (a previous attempt created it but failed before saving), else a new, empty one.
   */
  private async ensureAccount(investorId: string, customerId: string): Promise<string> {
    const saved = this.accountOf(investorId);
    if (saved) return saved;
    const credits = this.sdk(this.platform.apiKey).customerCredits;
    const page = await credits.listAccounts({ customerId, limit: 100 });
    const found = page.result.data.find((a) => a.name.trim().toLowerCase() === ACCOUNT_NAME.toLowerCase());
    const id = found?.id ?? (await credits.createAccount({ customerId, name: ACCOUNT_NAME, unitLabel: "queries" })).id;
    this.store.setSetting(`credits_account:${investorId}`, id);
    return id;
  }

  /** The investor's credit balance, or null before they bought a pack. */
  async credits(investorId: string): Promise<number | null> {
    const accountId = this.accountOf(investorId);
    if (!accountId) return null;
    const res = await this.sdk(this.platform.apiKey).customerCredits.getAccountBalance({ id: accountId });
    return Number(res.balance);
  }

  /** Debits a fare from the investor's wallet; returns the idempotency key (to refund it later). */
  async spend(investorId: string, credits: number, reference: string): Promise<string> {
    const accountId = this.accountOf(investorId);
    if (!accountId) throw new InsufficientCreditsError("Buy a credit pack first");
    const key = randomUUID();
    try {
      await this.sdk(this.platform.apiKey).customerCredits.debitAccount({ id: accountId, debitRequestDto: { amount: String(credits), reference, idempotencyKey: key } });
    } catch (err) {
      throw new InsufficientCreditsError(`Not enough credits (${credits} needed): ${err instanceof Error ? err.message : String(err)}`);
    }
    return key;
  }

  /** Gives a fare back; idempotent per original debit. */
  async giveBack(investorId: string, credits: number, spendKey: string, reference: string): Promise<void> {
    const accountId = this.accountOf(investorId);
    if (!accountId) return;
    await this.sdk(this.platform.apiKey).customerCredits.creditAccount({
      id: accountId,
      creditDebitRequestDto: { amount: String(credits), reference, idempotencyKey: `refund:${spendKey}` },
    });
  }

  /** Mints a new API token for the investor's agent; it is shown once and stored hashed. */
  mintToken(investorId: string): string {
    const accountId = this.accountOf(investorId);
    if (!accountId) throw new InsufficientCreditsError("Buy a credit pack first");
    const token = `ax_${randomBytes(24).toString("base64url")}`;
    this.store.addAgentKey(hashToken(token), investorId, accountId);
    return token;
  }

  async balance(token: string): Promise<number> {
    const key = this.requireKey(token);
    const res = await this.sdk(this.platform.apiKey).customerCredits.getAccountBalance({ id: key.creditsAccountId });
    return Number(res.balance);
  }

  /** One paid agent query: debits a credit, then returns verified anonymous profiles matching the thesis. */
  async findVerifiedStartups(token: string, thesis: Thesis) {
    const key = this.requireKey(token);
    const credits = this.sdk(this.platform.apiKey).customerCredits;
    const requestId = randomUUID();
    try {
      await credits.debitAccount({ id: key.creditsAccountId, debitRequestDto: { amount: String(FARES.agentQuery), reference: `query:${requestId}`, idempotencyKey: requestId } });
    } catch (err) {
      throw new InsufficientCreditsError(`No credits left: ${err instanceof Error ? err.message : String(err)}`);
    }
    const results = this.store.listStartups().flatMap((s) => {
      const traction = this.store.getTraction(s.id);
      if (!traction) return [];
      const check = checkThesis(thesis, { sector: s.sector, country: s.country, traction });
      return check.matches ? [{ codename: codename(s.id), sector: s.sector, country: s.country, verified: true as const, mrr: traction.mrr, growthPct: traction.growthPct, churnPct: traction.churnPct, activeSubscriptions: traction.activeSubscriptions }] : [];
    });
    this.store.emit("agent_query", { results: results.length, credits: FARES.agentQuery }, { investorId: key.investorId });
    return { results, creditsUsed: FARES.agentQuery };
  }

  private accountOf(investorId: string): string | null {
    return this.store.getSetting<string>(`credits_account:${investorId}`);
  }

  private requireKey(token: string) {
    const key = this.store.getAgentKey(hashToken(token));
    if (!key) throw new UnauthorizedError("Unknown API token");
    return key;
  }
}

export class UnauthorizedError extends Error {}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
