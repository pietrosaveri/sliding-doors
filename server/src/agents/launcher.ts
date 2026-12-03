import * as z from "zod/v4";
import type { Creem } from "creem";
import type { ProductCurrency, ProductRequestBillingPeriod } from "creem/models/components";
import type { KeenableClient } from "../clients/keenable.js";
import { groundEvidence, type Evidence } from "../domain/evidence.js";
import type { Llm } from "./llm.js";
import { formatResults, toDocs, type StartupBrief, type Twin } from "./scout.js";

/**
 * Launcher: turns what the twins teach into positioning and price tiers, then
 * creates them as real CREEM products with a checkout link.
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

export interface LaunchPlan {
  positioning: string;
  tiers: Tier[];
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

  async plan(brief: StartupBrief, twins: Twin[], currency = "EUR"): Promise<LaunchPlan> {
    const competitors = await this.keenable.search({
      query: `${brief.sector} ${brief.oneLiner} pricing plans`,
      mode: "pro",
      maxResults: 8,
    });
    const twinSummary = twins
      .map((t) => `- ${t.name} (${t.status}${t.endYear ? `, ended ${t.endYear}` : ""}): ${t.similarity}`)
      .join("\n");
    const out = await this.llm.json(
      z.object({
        positioning: z.string().describe("One sentence: who it is for and why it wins where the twins failed"),
        tiers: z
          .array(
            z.object({
              name: z.string(),
              price: z.number().int().describe(`Price in minor units of ${currency}, tax inclusive`),
              billing: z.enum(["monthly", "yearly", "one_time"]),
              description: z.string(),
              rationale: z.string().describe("Why this price, citing what twins or competitors charged"),
              evidence: z.array(z.object({ url: z.string(), quote: z.string() })),
            }),
          )
          .min(1)
          .max(3),
      }),
      {
        system:
          "Propose positioning and up to three price tiers for a startup, learning from twins that lived or died and from current competitor pricing. Quote prices verbatim from the results as evidence.",
        user: `${brief.name}: ${brief.oneLiner}\n\nTwins:\n${twinSummary}\n\nCurrent competitor pricing results:\n${formatResults(competitors)}`,
      },
    );
    const docs = toDocs(competitors);
    return {
      positioning: out.positioning,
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

const BILLING_PERIOD = {
  monthly: "every-month",
  yearly: "every-year",
} as const satisfies Record<Exclude<Tier["billing"], "one_time">, ProductRequestBillingPeriod>;
