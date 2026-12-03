import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Creem } from "creem";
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
    if (!this.store.getInvestor(investorId)) throw new Error("Unknown investor");
    const checkout = await this.sdk(this.platform.apiKey).checkouts.create({ productId: this.platform.creditsProductId, metadata: { investorId } });
    return checkout.checkoutUrl ?? "";
  }

  /** Drains the platform store's CREEM events and grants credits for paid packs. */
  async pollOnce(): Promise<number> {
    const events = await this.creem.pendingEvents(this.platform.apiKey, this.platform.webhookId);
    for (const e of events) {
      if (this.store.markProcessed(e.id)) await this.handle(e.body, e.id);
      await this.creem.ackEvent(this.platform.apiKey, this.platform.webhookId, e.id);
    }
    return events.length;
  }

  async handle(rawBody: string, eventId: string): Promise<void> {
    const event = parseCreemEvent(rawBody, eventId);
    if (event.eventType !== "checkout.completed") return;
    const o = event.object;
    const product = o.product as { id?: string } | string | undefined;
    const productId = typeof product === "string" ? product : product?.id;
    if (productId !== this.platform.creditsProductId) return;
    const investorId = (o.metadata as Record<string, string> | undefined)?.investorId;
    const customer = o.customer as { id?: string } | string | undefined;
    const customerId = typeof customer === "string" ? customer : customer?.id;
    if (!investorId || !customerId) return;

    const existing = this.store.getSetting<string>(`credits_account:${investorId}`);
    const credits = this.sdk(this.platform.apiKey).customerCredits;
    if (existing) {
      await credits.creditAccount({ id: existing, creditDebitRequestDto: { amount: String(CREDITS_PER_PACK), reference: eventId, idempotencyKey: eventId } });
    } else {
      const account = await credits.createAccount({ customerId, name: "Agent queries", unitLabel: "queries", initialBalance: String(CREDITS_PER_PACK) });
      this.store.setSetting(`credits_account:${investorId}`, account.id);
    }
    this.store.emit("credits_granted", { credits: CREDITS_PER_PACK }, { investorId });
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
