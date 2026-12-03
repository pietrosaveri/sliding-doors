import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import type { KeenableClient } from "../clients/keenable.js";
import { isMarketCause, survivorsOf, type RiskAssessment } from "../domain/deal.js";
import { groundEvidence, type Evidence } from "../domain/evidence.js";
import type { StepContext } from "../jobs.js";
import type { Store } from "../store.js";
import type { Llm } from "./llm.js";
import { formatResults, hasFallen, Scout, toDocs, type Killer, type StartupBrief, type WhyNowVerdict } from "./scout.js";

/**
 * Backtest (F6): proof that the method works. Replays it on a company that
 * really existed, as of a past date, using only what the web said up to that
 * date. It predicts a risk level, then checks what actually happened to the
 * company afterwards, from sources published after that date.
 *
 * Results are cached in settings (`backtests`) and served from there.
 */
export type RiskLevel = "low" | "medium" | "high";

export interface BacktestCase extends StartupBrief {
  /** The moment to pretend it is (ISO date). */
  asOf: string;
}

export type Outcome = "dead" | "pivoted" | "acquired" | "alive" | "unknown";

export interface BacktestResult {
  id: string;
  case: BacktestCase;
  asOf: string;
  predicted: {
    risk: RiskLevel;
    twins: string[];
    killers: { twin: string; category: Killer["category"] }[];
    verdicts: { twin: string; category: string; verdict: WhyNowVerdict["verdict"] }[];
    /** Twins still operating at the date: green signals. Missing on results before the balanced score. */
    survivors?: string[];
    /** Green minus red, and what it rests on (see domain/deal.ts assessRisk). */
    score?: number;
    reasons?: string[];
  };
  actual: { outcome: Outcome; explanation: string; evidence: Evidence[] };
  /** null when the prediction (medium risk, or no sourced signal) or the outcome (unknown) can't be scored. */
  correct: boolean | null;
  limitations: string[];
  ranAt: number;
}

export const BACKTEST_STEPS = ["twins", "killers", "why_now", "outcome"] as const;
/** Each why-now check costs two model calls and two searches; a replay checks the strongest few. */
const MAX_KILLERS = 4;

const LIMITATIONS = [
  "Searches are restricted to pages published and captured before the date, but Claude's own knowledge isn't; prompts tell it to use only the results.",
  "One company per case: a single replay shows the method can work, not how often it does.",
  "Medium risk, predictions without any sourced signal, and unknown outcomes are not scored.",
  `At most ${MAX_KILLERS} market causes are checked, the most important of each twin first; a twin's own team or money problems are listed, not scored.`,
];

export class Backtester {
  private readonly scout: Scout;

  constructor(
    private readonly store: Store,
    private readonly keenable: KeenableClient,
    private readonly llm: Llm,
    /** How the live product turns why-now verdicts into a risk level (the same rule is replayed here). */
    private readonly riskOf: (verdicts: WhyNowVerdict[], survivors: number) => RiskAssessment,
  ) {
    this.scout = new Scout(keenable, llm);
  }

  list(): BacktestResult[] {
    return this.store.getSetting<BacktestResult[]>("backtests") ?? [];
  }

  async run(c: BacktestCase, ctx: StepContext): Promise<BacktestResult> {
    const asOf = { asOf: c.asOf };
    const twins = (await ctx.step("twins", () => this.scout.findTwins(c, { ...asOf, maxTwins: 5 }), (t) => `${t.length} twins`)) ?? [];
    const fallen = twins.filter(hasFallen);
    // Each twin's causes come most important first: take the top cause of every twin before any second one.
    const killers =
      (await ctx.step(
        "killers",
        async () => interleave(await Promise.all(fallen.map((t) => this.scout.findKillers(t, c, asOf).catch(() => [])))),
        (k) => `${k.length} killers`,
      )) ?? [];
    const verdicts =
      (await ctx.step(
        "why_now",
        async () =>
          Promise.all(
            killers.filter((k) => isMarketCause(k.category)).slice(0, MAX_KILLERS).map((k) => {
              const endYear = twins.find((t) => t.name === k.twin)?.endYear;
              return this.scout.whyNow(k, c, `${endYear ?? Number(c.asOf.slice(0, 4)) - 2}-06-01`, { now: c.asOf });
            }),
          ),
        (v) => `${v.length} verdicts`,
      )) ?? [];
    const actual = (await ctx.step("outcome", () => this.outcome(c), (o) => o.outcome))!;
    const survivors = twins.filter((t) => t.status === "alive").map((t) => t.name);
    const assessment = this.riskOf(verdicts, survivorsOf(twins));
    const risk = assessment.level;

    const result: BacktestResult = {
      id: `bt_${randomUUID().slice(0, 8)}`,
      case: c,
      asOf: c.asOf,
      predicted: {
        risk,
        twins: twins.map((t) => t.name),
        killers: killers.map((k) => ({ twin: k.twin, category: k.category })),
        verdicts: verdicts.map((v) => ({ twin: v.twin, category: v.category, verdict: v.verdict })),
        survivors,
        score: assessment.score,
        reasons: assessment.reasons,
      },
      actual,
      correct: assessment.signals > 0 ? score(risk, actual.outcome) : null,
      limitations: LIMITATIONS,
      ranAt: Date.now(),
    };
    // Re-running a case replaces its earlier result.
    const sameCase = (r: BacktestResult) => r.case.name === c.name && r.asOf === c.asOf;
    this.store.setSetting("backtests", [...this.list().filter((r) => !sameCase(r)), result]);
    return result;
  }

  /** What happened to the company after the date, from pages published after it. */
  private async outcome(c: BacktestCase): Promise<BacktestResult["actual"]> {
    const results = (
      await Promise.all(
        [`${c.name} shut down`, `${c.name} acquired`, `${c.name} raises funding`].map((query) =>
          this.keenable.search({ query, mode: "pro", maxResults: 5, publishedAfter: c.asOf }).catch(() => []),
        ),
      )
    ).flat();
    const judged = await this.llm.json(
      z.object({
        outcome: z.enum(["dead", "pivoted", "acquired", "alive", "unknown"]),
        explanation: z.string().describe("One plain sentence"),
        evidence: z.array(z.object({ url: z.string(), quote: z.string() })),
      }),
      {
        system: `What happened to this company after ${c.asOf}? Use only the search results; quote them verbatim. Say unknown if they don't tell. "dead" includes bankruptcy, liquidation or administration even when its assets or brand were then sold; "acquired" only when the company was bought as a going business; "pivoted" when it abandoned this product for another.`,
        user: `Company: ${c.name} (${c.oneLiner})\n\nSearch results:\n${formatResults(results)}`,
        effort: "low",
      },
    );
    const evidence = groundEvidence(judged.evidence, toDocs(results));
    // An outcome without a sourced quote isn't an outcome.
    return evidence.length ? { ...judged, evidence } : { outcome: "unknown", explanation: "No sourced evidence of what happened next.", evidence: [] };
  }
}

/** [[a1, a2], [b1]] → [a1, b1, a2] */
function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]!);
  return out;
}

/** High risk is right when the company died or pivoted; low risk when it survived or was bought. */
export function score(risk: RiskLevel, outcome: Outcome): boolean | null {
  if (risk === "medium" || outcome === "unknown") return null;
  const failed = outcome === "dead" || outcome === "pivoted";
  return risk === "high" ? failed : !failed;
}
