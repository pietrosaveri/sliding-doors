import * as z from "zod/v4";
import type { KeenableClient, SearchResult } from "../clients/keenable.js";
import { groundEvidence, type Evidence, type RetrievedDoc } from "../domain/evidence.js";
import type { Llm } from "./llm.js";

/**
 * Scout: finds a startup's historical twins, what killed the dead ones, and
 * whether those causes still hold today ("Why now").
 *
 * Every step searches with Keenable and lets Claude reason only over what was
 * retrieved; claims without a grounded quote are dropped.
 */
export const KILLER_CATEGORIES = [
  "no_distribution_channel",
  "nobody_pays",
  "price",
  "market_not_ready",
  "regulation",
  "competition",
  "ran_out_of_money",
  "technology",
  "team",
] as const;
export type KillerCategory = (typeof KILLER_CATEGORIES)[number];

export interface StartupBrief {
  name: string;
  oneLiner: string;
  sector: string;
  country?: string;
}

const EvidenceSchema = z.object({
  url: z.string().describe("A URL copied exactly from the search results"),
  quote: z.string().describe("Words copied verbatim from that result's text, 8–200 characters"),
});

export interface Twin {
  name: string;
  url: string | null;
  status: "alive" | "dead" | "acquired" | "pivoted" | "unknown";
  startYear: number | null;
  endYear: number | null;
  similarity: string;
  evidence: Evidence[];
}

export interface Killer {
  twin: string;
  category: KillerCategory;
  explanation: string;
  /** Roughly when the twin died (ISO date), used as the "then" moment for Why now. */
  diedAround: string | null;
  evidence: Evidence[];
}

export interface WhyNowVerdict {
  twin: string;
  category: KillerCategory;
  indicator: string;
  then: { asOf: string; evidence: Evidence[] };
  now: { evidence: Evidence[] };
  verdict: "gone" | "weaker" | "still_alive" | "unclear";
  explanation: string;
}

export interface TwinSnapshot {
  url: string;
  asOf: string;
  tagline: string | null;
  priceTiers: { name: string; price: string }[];
  teamSize: number | null;
  openJobs: number | null;
}

/** Up to n items spread across the list, always including the first and last. */
export function pickEvenly<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items;
  if (n <= 1) return items.slice(-1);
  const step = (items.length - 1) / (n - 1);
  return Array.from({ length: n }, (_, i) => items[Math.round(i * step)]!);
}

export class Scout {
  constructor(
    private readonly keenable: KeenableClient,
    private readonly llm: Llm,
  ) {}

  async findTwins(brief: StartupBrief, maxTwins = 6): Promise<Twin[]> {
    const plan = await this.llm.json(
      z.object({ queries: z.array(z.string()).min(3).max(6) }),
      {
        system:
          "You plan web searches to find startups that tried the same idea, or the same way of making money in the same market, years before. We care most about the ones that died, pivoted or were sold cheaply, because their stories teach the most. Write short, specific queries: shutdowns, bankruptcies, 'discontinued', post-mortems, layoffs, and the well-known players of the adjacent category (for example the business model one level up).",
        user: briefText(brief),
        effort: "low",
      },
    );
    const results = await this.searchAll(plan.queries.map((query) => ({ query, mode: "pro" as const, maxResults: 8 })));

    const extracted = await this.llm.json(
      z.object({
        twins: z.array(
          z.object({
            name: z.string(),
            url: z.string().nullable().describe("The company's own website if it appears in the results, else null"),
            status: z.enum(["alive", "dead", "acquired", "pivoted", "unknown"]),
            startYear: z.number().int().nullable(),
            endYear: z.number().int().nullable(),
            similarity: z.string().describe("One sentence: how it resembles the startup"),
            evidence: z.array(EvidenceSchema).min(1),
          }),
        ),
      }),
      {
        system:
          "From the search results only, list companies that tried an idea close to the startup's (same problem, or same business model in the same market). Put companies that died, pivoted or were sold first, and include at most two that are still operating. Exclude the startup itself, big incumbents, and anything not supported by the results. Every claim needs evidence copied from the results.",
        user: `${briefText(brief)}\n\nSearch results:\n${formatResults(results)}`,
      },
    );

    const docs = toDocs(results);
    return extracted.twins
      .map((t) => ({ ...t, evidence: groundEvidence(t.evidence, docs) }))
      .filter((t) => t.evidence.length > 0)
      .slice(0, maxTwins);
  }

  async findKillers(twin: Twin, brief: StartupBrief): Promise<Killer[]> {
    const results = await this.searchAll([
      { query: `${twin.name} shut down why`, mode: "pro", maxResults: 6 },
      { query: `${twin.name} post-mortem lessons`, mode: "pro", maxResults: 6 },
    ]);
    const extracted = await this.llm.json(
      z.object({
        killers: z.array(
          z.object({
            category: z.enum(KILLER_CATEGORIES),
            explanation: z.string().describe("One or two plain sentences"),
            diedAround: z.string().nullable().describe("ISO date (YYYY-MM-DD) of the shutdown or failure, if stated"),
            evidence: z.array(EvidenceSchema).min(1),
          }),
        ).max(3),
      }),
      {
        system:
          "Explain why this company failed or stalled, using only the search results. Pick at most three causes from the fixed categories, most important first. If the results don't say why, return an empty list.",
        user: `Company: ${twin.name} (similar to: ${brief.oneLiner})\n\nSearch results:\n${formatResults(results)}`,
      },
    );
    const docs = toDocs(results);
    return extracted.killers
      .map((k) => ({ ...k, twin: twin.name, evidence: groundEvidence(k.evidence, docs) }))
      .filter((k) => k.evidence.length > 0);
  }

  /**
   * Compares the killer's indicator as the web stood when the twin died with
   * the web today. Uses Keenable's point-in-time search (`query_time`), which
   * works without Time Machine access.
   */
  async whyNow(killer: Killer, brief: StartupBrief, fallbackThen: string): Promise<WhyNowVerdict> {
    const { indicator } = await this.llm.json(z.object({ indicator: z.string() }), {
      system:
        "Write one web search query that measures whether this cause of failure still holds in the market (e.g. reimbursement rules, pricing levels, adoption, regulation). It must make sense both in the past and today.",
      user: `Startup: ${brief.oneLiner}\nCause (${killer.category}): ${killer.explanation}`,
      effort: "low",
    });
    const asOf = killer.diedAround ?? fallbackThen;
    const [thenResults, nowResults] = await Promise.all([
      this.keenable.search({ query: indicator, mode: "pro", maxResults: 6, queryTime: asOf }),
      this.keenable.search({ query: indicator, mode: "pro", maxResults: 6, publishedAfter: monthsAgo(18) }),
    ]);
    const judged = await this.llm.json(
      z.object({
        verdict: z.enum(["gone", "weaker", "still_alive", "unclear"]),
        explanation: z.string().describe("Two plain sentences: then vs now"),
        thenEvidence: z.array(EvidenceSchema),
        nowEvidence: z.array(EvidenceSchema),
      }),
      {
        system:
          "Compare what the web said when the company died (THEN) with today (NOW) about one cause of failure. Say whether the cause is gone, weaker, still alive, or unclear. Quote both sides verbatim from the results.",
        user: `Cause (${killer.category}): ${killer.explanation}\nIndicator: ${indicator}\n\nTHEN (web as of ${asOf}):\n${formatResults(thenResults)}\n\nNOW:\n${formatResults(nowResults)}`,
      },
    );
    return {
      twin: killer.twin,
      category: killer.category,
      indicator,
      then: { asOf, evidence: groundEvidence(judged.thenEvidence, toDocs(thenResults)) },
      now: { evidence: groundEvidence(judged.nowEvidence, toDocs(nowResults)) },
      verdict: judged.verdict,
      explanation: judged.explanation,
    };
  }

  /**
   * The twin's own pages as Keenable captured them over time (Time Machine,
   * Early Access): positioning, prices and team size at a few moments.
   */
  async twinHistory(twin: Twin, paths: string[] = ["", "/pricing", "/about"], snapshots = 5): Promise<TwinSnapshot[]> {
    if (!twin.url) return [];
    const origin = new URL(twin.url).origin;
    const history: TwinSnapshot[] = [];
    for (const path of paths) {
      const url = origin + path;
      const versions = await this.keenable.timeMachineVersions(url, { collapse: "month" });
      for (const asOf of pickEvenly(versions.map((v) => v.acquired_at).sort(), snapshots)) {
        const [page] = await this.keenable.timeMachineFetch([url], asOf);
        if (!page?.content) continue;
        const facts = await this.llm.json(
          z.object({
            tagline: z.string().nullable(),
            priceTiers: z.array(z.object({ name: z.string(), price: z.string() })),
            teamSize: z.number().int().nullable(),
            openJobs: z.number().int().nullable(),
          }),
          {
            system: "Extract facts that are stated on this page. Use null or an empty list when the page doesn't say.",
            user: `${url} as of ${asOf}:\n\n${page.content.slice(0, 20000)}`,
            effort: "low",
          },
        );
        history.push({ url, asOf, ...facts });
      }
    }
    return history.sort((a, b) => a.asOf.localeCompare(b.asOf));
  }

  private async searchAll(requests: Parameters<KeenableClient["search"]>[0][]): Promise<SearchResult[]> {
    const batches = await Promise.all(requests.map((r) => this.keenable.search(r).catch(() => [] as SearchResult[])));
    const seen = new Set<string>();
    return batches.flat().filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true)));
  }
}

function briefText(b: StartupBrief): string {
  return `Startup: ${b.name}\nWhat it does: ${b.oneLiner}\nSector: ${b.sector}${b.country ? `\nCountry: ${b.country}` : ""}`;
}

export function formatResults(results: SearchResult[]): string {
  return results
    .map((r, i) => `[${i + 1}] ${r.title}\nURL: ${r.url}\nPublished: ${r.published_at ?? "unknown"}\n${[r.description, r.snippet].filter(Boolean).join("\n")}`)
    .join("\n\n");
}

export function toDocs(results: SearchResult[]): RetrievedDoc[] {
  return results.map((r) => ({
    url: r.url,
    text: [r.title, r.description, r.snippet].filter(Boolean).join("\n"),
    capturedAt: r.acquired_at ?? null,
    publishedAt: r.published_at ?? null,
  }));
}

function monthsAgo(n: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() - n);
  return d.toISOString().slice(0, 10);
}
