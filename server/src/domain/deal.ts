/**
 * Revenue-share deals repaid through a CREEM split.
 *
 * CREEM splits have no cap, so we track what each investor has received and
 * delete the split once the cap is reached. Split shares apply to the split net:
 * the payment minus tax, minus CREEM's 2% split fee. CREEM does not expose split
 * payouts through the API, so these figures are our own estimate.
 */
export const SPLIT_FEE = 0.02;
/**
 * CREEM split rules: at most 10 recipients, each share a whole percentage from 1 to
 * 100 (CREEM answers "amount must be an integer number" otherwise, checked live on
 * 3 Dec 2026), all shares summing to at most 100%.
 */
export const MAX_SPLIT_RECIPIENTS = 10;
export const MIN_RECIPIENT_PCT = 1;

/** A deal that can't be set up as agreed. The message says what to change. */
export class DealValidationError extends Error {}

export interface Investor {
  id: string;
  name: string;
  storeId: string;
}

export interface DealTerms {
  /** Amount invested in minor units (with tranches: the total committed). */
  amount: number;
  /** Share of every sale, in percent, spread across the investors. */
  sharePct: number;
  /** Repayment cap as a multiple of the amount (e.g. 1.2); with tranches, of the amount unlocked so far. */
  capMultiple: number;
  /** A milestone cheque: the money comes in tranches, each unlocked when the startup reaches its milestone. */
  tranches?: Tranche[];
}

/** A milestone the startup's verified traction can reach: paying customers, or MRR in minor units. */
export interface Milestone {
  kind: "customers" | "mrr";
  value: number;
  label: string;
}

export interface Tranche {
  milestone: Milestone;
  /** Minor units. */
  amount: number;
  /** When the milestone was reached (ms), null while locked. */
  unlockedAt: number | null;
}

/** Below this MRR (minor units) an offer is a milestone cheque, not an amount sized on revenue. */
export const EARLY_STAGE_MRR = 200_000;

/** The milestone cheque offered to an early-stage startup: amounts in EUR cents. */
export const EARLY_STAGE_TRANCHES: { milestone: Milestone; amount: number }[] = [
  { milestone: { kind: "customers", value: 3, label: "3 paying customers" }, amount: 500_000 },
  { milestone: { kind: "mrr", value: 100_000, label: "€1,000 MRR" }, amount: 1_500_000 },
  { milestone: { kind: "mrr", value: 500_000, label: "€5,000 MRR" }, amount: 3_000_000 },
];

export function milestoneReached(m: Milestone, traction: { mrr: number; customers: number }): boolean {
  return m.kind === "customers" ? traction.customers >= m.value : traction.mrr >= m.value;
}

/** Unlocks every tranche whose milestone the traction reached; returns the new terms and the tranches just unlocked. */
export function unlockTranches(terms: DealTerms, traction: { mrr: number; customers: number }, now = Date.now()): { terms: DealTerms; unlocked: Tranche[] } {
  if (!terms.tranches) return { terms, unlocked: [] };
  const unlocked: Tranche[] = [];
  const tranches = terms.tranches.map((t) => {
    if (t.unlockedAt !== null || !milestoneReached(t.milestone, traction)) return t;
    const open = { ...t, unlockedAt: now };
    unlocked.push(open);
    return open;
  });
  return { terms: { ...terms, tranches }, unlocked };
}

/** The money the repayment cap is counted on: everything for a plain deal, the unlocked tranches for a milestone cheque. */
export function fundedAmount(terms: DealTerms): number {
  return terms.tranches ? terms.tranches.filter((t) => t.unlockedAt !== null).reduce((s, t) => s + t.amount, 0) : terms.amount;
}

export interface Participation {
  investor: Investor;
  /** Fraction of the deal this investor funded (0–1). */
  weight: number;
}

export interface RecipientShare {
  storeId: string;
  /** Whole percentage share for the CREEM split recipient (1–100). */
  amount: number;
}

export type RiskLevel = "low" | "medium" | "high";

/** The parts of a Why-now verdict the risk policy reads (see agents/scout.ts WhyNowVerdict). */
export interface RiskVerdict {
  verdict: "gone" | "weaker" | "still_alive" | "unclear";
  /** True when THEN or NOW had no grounded quote. Missing on verdicts cached before B03. */
  insufficientEvidence?: boolean;
  /** The killer's category. Verdicts without one are treated as market causes. */
  category?: string;
}

/**
 * Causes that live in the market, so they can still hold, or have gone away, for
 * a new company: these are judged by Why-now and scored. The others (a twin's own
 * team, or its running out of money) say how that company died, not what this one
 * faces: they are shown as lessons and don't count toward risk.
 */
export const MARKET_CAUSES = ["no_distribution_channel", "nobody_pays", "price", "market_not_ready", "regulation", "competition", "technology"] as const;
export const isMarketCause = (category: string | undefined): boolean => category === undefined || (MARKET_CAUSES as readonly string[]).includes(category);

export interface RiskAssessment {
  level: RiskLevel;
  /** Green minus red; see assessRisk. */
  score: number;
  /** Sourced signals the score rests on (market verdicts with evidence + surviving twins). */
  signals: number;
  reasons: string[];
}

/**
 * Risk from the research, as a balance of sourced signals:
 *
 * - red: a market cause that killed a twin is **still alive** today (−1);
 * - green: a market cause is **gone** (+1) or **weaker** (+0.5), or a twin that
 *   tried the same thing is **still operating** (+1 each, at most 2);
 * - `unclear` verdicts and company causes (team, money) add nothing.
 *
 * Score ≥ 1 is `low`, ≤ −1 is `high`, in between `medium`. With no sourced
 * signal at all the risk is `high` (B04): what we can't show never counts for
 * the startup.
 */
export function assessRisk(verdicts: readonly RiskVerdict[] | null, survivors = 0): RiskAssessment {
  const supported = (verdicts ?? []).filter((v) => isMarketCause(v.category) && v.verdict !== "unclear" && v.insufficientEvidence !== true);
  const red = supported.filter((v) => v.verdict === "still_alive").length;
  const gone = supported.filter((v) => v.verdict === "gone").length;
  const weaker = supported.filter((v) => v.verdict === "weaker").length;
  const alive = Math.min(survivors, 2);
  const score = gone + weaker * 0.5 + alive - red;
  const signals = supported.length + alive;
  const reasons = [
    red && `${red} market cause${red > 1 ? "s" : ""} that killed a twin still hold${red > 1 ? "" : "s"}`,
    gone && `${gone} gone`,
    weaker && `${weaker} weaker`,
    alive && `${alive} twin${alive > 1 ? "s" : ""} still operating`,
  ].filter((r): r is string => Boolean(r));
  if (signals === 0) return { level: "high", score: 0, signals, reasons: ["No sourced signal: unknown risk is priced as high"] };
  return { level: score >= 1 ? "low" : score <= -1 ? "high" : "medium", score, signals, reasons };
}

/** The risk level only (see assessRisk). */
export function riskFromWhyNow(verdicts: readonly RiskVerdict[] | null, survivors = 0): RiskLevel {
  return assessRisk(verdicts, survivors).level;
}

/** Twins that tried the same thing and are still operating: the market can support them. */
export function survivorsOf(twins: readonly { status: string }[] | null): number {
  return (twins ?? []).filter((t) => t.status === "alive").length;
}

/**
 * Offer sized from verified revenue and the twins' risk: a multiple of annualised
 * revenue, a higher share and cap when the risk is higher. Below EARLY_STAGE_MRR
 * the revenue is too small to size on, so the offer is a milestone cheque
 * (EARLY_STAGE_TRANCHES), with the tranches already reached unlocked.
 */
export function proposeTerms(mrr: number, risk: RiskLevel, traction?: { mrr: number; customers: number }, now = Date.now()): DealTerms {
  const table: Record<RiskLevel, { arrMultiple: number; sharePct: number; capMultiple: number }> = {
    low: { arrMultiple: 0.5, sharePct: 6, capMultiple: 1.15 },
    medium: { arrMultiple: 0.35, sharePct: 8, capMultiple: 1.25 },
    high: { arrMultiple: 0.2, sharePct: 10, capMultiple: 1.4 },
  };
  const row = table[risk];
  if (mrr < EARLY_STAGE_MRR) {
    const tranches = EARLY_STAGE_TRANCHES.map((t) => ({ ...t, unlockedAt: null }));
    const terms = { amount: tranches.reduce((s, t) => s + t.amount, 0), sharePct: row.sharePct, capMultiple: row.capMultiple, tranches };
    return unlockTranches(terms, traction ?? { mrr, customers: 0 }, now).terms;
  }
  return { amount: Math.round(mrr * 12 * row.arrMultiple), sharePct: row.sharePct, capMultiple: row.capMultiple };
}

/**
 * Splits the deal's share across investors by how much each funded, plus an
 * optional platform cut on top.
 *
 * The investors' shares always add up to exactly `terms.sharePct`: never more,
 * never less. CREEM takes whole percentages only, so each investor's exact share
 * (sharePct × weight) is rounded by largest remainder: everyone gets the whole part,
 * and the points left over go to the largest fractions (the bigger stake wins a tie).
 * When that can't give every investor at least 1%, or the deal breaks another CREEM
 * rule, it throws a DealValidationError that says what to change, instead of
 * quietly altering the agreement.
 */
export function splitRecipients(terms: DealTerms, participants: Participation[], platform?: { storeId: string; sharePct: number }): RecipientShare[] {
  const fail = (message: string): never => {
    throw new DealValidationError(message);
  };
  const n = participants.length;
  if (n === 0) fail("A deal needs at least one investor");
  const total = participants.reduce((s, p) => s + p.weight, 0);
  if (Math.abs(total - 1) > 1e-6) fail(`Investor weights must add up to 1 (they add up to ${round4(total)})`);
  if (n + (platform ? 1 : 0) > MAX_SPLIT_RECIPIENTS) {
    fail(`CREEM splits take at most ${MAX_SPLIT_RECIPIENTS} recipients: this deal has ${n} investors${platform ? " plus the platform cut" : ""}`);
  }

  const stores = [...participants.map((p) => p.investor.storeId), ...(platform ? [platform.storeId] : [])];
  const repeated = stores.find((s, i) => stores.indexOf(s) !== i);
  if (repeated) fail(`CREEM store ${repeated} appears twice in the split: list each investor once, and keep the platform's store separate from the investors'`);

  const S = terms.sharePct;
  if (!Number.isInteger(S)) fail(`CREEM splits use whole percentages: make the share ${Math.floor(S) || 1}% or ${Math.ceil(S)}%, not ${S}%`);
  if (platform && !Number.isInteger(platform.sharePct)) fail(`CREEM splits use whole percentages: make the platform cut a whole number, not ${platform.sharePct}%`);
  if (S < n * MIN_RECIPIENT_PCT) {
    fail(`A ${S}% share can't be split across ${n} investors: CREEM needs at least ${MIN_RECIPIENT_PCT}% per recipient. Raise the share to at least ${n * MIN_RECIPIENT_PCT}% or invite fewer investors`);
  }

  // Largest remainder: whole parts first, then one point each to the largest fractions.
  const exact = participants.map((p, i) => ({ i, raw: S * p.weight, weight: p.weight }));
  const shares = exact.map((e) => Math.floor(e.raw + 1e-9));
  let left = S - shares.reduce((s, a) => s + a, 0);
  const byFraction = [...exact].sort((a, b) => b.raw - Math.floor(b.raw + 1e-9) - (a.raw - Math.floor(a.raw + 1e-9)) || b.weight - a.weight || a.i - b.i);
  for (const e of byFraction) {
    if (left <= 0) break;
    shares[e.i]!++;
    left--;
  }
  const short = exact.find((e) => shares[e.i]! < MIN_RECIPIENT_PCT);
  if (short) {
    const investor = participants[short.i]!.investor;
    fail(
      `${investor.name} would get ${round4(short.raw)}% of sales, which rounds to ${shares[short.i]}%: CREEM needs at least ${MIN_RECIPIENT_PCT}% per recipient. ` +
        `Give ${investor.name} a weight of at least ${round4(MIN_RECIPIENT_PCT / S)}, or raise the share`,
    );
  }

  const recipients: RecipientShare[] = participants.map((p, i) => ({ storeId: p.investor.storeId, amount: shares[i]! }));
  if (platform) recipients.push({ storeId: platform.storeId, amount: platform.sharePct });
  const sum = recipients.reduce((s, r) => s + r.amount, 0);
  if (sum > 100) fail(`Split shares add up to ${sum}%, more than the 100% CREEM allows`);
  return recipients;
}

export interface Payment {
  /** Amount paid including tax, minor units. */
  amountPaid: number;
  taxAmount: number;
}

/** What one payment sends to a recipient with the given share. */
export function payoutFor(payment: Payment, sharePct: number): number {
  const splitNet = Math.max(0, payment.amountPaid - payment.taxAmount) * (1 - SPLIT_FEE);
  return Math.round((splitNet * sharePct) / 100);
}

export interface RepaymentState {
  cap: number;
  repaid: number;
  remaining: number;
  /** 0–1 */
  progress: number;
  capReached: boolean;
}

export function repaymentState(terms: DealTerms, repaid: number): RepaymentState {
  const cap = Math.round(fundedAmount(terms) * terms.capMultiple);
  const clamped = Math.min(repaid, cap);
  // A milestone cheque with nothing unlocked yet has nothing to repay: it isn't done.
  const waiting = terms.tranches !== undefined && cap === 0;
  return {
    cap,
    repaid: clamped,
    remaining: cap - clamped,
    progress: cap === 0 ? (waiting ? 0 : 1) : clamped / cap,
    capReached: !waiting && clamped >= cap,
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
