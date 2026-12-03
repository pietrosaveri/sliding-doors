import { NotFoundError } from "../domain/errors.js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Creem } from "creem";
import { CreemError, CustomerCreditsErrorResponseDto } from "creem/models/errors";
import { parseCreemEvent, type CreemEvent } from "../clients/creem.js";
import type { CreemGateway } from "../clients/creem-gateway.js";
import { checkThesis, type Thesis } from "../domain/thesis.js";
import { PLANS, type Plan, type PlanSide, type WalletOwner } from "../domain/plans.js";
import { FARES } from "../domain/ticket.js";
import type { Store } from "../store.js";
import { codename } from "./matchmaker.js";

/** Platform credit packs fund tickets and the investor agent API. */
export const CREDITS_PER_PACK = 100;
const PACK_PRICE = 4900;
const PACK_DESCRIPTION = `${FARES.ticket} credits per ticket, refunded if unanswered by its deadline. ${FARES.agentQuery} credit per deal-sourcing agent query.`;

export interface PlatformStore {
  apiKey: string;
  storeId: string;
  webhookId: string;
  webhookSecret: string | null;
  creditsProductId: string;
  seasonProductIds?: Partial<Record<PlanSide, string>>;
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
        description: PACK_DESCRIPTION,
        price: PACK_PRICE,
        currency: "EUR",
        // One-time products must not send a billing period (CREEM rejects even "once").
        billingType: "onetime",
      },
    });
    return result.id;
  }

  static async updatePackDescription(sdk: Creem, id: string): Promise<void> {
    await sdk.products.update({ id, updateProductRequestEntity: { description: PACK_DESCRIPTION } });
  }

  static async ensureSeasonProduct(sdk: Creem, side: PlanSide): Promise<string> {
    const plan = PLANS.find((row) => row.side === side && row.plan === "season")!;
    const { result } = await sdk.products.create({
      createProductRequestEntity: {
        name: `Season ticket: ${side}`,
        externalId: `sliding-doors-season-${side}`,
        description: `${plan.ticketsPerMonth} tickets per calendar month. ${plan.features.join(", ")}.`,
        price: plan.price,
        currency: "EUR",
        billingType: "recurring",
        billingPeriod: "every-month",
      },
    });
    return result.id;
  }

  async checkoutFor(id: string, side: PlanSide = "investor"): Promise<string> {
    return this.checkout({ side, id }, this.platform.creditsProductId);
  }

  hasSeasonProduct(side: PlanSide): boolean {
    return !!this.platform.seasonProductIds?.[side];
  }

  async checkoutSeason(owner: WalletOwner): Promise<string> {
    const productId = this.platform.seasonProductIds?.[owner.side];
    if (!productId) throw new Error("Season ticket product is unavailable");
    return this.checkout(owner, productId);
  }

  private async checkout(owner: WalletOwner, productId: string): Promise<string> {
    const refs = ownerRefs(owner);
    if (!this.exists(owner)) throw new NotFoundError("Unknown wallet owner");
    const checkout = await this.sdk(this.platform.apiKey).checkouts.create({ productId, metadata: refs });
    if (!checkout.checkoutUrl) throw new Error("CREEM did not return a checkout URL");
    return checkout.checkoutUrl;
  }

  private exists(owner: WalletOwner): boolean {
    return !!(owner.side === "founder" ? this.store.getStartup(owner.id) : this.store.getInvestor(owner.id));
  }

  /**
   * Drains the platform store's checkout and subscription events. A failure leaves
   * the delivery unacknowledged so the next poll can retry.
   */
  async pollOnce(): Promise<number> {
    const events = await this.creem.pendingEvents(this.platform.apiKey, this.platform.webhookId);
    let handled = 0;
    for (const e of events) {
      try {
        await this.handle(e.body, e.id);
      } catch (err) {
        console.error(`Platform CREEM event ${e.id} will be retried: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      await this.creem.ackEvent(this.platform.apiKey, this.platform.webhookId, e.id);
      handled++;
    }
    return handled;
  }

  /**
   * Applies a plan update or grants a credit pack in resumable steps. Credit
   * grants use a CREEM idempotency key per checkout. A delivery is marked processed
   * once its changes and notifications are recorded.
   */
  async handle(rawBody: string, eventId: string): Promise<void> {
    if (eventId && this.store.isProcessed(eventId)) return;
    const event = parseCreemEvent(rawBody, eventId);
    if (event.eventType === "checkout.completed" && objectId(event.object.product) === this.platform.creditsProductId) {
      await this.grantPack(event);
    } else {
      this.handleSeason(event);
    }
    if (event.id) this.store.markProcessed(event.id);
  }

  private async grantPack(event: CreemEvent): Promise<void> {
    const checkout = event.object;
    const owner = ownerFrom(checkout.metadata);
    const customerId = objectId(checkout.customer);
    const checkoutId = objectId(checkout);
    const order = checkout.order as { status?: string } | undefined;
    if (!owner || !this.exists(owner) || !customerId || (!checkoutId && !event.id) || (order && order.status !== "paid")) return;

    const key = `pack:${checkoutId ?? event.id}`;
    const accountId = await this.ensureAccount(owner, customerId);
    await this.store.onceRemote(key, "credit", () => this.creditAccount(accountId, CREDITS_PER_PACK, key, event.id || key));
    this.store.onceAtomic(key, "announce", () => this.store.emit("credits_granted", { credits: CREDITS_PER_PACK }, ownerRefs(owner)));
  }

  /** A checkout and the subscription events can arrive in either order. */
  private handleSeason(event: CreemEvent): void {
    const active = event.eventType === "subscription.active" || event.eventType === "subscription.paid";
    const ended = event.eventType === "subscription.canceled" || event.eventType === "subscription.expired";
    const checkout = event.eventType === "checkout.completed";
    if (!active && !ended && !checkout) return;

    const object = event.object;
    const id = objectId(checkout ? object.subscription : object);
    if (!id) return;
    const productId = objectId(object.product);
    const products = this.platform.seasonProductIds;
    const side = productId === products?.founder && productId ? "founder"
      : productId === products?.investor && productId ? "investor" : null;

    this.store.atomic(() => {
      const current = this.store.getSeasonSubscription(id);
      if (!side && (productId || !current)) return;
      const owner = ownerFrom(object.metadata);
      const subscription = current ?? { id, owner: null, expiresAt: null, eventAt: null };
      if (!subscription.owner && owner && owner.side === side && this.exists(owner)) subscription.owner = owner;
      if (!checkout) {
        const at = eventTime(event.createdAt) ?? Date.now();
        const periodEnd = eventTime(object.current_period_end_date);
        const newer = subscription.eventAt === null || at > subscription.eventAt || (at === subscription.eventAt && ended);
        if (newer && (ended || periodEnd !== null)) {
          subscription.eventAt = at;
          subscription.expiresAt = ended ? null : periodEnd;
        }
      }
      this.store.saveSeasonSubscription(subscription);
      if (subscription.owner) this.announcePlan(subscription.owner);
    });
  }

  expireSeasons(now = Date.now()): void {
    for (const owner of this.store.ownersWithExpiredSeasons(now)) {
      this.store.atomic(() => this.announcePlan(owner, now));
    }
  }

  private announcePlan(owner: WalletOwner, now = Date.now()): void {
    const plan: Plan = this.store.hasActiveSeason(owner, now) ? "season" : "free";
    const key = `announced_plan:${owner.side}:${owner.id}`;
    if ((this.store.getSetting<Plan>(key) ?? "free") === plan) return;
    this.store.setSetting(key, plan);
    this.store.emit("plan_changed", { plan }, ownerRefs(owner));
  }

  /** One account per wallet, even when both sides buy with the same CREEM customer. */
  private async ensureAccount(owner: WalletOwner, customerId: string): Promise<string> {
    const saved = this.accountOf(owner.id);
    if (saved) return saved;
    const credits = this.sdk(this.platform.apiKey).customerCredits;
    const name = `Tickets ${owner.side} ${owner.id}`;
    const findAccount = async () => {
      const pages = await credits.listAccounts({ customerId, limit: 100 });
      for await (const page of pages) {
        const account = page.result.data.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
        if (account) return account.id;
      }
    };
    let id = await findAccount();
    if (!id) {
      try {
        id = (await credits.createAccount({ customerId, name, unitLabel: "credits" })).id;
      } catch (error) {
        if (!(error instanceof CreemError && [409, 422].includes(error.statusCode))) throw error;
        id = await findAccount();
        if (!id) throw error;
      }
    }
    return this.store.atomic(() => {
      const existing = this.accountOf(owner.id);
      if (existing) return existing;
      this.store.setSetting(`credits_account:${owner.id}`, id);
      return id;
    });
  }

  /** Credit balance, or null before the first pack. */
  async credits(ownerId: string): Promise<number | null> {
    const accountId = this.accountOf(ownerId);
    if (!accountId) return null;
    const res = await this.sdk(this.platform.apiKey).customerCredits.getAccountBalance({ id: accountId });
    return Number(res.balance);
  }

  async spendTicket(ownerId: string, ticketId: string): Promise<void> {
    const accountId = this.accountOf(ownerId);
    if (!accountId) throw new InsufficientCreditsError("Buy a credit pack first");
    try {
      await this.sdk(this.platform.apiKey).customerCredits.debitAccount({
        id: accountId,
        debitRequestDto: { amount: String(FARES.ticket), reference: ticketId, idempotencyKey: `ticket:${ticketId}` },
      });
    } catch (error) {
      if (error instanceof CreemError) {
        const code = error instanceof CustomerCreditsErrorResponseDto ? error.error.code : null;
        if (/insufficient|not enough/i.test(`${code ?? ""} ${error.message}`)) {
          throw new InsufficientCreditsError(`Not enough credits (${FARES.ticket} needed)`);
        }
        if (error.statusCode === 409) return; // the original debit was applied
      }
      throw error;
    }
  }

  async refundTicket(ownerId: string, credits: number, ticketId: string): Promise<void> {
    const accountId = this.accountOf(ownerId);
    if (!accountId) throw new Error("Missing credits account for a paid ticket");
    await this.creditAccount(accountId, credits, ticketId, ticketId);
  }

  private async creditAccount(accountId: string, amount: number, key: string, reference: string): Promise<void> {
    try {
      await this.sdk(this.platform.apiKey).customerCredits.creditAccount({
        id: accountId,
        creditDebitRequestDto: { amount: String(amount), reference, idempotencyKey: key },
      });
    } catch (error) {
      // CREEM already applied this idempotency key before the retry.
      if (!(error instanceof CreemError && error.statusCode === 409)) throw error;
    }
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

function objectId(value: unknown): string | null {
  if (typeof value === "string") return value;
  const id = (value as { id?: unknown } | null | undefined)?.id;
  return typeof id === "string" ? id : null;
}

function ownerFrom(metadata: unknown): WalletOwner | null {
  const { startupId, investorId } = (metadata ?? {}) as { startupId?: unknown; investorId?: unknown };
  if (typeof startupId === "string" && !investorId) return { side: "founder", id: startupId };
  if (typeof investorId === "string" && !startupId) return { side: "investor", id: investorId };
  return null;
}

function ownerRefs(owner: WalletOwner) {
  return owner.side === "founder" ? { startupId: owner.id } : { investorId: owner.id };
}

function eventTime(value: unknown): number | null {
  const time = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
}

export class UnauthorizedError extends Error {}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
