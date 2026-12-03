import * as z from "zod/v4";
import type { Creem } from "creem";
import type { ProductCurrency, ProductRequestBillingPeriod } from "creem/models/components";
import type { KeenableClient } from "../clients/keenable.js";
import type { TrustMrrProfile } from "../clients/trustmrr.js";
import { groundEvidence, type Evidence } from "../domain/evidence.js";
import type { Llm } from "./llm.js";
import type { KillerSignal } from "./monitors.js";
import { formatResults, toDocs, type Killer, type StartupBrief, type Twin, type TwinSnapshot, type WhyNowVerdict } from "./scout.js";

/**
 * Launcher: turns what the twins teach into positioning, a plan for how to sell,
 * and price tiers, then creates the tiers as real CREEM products with a checkout link.
 */
export interface Tier {
  name: string;
  /** Minor units, tax inclusive. */
  price: number;
  billing: "monthly" | "yearly" | "one_time";
  description: string;
  rationale: string;
  evidence: Evidence[];
}

/** How to sell: who buys first, where to find them, and what sank the twins. */
export interface GoToMarket {
  /** The first customer to sell to, in one sentence. */
  firstCustomer: string;
  channels: { channel: string; why: string; evidence: Evidence[] }[];
  /** What to do in the first weeks, in order. */
  firstSteps: string[];
  /** Mistakes the twins made, one per lesson. */
  avoid: { twin: string; lesson: string }[];
}

export interface LaunchPlan {
  positioning: string;
  /** Absent on plans written before the Launcher proposed how to sell, or edited by hand without it. */
  goToMarket?: GoToMarket;
  tiers: Tier[];
}

/** What the research already knows, used to choose the price and the way to sell. All optional. */
export interface LaunchContext {
  /** Twins' revenue verified by their payment provider (TrustMRR). */
  revenue?: Record<string, TrustMrrProfile | null>;
  killers?: Killer[];
  whyNow?: WhyNowVerdict[];
  /** Fresh news from the Killer Watch monitors. */
  signals?: KillerSignal[];
}

export interface LaunchedTier extends Tier {
  productId: string;
  checkoutUrl: string;
}

export class Launcher {
  constructor(
    private readonly keenable: KeenableClient,
    private readonly llm: Llm,
  ) {}

  /**
   * `history` (from Scout.twinHistory) adds what each twin actually charged over
   * time, read from its own pages; `context` adds verified revenue and prices
   * (TrustMRR), why twins died, whether those causes still hold, and fresh
   * Killer Watch news, so the price and the way to sell can cite them.
   */
  async plan(brief: StartupBrief, twins: Twin[], history: Record<string, TwinSnapshot[]> = {}, currency = "EUR", context: LaunchContext = {}): Promise<LaunchPlan> {
    const survivors = twins.filter((t) => t.status === "alive").map((t) => t.name);
    const [competitors, channels] = await Promise.all([
      this.keenable.search({ query: `${brief.sector} ${brief.oneLiner} pricing plans`, mode: "pro", maxResults: 8 }),
      this.keenable
        .search({
          query: `how ${survivors.slice(0, 3).join(", ") || brief.oneLiner.slice(0, 80)} got their first customers sales channel`,
          mode: "pro",
          maxResults: 8,
        })
        .catch(() => []),
    ]);
    const twinSummary = twins
      .map((t) => `- ${t.name} (${t.status}${t.endYear ? `, ended ${t.endYear}` : ""}): ${t.similarity}`)
      .join("\n");
    const pastPrices = twinPriceHistory(history);
    const verified = verifiedRevenueSummary(context.revenue ?? {});
    const lessons = lessonsSummary(context.killers ?? [], context.whyNow ?? []);
    const news = (context.signals ?? []).slice(0, 5).map((s) => `- ${s.result.title ?? s.result.url} (${s.result.publishedAt?.slice(0, 10) ?? "undated"}), linked to ${s.twin} · ${s.category}`).join("\n");
    const EvidenceIn = z.array(z.object({ url: z.string(), quote: z.string() }));
    const out = await this.llm.json(
      z.object({
        positioning: z.string().describe("One or two sentences: who it is for and why it wins where the twins failed"),
        goToMarket: z.object({
          firstCustomer: z.string().describe("The first customer to sell to, in one sentence"),
          channels: z
            .array(z.object({ channel: z.string(), why: z.string().describe("Why this channel, citing a twin or competitor"), evidence: EvidenceIn }))
            .min(1)
            .max(3),
          firstSteps: z.array(z.string()).min(2).max(5).describe("What to do in the first weeks, in order, one short sentence each"),
          avoid: z.array(z.object({ twin: z.string(), lesson: z.string() })).max(4).describe("Mistakes the twins made, from why they died"),
        }),
        tiers: z
          .array(
            z.object({
              name: z.string(),
              price: z.number().int().describe(`Price in minor units of ${currency}, tax inclusive`),
              billing: z.enum(["monthly", "yearly", "one_time"]),
              description: z.string(),
              rationale: z.string().describe("Why this price, citing what twins or competitors charged and how their revenue went"),
              evidence: EvidenceIn,
            }),
          )
          .min(1)
          .max(3),
      }),
      {
        system:
          "You advise a startup that has a working product but no customers yet and doesn't know how to sell it. Propose its positioning, how to sell it (the first customer, up to three channels, the first steps, and the twins' mistakes to avoid), and up to three price tiers that fit the market now. Learn from twins that lived or died, what they charged over time, how their verified revenue went, why the dead ones died and whether those causes still hold, current competitor pricing, and fresh news. Prefer a price that recurs when the twins' one-off sales faded. In each rationale and channel, name the twins or competitors you learned from. Quote prices and channels verbatim from the search results as evidence; leave evidence empty rather than invent it.",
        user: [
          `${brief.name}: ${brief.oneLiner}`,
          `Twins:\n${twinSummary}`,
          pastPrices && `What the twins charged over time (their own pages, Keenable Time Machine):\n${pastPrices}`,
          verified && `Twins' revenue verified by their payment provider (TrustMRR, USD):\n${verified}`,
          lessons && `Why twins died, and whether that still holds today:\n${lessons}`,
          news && `Fresh news from the monitors:\n${news}`,
          `Current competitor pricing results:\n${formatResults(competitors)}`,
          channels.length ? `How similar companies found customers (results):\n${formatResults(channels)}` : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    );
    const docs = toDocs([...competitors, ...channels]);
    return {
      positioning: out.positioning,
      goToMarket: { ...out.goToMarket, channels: out.goToMarket.channels.map((c) => ({ ...c, evidence: groundEvidence(c.evidence, docs) })) },
      tiers: out.tiers.map((t) => ({ ...t, evidence: groundEvidence(t.evidence, docs) })),
    };
  }

  /** Creates one CREEM product per paid tier and a checkout for each; free tiers need no product. */
  async launch(creem: Creem, plan: LaunchPlan, currency: ProductCurrency = "EUR"): Promise<LaunchedTier[]> {
    const launched: LaunchedTier[] = [];
    for (const tier of plan.tiers.filter((t) => t.price > 0)) {
      const { result: product } = await creem.products.create({
        createProductRequestEntity: {
          name: tier.name,
          description: tier.description,
          price: tier.price,
          currency,
          // One-time products must not send a billing period (CREEM rejects even "once").
          ...(tier.billing === "one_time" ? { billingType: "onetime" as const } : { billingType: "recurring" as const, billingPeriod: BILLING_PERIOD[tier.billing] }),
        },
      });
      const checkout = await creem.checkouts.create({ productId: product.id });
      launched.push({ ...tier, productId: product.id, checkoutUrl: checkout.checkoutUrl ?? "" });
    }
    return launched;
  }
}

/** One line per twin snapshot with prices, e.g. "- Pear (2021-03): Basic $9/mo; Pro $29/mo". */
export function twinPriceHistory(history: Record<string, TwinSnapshot[]>): string {
  return Object.entries(history)
    .flatMap(([twin, snapshots]) =>
      snapshots.filter((s) => s.priceTiers.length).map((s) => `- ${twin} (${s.asOf.slice(0, 7)}): ${s.priceTiers.map((t) => `${t.name} ${t.price}`).join("; ")}`),
    )
    .join("\n");
}

/** One line per twin on TrustMRR: provider, prices, totals and the monthly trend. */
export function verifiedRevenueSummary(revenue: Record<string, TrustMrrProfile | null>): string {
  const usd = (cents: number | null) => (cents === null ? "n/a" : `$${Math.round(cents / 100).toLocaleString("en-US")}`);
  return Object.entries(revenue)
    .filter((e): e is [string, TrustMrrProfile] => e[1] !== null)
    .map(([twin, p]) => {
      const months = p.months.map((m) => `${m.month} ${usd(m.revenue)}`).join(", ");
      return `- ${twin} (verified by ${p.provider ?? "its payment provider"}${p.pricing ? `; prices: ${p.pricing}` : ""}): all time ${usd(p.revenue.allTime)}, last 12 months ${usd(p.revenue.last12Months)}, last 30 days ${usd(p.revenue.last30Days)}, MRR ${usd(p.mrr)}${months ? `; by month: ${months}` : ""}`;
    })
    .join("\n");
}

/** One line per killer with its Why now verdict, e.g. "- GenPic · nobody_pays: … (today: still_alive)". */
export function lessonsSummary(killers: Killer[], whyNow: WhyNowVerdict[]): string {
  return killers
    .map((k) => {
      const v = whyNow.find((w) => w.twin === k.twin && w.category === k.category);
      return `- ${k.twin} · ${k.category}: ${k.explanation}${v ? ` (today: ${v.verdict}${v.explanation ? `; ${v.explanation.slice(0, 200)}` : ""})` : ""}`;
    })
    .join("\n");
}

const BILLING_PERIOD = {
  monthly: "every-month",
  yearly: "every-year",
} as const satisfies Record<Exclude<Tier["billing"], "one_time">, ProductRequestBillingPeriod>;
