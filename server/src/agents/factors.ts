import * as z from "zod/v4";
import type { KeenableClient, SearchParams, SearchResult } from "../clients/keenable.js";
import { groundEvidence, type Evidence } from "../domain/evidence.js";
import type { Llm } from "./llm.js";
import { formatResults, toDocs, type Killer, type StartupBrief, type Twin } from "./scout.js";

/**
 * The other half of the twins' stories, and what changed since.
 *
 * - **Favors**: what made a twin grow (a channel that worked, customers willing
 *   to pay, good timing…), the mirror image of killers. Every twin has some,
 *   dead ones included: they grew before they died.
 * - **Favor now**: is each favor still available today, weaker, or gone? The same
 *   then-vs-now comparison as Why now does for killers.
 * - **New factors**: what the market has today that the twins never faced, for
 *   better (new favors) or worse (new killers).
 *
 * Every claim is grounded like the rest of the research: a quote that appears on
 * a page Keenable returned, or it is dropped.
 */

export const FAVOR_CATEGORIES = [
  "distribution_channel",
  "willingness_to_pay",
  "pricing",
  "market_timing",
  "regulation",
  "weak_competition",
  "technology",
  "funding",
  "team",
] as const;
export type FavorCategory = (typeof FAVOR_CATEGORIES)[number];

/** Favors that are market conditions (and can hold today or not). `funding` and `team` were the twin's own. */
export const MARKET_FAVORS = ["distribution_channel", "willingness_to_pay", "pricing", "market_timing", "regulation", "weak_competition", "technology"] as const;
export const isMarketFavor = (category: string): boolean => (MARKET_FAVORS as readonly string[]).includes(category);

export interface Favor {
  twin: string;
  category: FavorCategory;
  explanation: string;
  /** When it helped most (ISO date), if stated: the "then" moment for Favor now. */
  helpedAround: string | null;
  evidence: Evidence[];
}

export interface FavorVerdict {
  twin: string;
  category: FavorCategory;
  indicator: string;
  then: { asOf: string; evidence: Evidence[] };
  now: { evidence: Evidence[] };
  verdict: "still_available" | "weaker" | "gone" | "unclear";
  explanation: string;
  /** True when THEN or NOW had no grounded quote: the verdict is then forced to "unclear". */
  insufficientEvidence: boolean;
}

/** A condition of today's market that none of the twins' stories mention. */
export interface NewFactor {
  kind: "killer" | "favor";
  /** A killer or favor category. */
  category: string;
  explanation: string;
  evidence: Evidence[];
}

const EvidenceSchema = z.object({
  url: z.string().describe("A URL copied exactly from the search results"),
  quote: z.string().describe("Words copied verbatim from that result's text, 8–200 characters"),
});

const KILLER_CATEGORIES_FOR_NEW = ["no_distribution_channel", "nobody_pays", "price", "market_not_ready", "regulation", "competition", "technology"] as const;

export class FactorScout {
  constructor(
    private readonly keenable: KeenableClient,
    private readonly llm: Llm,
  ) {}

  /** What made this twin grow, from the web: up to three favors, most important first. */
  async findFavors(twin: Twin, brief: StartupBrief): Promise<Favor[]> {
    const results = await this.searchAll(
      [
        `${twin.name} how they got their first customers`,
        `${twin.name} growth story revenue`,
        `${twin.name} ${brief.sector} launch went viral marketing channel`,
        `${twin.name} why it worked success`,
      ].map((query) => ({ query, mode: "pro" as const, maxResults: 6 })),
    );
    if (results.length === 0) return [];
    const out = await this.llm.json(
      z.object({
        favors: z
          .array(
            z.object({
              category: z.enum(FAVOR_CATEGORIES),
              explanation: z.string().describe("One or two plain sentences"),
              helpedAround: z.string().nullable().describe("ISO date (YYYY-MM-DD) when it helped most, if stated"),
              evidence: z.array(EvidenceSchema).min(1),
            }),
          )
          .max(3),
      }),
      {
        system:
          "Explain what helped this company grow, using only the search results: a distribution channel that worked, customers willing to pay, a pricing model that fit, good market timing, a regulatory tailwind, weak competition, an enabling technology, funding, or the team. Pick at most three from the fixed categories, most important first. If the results don't say, return an empty list.",
        user: `Company: ${twin.name} (${twin.status}; similar to: ${brief.oneLiner})\n\nSearch results:\n${formatResults(results)}`,
      },
    );
    const docs = toDocs(results);
    return out.favors
      .map((f) => ({ ...f, twin: twin.name, evidence: groundEvidence(f.evidence, docs) }))
      .filter((f) => f.evidence.length > 0);
  }

  /**
   * Is this favor still available today? One indicator search, run on the web as
   * it stood when the favor helped (THEN) and on the last 18 months (NOW).
   */
  async favorNow(favor: Favor, brief: StartupBrief, fallbackThen: string): Promise<FavorVerdict> {
    const { indicator } = await this.llm.json(z.object({ indicator: z.string() }), {
      system:
        "Write one web search query that measures whether this growth factor is still available in the market (e.g. how well a channel works, prices people pay, competition, regulation, cost of a technology). It must make sense both in the past and today.",
      user: `Startup: ${brief.oneLiner}\nGrowth factor (${favor.category}): ${favor.explanation}`,
      effort: "low",
    });
    const then = favor.helpedAround ?? fallbackThen;
    const search = (extra: Partial<SearchParams>) => this.keenable.search({ query: indicator, mode: "pro", maxResults: 6, ...extra }).catch(() => [] as SearchResult[]);
    const [asOf, before, nowResults] = await Promise.all([search({ queryTime: then }), search({ publishedBefore: then }), search({ publishedAfter: monthsAgo(18) })]);
    const thenResults = [...asOf, ...before.filter((r) => !asOf.some((x) => x.url === r.url))];
    const judged = await this.llm.json(
      z.object({
        verdict: z.enum(["still_available", "weaker", "gone", "unclear"]),
        explanation: z.string().describe("Two plain sentences: then vs now"),
        thenEvidence: z.array(EvidenceSchema),
        nowEvidence: z.array(EvidenceSchema),
      }),
      {
        system:
          "Compare what the web said when this factor helped the company grow (THEN) with today (NOW). Say whether the factor is still available, weaker, gone, or unclear. Quote both sides verbatim from the results; if one side has nothing relevant, say unclear.",
        user: `Growth factor (${favor.category}): ${favor.explanation}\nIndicator: ${indicator}\n\nTHEN (web as of ${then}):\n${formatResults(thenResults)}\n\nNOW (today):\n${formatResults(nowResults)}`,
      },
    );
    const thenEvidence = groundEvidence(judged.thenEvidence, toDocs(thenResults));
    const nowEvidence = groundEvidence(judged.nowEvidence, toDocs(nowResults));
    const missing = [thenEvidence.length === 0 && "then", nowEvidence.length === 0 && "now"].filter(Boolean);
    const insufficientEvidence = missing.length > 0;
    return {
      twin: favor.twin,
      category: favor.category,
      indicator,
      then: { asOf: then, evidence: thenEvidence },
      now: { evidence: nowEvidence },
      verdict: insufficientEvidence ? "unclear" : judged.verdict,
      explanation: insufficientEvidence ? `Not enough sourced evidence for ${missing.join(" and ")} to judge this factor.` : judged.explanation,
      insufficientEvidence,
    };
  }

  /**
   * What today's market has that the twins' stories don't mention: new killers
   * (a new competitor type, a new rule, falling prices…) and new favors (a new
   * channel, a new tailwind…). Only pages from the last 18 months count.
   */
  async newFactors(brief: StartupBrief, known: { killers: Killer[]; favors: Favor[] }): Promise<NewFactor[]> {
    const { queries } = await this.llm.json(z.object({ queries: z.array(z.string()).min(3).max(5) }), {
      system:
        "Plan web searches about what is new in this startup's market in the last year or two: new competitors or substitutes, new regulation, price changes, new technology, new sales channels, shifts in demand. Short, specific queries.",
      user: `Startup: ${brief.name}: ${brief.oneLiner}\nSector: ${brief.sector}${brief.country ? `\nCountry: ${brief.country}` : ""}`,
      effort: "low",
    });
    const results = await this.searchAll(queries.map((query) => ({ query, mode: "pro" as const, maxResults: 6, publishedAfter: monthsAgo(18) })));
    if (results.length === 0) return [];
    const knownText = [
      ...known.killers.map((k) => `- killed ${k.twin}: ${k.category}: ${k.explanation}`),
      ...known.favors.map((f) => `- helped ${f.twin}: ${f.category}: ${f.explanation}`),
    ].join("\n");
    const out = await this.llm.json(
      z.object({
        factors: z
          .array(
            z.object({
              kind: z.enum(["killer", "favor"]),
              category: z.enum([...new Set([...KILLER_CATEGORIES_FOR_NEW, ...MARKET_FAVORS])] as [string, ...string[]]),
              explanation: z.string().describe("One or two plain sentences: what is new and why it matters for this startup"),
              evidence: z.array(EvidenceSchema).min(1),
            }),
          )
          .max(6),
      }),
      {
        system:
          "From the recent search results only, list conditions of this startup's market today that are NOT already among the known factors from its twins' stories. A killer makes selling harder (use a killer category); a favor makes it easier (use a favor category). Skip anything the known factors already cover. Return an empty list when nothing is new.",
        user: `Startup: ${brief.name}: ${brief.oneLiner}\n\nKnown factors from the twins:\n${knownText || "(none)"}\n\nRecent search results:\n${formatResults(results)}`,
      },
    );
    const docs = toDocs(results);
    return out.factors.map((f) => ({ ...f, evidence: groundEvidence(f.evidence, docs) })).filter((f) => f.evidence.length > 0);
  }

  private async searchAll(requests: SearchParams[]): Promise<SearchResult[]> {
    const batches = await Promise.all(requests.map((r) => this.keenable.search(r).catch(() => [] as SearchResult[])));
    const seen = new Set<string>();
    return batches.flat().filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true)));
  }
}

function monthsAgo(n: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() - n);
  return d.toISOString().slice(0, 10);
}
