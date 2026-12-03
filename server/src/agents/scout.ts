import * as z from "zod/v4";
import { KeenableError, type FetchedPage, type KeenableClient, type SearchParams, type SearchResult } from "../clients/keenable.js";
import { groundEvidence, type Evidence, type RetrievedDoc } from "../domain/evidence.js";
import type { Llm } from "./llm.js";

/**
 * Scout: finds a startup's historical twins, what killed the dead ones, and
 * whether those causes still hold today ("Why now").
 *
 * Every step searches with Keenable and lets Claude reason only over what was
 * retrieved; claims without a grounded quote are dropped.
 *
 * Every search can be pinned to a past date (`asOf`), so the same method can be
 * replayed as it would have run back then (see backtest.ts).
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

/** Restricts a step to what the web said up to a date (ISO). */
export interface AsOf {
  asOf?: string;
}

const EvidenceSchema = z.object({
  url: z.string().describe("A URL copied exactly from the search results"),
  quote: z.string().describe("Words copied verbatim from that result's text, 8–200 characters"),
});

/**
 * Twins whose story can hold a cause of failure: dead, pivoted, or acquired (often a
 * distressed sale or rescue). A healthy acquisition gives no cause: the killer search
 * returns nothing when the sources don't say why a company failed or stalled.
 */
export function hasFallen(t: Pick<Twin, "status">): boolean {
  return t.status === "dead" || t.status === "pivoted" || t.status === "acquired";
}

export interface Twin {
  name: string;
  url: string | null;
  status: "alive" | "dead" | "acquired" | "pivoted" | "unknown";
  startYear: number | null;
  endYear: number | null;
  similarity: string;
  evidence: Evidence[];
  /** Values filled after the twins step from other stored research, and where from (see twin-dates.ts). */
  filledFrom?: { startYear?: string; endYear?: string; url?: string };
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
  /** `asOf` is set only when "now" is a past date (backtests). */
  now: { asOf?: string; evidence: Evidence[] };
  verdict: "gone" | "weaker" | "still_alive" | "unclear";
  explanation: string;
  /** True when THEN or NOW had no grounded quote: the verdict is then forced to "unclear". */
  insufficientEvidence: boolean;
}

/** A twin's own website at one moment, read with Keenable Time Machine. */
export interface TwinSnapshot {
  /** The twin's site (origin). */
  url: string;
  /** When Keenable captured the newest page used for this snapshot (ISO). */
  asOf: string;
  tagline: string | null;
  priceTiers: { name: string; price: string }[];
  teamSize: number | null;
  openJobs: number | null;
  /** The captured pages this snapshot was read from. */
  sources: { url: string; acquiredAt: string | null }[];
  evidence: Evidence[];
}

export interface TwinHistory {
  snapshots: TwinSnapshot[];
  /** Moments that gave no snapshot, and why (not captured, no stated facts, a failed call). */
  skipped: { asOf: string | null; reason: string }[];
}

/** Pages read per twin and moment: home, pricing, about, and where team size and hiring show (careers, jobs, team). */
export const HISTORY_PATHS = ["", "/pricing", "/about", "/careers", "/jobs", "/team"];
const HISTORY_CHARS_PER_PAGE = 8_000;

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

  async findTwins(brief: StartupBrief, opts: AsOf & { maxTwins?: number } = {}): Promise<Twin[]> {
    const plan = await this.llm.json(
      z.object({
        queries: z.array(z.string()).min(3).max(6),
        verifiedQueries: z
          .array(z.string())
          .max(2)
          .default([])
          .describe("1–2 short product-category phrases (3–6 words), e.g. 'AI headshots for teams', to find similar startups on a directory"),
      }),
      {
        system:
          "You plan web searches to find startups that tried the same idea, or the same way of making money in the same market, years before. We care most about the ones that died, pivoted or were sold cheaply, because their stories teach the most. Write short, specific queries: shutdowns, bankruptcies, 'discontinued', post-mortems, layoffs, and the well-known players of the adjacent category (for example the business model one level up). Add one query for the companies still operating successfully with the same approach." +
          asOfRule(opts.asOf),
        user: briefText(brief),
        effort: "low",
      },
    );
    // Today's runs also look on TrustMRR, where startups show revenue read from their payment provider.
    // Its pages are recent, so a replay pinned to a past date leaves it out.
    const directory: SearchParams[] = opts.asOf
      ? []
      : (plan.verifiedQueries?.length ? plan.verifiedQueries : [brief.oneLiner]).map((query) => ({ query, site: "trustmrr.com", mode: "pro" as const, maxResults: 10 }));
    const results = await this.searchAll([
      ...plan.queries.map((query) => ({ query, mode: "pro" as const, maxResults: 8, ...pastOnly(opts.asOf) })),
      ...directory,
    ]);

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
          "From the search results only, list companies that tried an idea close to the startup's (same problem, or same business model in the same market). Put companies that died, pivoted or were sold first. Then include up to three that are still operating with the same approach, when the results show them: they show what works. Results from trustmrr.com are startups whose revenue is verified by their payment provider: include up to three that sell the closest thing (status alive unless the result says otherwise; evidence from their trustmrr.com page; url is their own website when the result names it, else null). Exclude the startup itself, big incumbents, and anything not supported by the results. Every claim needs evidence copied from the results." +
          asOfRule(opts.asOf),
        user: `${briefText(brief)}\n\nSearch results:\n${formatResults(results)}`,
      },
    );

    const docs = toDocs(results);
    const grounded = extracted.twins.map((t) => ({ ...t, evidence: groundEvidence(t.evidence, docs) })).filter((t) => t.evidence.length > 0);
    // Up to three survivors keep their place: they are the green signals next to the fallen.
    // Up to three twins sourced from TrustMRR keep theirs too: their revenue is verified.
    const max = opts.maxTwins ?? 8;
    const onTrustMrr = (t: (typeof grounded)[number]) => t.evidence.some((e) => /(^|\/\/|\.)trustmrr\.com\//.test(e.url));
    const verified = opts.asOf ? [] : grounded.filter(onTrustMrr).slice(0, 3);
    const rest = grounded.filter((t) => !verified.includes(t));
    const alive = rest.filter((t) => t.status === "alive").slice(0, 3);
    return [...rest.filter((t) => t.status !== "alive").slice(0, Math.max(0, max - alive.length)), ...alive, ...verified];
  }

  async findKillers(twin: Twin, brief: StartupBrief, opts: AsOf = {}): Promise<Killer[]> {
    // Companies rarely "shut down" in those words: they go into administration, recall a product,
    // vanish from the app stores or get bought. The sector keeps short names unambiguous.
    const searched = await this.searchAll(
      [
        `${twin.name} shut down why`,
        `${twin.name} post-mortem lessons`,
        `${twin.name} ${brief.sector} bankruptcy administration liquidation recall`,
        `${twin.name} ${brief.sector} closed discontinued acquired layoffs`,
      ].map((query) => ({ query, mode: "pro" as const, maxResults: 6, ...pastOnly(opts.asOf) })),
    );
    // The sourced quotes that made it a twin often say how it ended: they count as results too.
    const known = twin.evidence
      .filter((e) => !searched.some((r) => r.url === e.url))
      .map((e) => ({ title: `${twin.name} (found while looking for twins)`, url: e.url, snippet: e.quote }));
    const results = [...searched, ...known];
    const extracted = await this.llm.json(
      z.object({
        killers: z
          .array(
            z.object({
              category: z.enum(KILLER_CATEGORIES),
              explanation: z.string().describe("One or two plain sentences"),
              diedAround: z.string().nullable().describe("ISO date (YYYY-MM-DD) of the shutdown or failure, if stated"),
              evidence: z.array(EvidenceSchema).min(1),
            }),
          )
          .max(3),
      }),
      {
        system:
          "Explain why this company failed or stalled, using only the search results. Pick at most three causes from the fixed categories, most important first. If the results don't say why, return an empty list." +
          asOfRule(opts.asOf),
        user: `Company: ${twin.name} (similar to: ${brief.oneLiner})\n\nSearch results:\n${formatResults(results)}`,
      },
    );
    const docs = toDocs(results);
    return extracted.killers
      .map((k) => ({ ...k, twin: twin.name, evidence: groundEvidence(k.evidence, docs) }))
      .filter((k) => k.evidence.length > 0);
  }

  /**
   * Compares the killer's indicator as the web stood when the twin died (THEN)
   * with the web today (NOW), or with the web at `opts.now` for a backtest.
   * Uses Keenable's point-in-time search (`query_time`).
   *
   * A verdict needs a grounded quote on both sides; otherwise it is "unclear".
   */
  async whyNow(killer: Killer, brief: StartupBrief, fallbackThen: string, opts: { now?: string } = {}): Promise<WhyNowVerdict> {
    const { indicator } = await this.llm.json(z.object({ indicator: z.string() }), {
      system:
        "Write one web search query that measures whether this cause of failure still holds in the market (e.g. reimbursement rules, pricing levels, adoption, regulation). It must make sense both in the past and today.",
      user: `Startup: ${brief.oneLiner}\nCause (${killer.category}): ${killer.explanation}`,
      effort: "low",
    });
    const then = earlier(killer.diedAround ?? fallbackThen, opts.now);
    // THEN: the web as it stood (query_time) is thin for old dates, because most old pages were
    // crawled later. Live runs also read pages published before the date: still what was said then.
    // Backtests keep only pages both published and captured before it.
    const thenSearch = (extra: Partial<SearchParams>) => this.keenable.search({ query: indicator, mode: "pro", maxResults: 6, ...extra }).catch(() => []);
    const [thenResults, nowResults] = await Promise.all([
      Promise.all([thenSearch({ queryTime: then }), opts.now ? [] : thenSearch({ publishedBefore: then })]).then(([a, b]) => [
        ...a,
        ...b.filter((r) => !a.some((x) => x.url === r.url)),
      ]),
      this.keenable.search({
        query: indicator,
        mode: "pro",
        maxResults: 6,
        ...(opts.now ? pastOnly(opts.now) : { publishedAfter: monthsAgo(18) }),
      }),
    ]);
    const nowLabel = opts.now ? `web as of ${opts.now}` : "today";
    const judged = await this.llm.json(
      z.object({
        verdict: z.enum(["gone", "weaker", "still_alive", "unclear"]),
        explanation: z.string().describe("Two plain sentences: then vs now"),
        thenEvidence: z.array(EvidenceSchema),
        nowEvidence: z.array(EvidenceSchema),
      }),
      {
        system:
          "Compare what the web said when the company died (THEN) with the later moment (NOW) about one cause of failure. Say whether the cause is gone, weaker, still alive, or unclear. Quote both sides verbatim from the results; if one side has nothing relevant, say unclear.",
        user: `Cause (${killer.category}): ${killer.explanation}\nIndicator: ${indicator}\n\nTHEN (web as of ${then}):\n${formatResults(thenResults)}\n\nNOW (${nowLabel}):\n${formatResults(nowResults)}`,
      },
    );
    const thenEvidence = groundEvidence(judged.thenEvidence, toDocs(thenResults));
    const nowEvidence = groundEvidence(judged.nowEvidence, toDocs(nowResults));
    const missing = [thenEvidence.length === 0 && "then", nowEvidence.length === 0 && "now"].filter(Boolean);
    const insufficientEvidence = missing.length > 0;
    return {
      twin: killer.twin,
      category: killer.category,
      indicator,
      then: { asOf: then, evidence: thenEvidence },
      now: { ...(opts.now ? { asOf: opts.now } : {}), evidence: nowEvidence },
      verdict: insufficientEvidence ? "unclear" : judged.verdict,
      explanation: insufficientEvidence ? `Not enough sourced evidence for ${missing.join(" and ")} to judge this cause.` : judged.explanation,
      insufficientEvidence,
    };
  }

  /**
   * The twin's own site as Keenable captured it over time (Time Machine):
   * positioning, prices and team size at up to `snapshots` moments spread over
   * its captures. Each moment reads home, pricing and about together and costs
   * one model call. Failures are recorded in `skipped`, never thrown, except
   * when Time Machine itself is unavailable (no key, no access).
   */
  async twinHistory(
    twin: Twin,
    opts: { paths?: string[]; snapshots?: number; onSnapshot?: (s: TwinSnapshot | null) => void } = {},
  ): Promise<TwinHistory> {
    const history: TwinHistory = { snapshots: [], skipped: [] };
    const origin = siteOrigin(twin.url);
    if (!origin) return { ...history, skipped: [{ asOf: null, reason: "No website" }] };
    const urls = (opts.paths ?? HISTORY_PATHS).map((p) => origin + p);

    const listed = await Promise.all(urls.map((u) => this.keenable.timeMachineVersions(u, { collapse: "month" }).catch(rethrowIfUnavailable)));
    // One moment per captured month, across all the pages.
    const captured = [...new Set(listed.flat().map((v) => v.acquired_at))].sort();
    // A dead company's domain is often taken over by someone else: captures from after
    // its end year are not its site.
    const months = twin.status === "dead" && twin.endYear ? captured.filter((at) => Number(at.slice(0, 4)) <= twin.endYear!) : captured;
    const moments = pickEvenly(dedupeByMonth(months), opts.snapshots ?? 5);
    if (moments.length === 0) {
      const reason = captured.length ? `Captured only after it closed in ${twin.endYear} (the domain no longer belongs to it)` : "Never captured by Time Machine";
      return { ...history, skipped: [{ asOf: null, reason }] };
    }

    for (const asOf of moments) {
      try {
        const pages = (await this.keenable.timeMachineFetch(urls, asOf, HISTORY_CHARS_PER_PAGE)).filter((p) => p.status === "ok" && p.content);
        const snapshot = pages.length ? await this.readSnapshot(origin, asOf, pages) : null;
        if (snapshot) history.snapshots.push(snapshot);
        else history.skipped.push({ asOf, reason: pages.length ? "No facts stated with a quote" : "No page captured" });
        opts.onSnapshot?.(snapshot);
      } catch (err) {
        rethrowIfUnavailable(err);
        history.skipped.push({ asOf, reason: err instanceof Error ? err.message : String(err) });
        opts.onSnapshot?.(null);
      }
    }
    history.snapshots = dedupeSnapshots(history.snapshots);
    return history;
  }

  /**
   * Finds a twin's own website when research didn't give one: a search result
   * counts only if its domain is the twin's name (vowel.com for "Vowel"), so
   * press and directory pages never pass for the company's site. When several
   * domains match (hasura.com and hasura.io), the one Time Machine captured over
   * the most months wins: that is where the company actually lived.
   */
  async findSite(twin: Twin): Promise<string | null> {
    const results = await this.keenable.search({ query: `${twin.name} official website`, maxResults: 10 }).catch(() => [] as SearchResult[]);
    const byHost = new Map<string, string>();
    for (const r of results.filter((r) => siteMatchesName(r.url, twin.name))) {
      const origin = siteOrigin(r.url);
      if (origin) byHost.set(new URL(origin).hostname.replace(/^www\./, ""), byHost.get(new URL(origin).hostname.replace(/^www\./, "")) ?? origin);
    }
    const origins = [...byHost.values()];
    if (origins.length <= 1) return origins[0] ?? null;
    const months = await Promise.all(origins.map((o) => this.keenable.timeMachineVersions(o, { collapse: "month" }).then((v) => v.length, () => -1)));
    // Ties keep the search order.
    return origins[months.indexOf(Math.max(...months))]!;
  }

  private async readSnapshot(origin: string, asOf: string, pages: FetchedPage[]): Promise<TwinSnapshot | null> {
    const facts = await this.llm.json(
      z.object({
        tagline: z.string().nullable().describe("The site's main positioning line, verbatim"),
        priceTiers: z.array(z.object({ name: z.string(), price: z.string().describe("Price as written, e.g. '$29/month' or 'Free'") })),
        teamSize: z.number().int().nullable().describe("Only if a page states a number of people (e.g. 'a team of 40', '120+ employees')"),
        openJobs: z.number().int().nullable().describe("Only if a careers or jobs page lists open positions: count the listed roles, or use the number it states"),
        evidence: z.array(EvidenceSchema).describe("One verbatim quote per fact above, from the page it came from"),
      }),
      {
        system:
          "Extract facts that these pages state about the company at that moment. Use null or an empty list when the pages don't say; never guess. Quote each fact verbatim with the page's URL.",
        user: pages.map((p) => `URL: ${p.url}\nCaptured: ${p.acquired_at ?? asOf}\n\n${p.content}`).join("\n\n---\n\n"),
        effort: "low",
      },
    );
    const docs: RetrievedDoc[] = pages.map((p) => ({ url: p.url, text: p.content ?? "", capturedAt: p.acquired_at ?? null, publishedAt: p.published_at ?? null }));
    const evidence = groundEvidence(facts.evidence, docs);
    const stated = facts.tagline || facts.priceTiers.length || facts.teamSize !== null || facts.openJobs !== null;
    // A snapshot whose facts have no quote on the page is dropped, like every other claim.
    if (!stated || evidence.length === 0) return null;
    const captured = pages.map((p) => p.acquired_at).filter((d): d is string => Boolean(d)).sort();
    return {
      url: origin,
      asOf: captured[captured.length - 1] ?? asOf,
      tagline: facts.tagline,
      priceTiers: facts.priceTiers,
      teamSize: facts.teamSize,
      openJobs: facts.openJobs,
      sources: pages.map((p) => ({ url: p.url, acquiredAt: p.acquired_at ?? null })),
      evidence,
    };
  }

  private async searchAll(requests: SearchParams[]): Promise<SearchResult[]> {
    const batches = await Promise.all(requests.map((r) => this.keenable.search(r).catch(() => [] as SearchResult[])));
    const seen = new Set<string>();
    return batches.flat().filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true)));
  }
}

function briefText(b: StartupBrief): string {
  return `Startup: ${b.name}\nWhat it does: ${b.oneLiner}\nSector: ${b.sector}${b.country ? `\nCountry: ${b.country}` : ""}`;
}

/** Search parameters that keep results to what existed at `asOf`. */
function pastOnly(asOf: string | undefined): Partial<SearchParams> {
  return asOf ? { queryTime: asOf, publishedBefore: asOf } : {};
}

function asOfRule(asOf: string | undefined): string {
  return asOf ? ` Pretend today is ${asOf}: use only what the results say, and nothing you know about later events.` : "";
}

function earlier(a: string, b: string | undefined): string {
  return b && b < a ? b : a;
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

function siteOrigin(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(/^https?:\/\//.test(url) ? url : `https://${url}`).origin;
  } catch {
    return null;
  }
}

/** True when the URL's domain is the company's name: "vowel.com" or "get.mem.ai" for "Mem", "clarke.ai" for "Clarke.ai", not "memrise.com". */
export function siteMatchesName(url: string, name: string): boolean {
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (key.length < 3) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  const core = host.replace(/^(www|get|app|try|go)\./, "");
  return core.split(".")[0] === key || core.replace(/[^a-z0-9]/g, "") === key;
}

/** Keeps the newest capture of each month. */
function dedupeByMonth(sortedDates: string[]): string[] {
  const byMonth = new Map<string, string>();
  for (const d of sortedDates) byMonth.set(d.slice(0, 7), d);
  return [...byMonth.values()];
}

/** Two moments can resolve to the same captures; keep one snapshot per capture date. */
function dedupeSnapshots(snapshots: TwinSnapshot[]): TwinSnapshot[] {
  const byDate = new Map(snapshots.map((s) => [s.asOf, s]));
  return [...byDate.values()].sort((a, b) => a.asOf.localeCompare(b.asOf));
}

function rethrowIfUnavailable(err: unknown): never[] {
  if (err instanceof KeenableError && err.isUnavailable) throw err;
  return [];
}
