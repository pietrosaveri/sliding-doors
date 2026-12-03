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
  /** Amount invested in minor units. */
  amount: number;
  /** Share of every sale, in percent, spread across the investors. */
  sharePct: number;
  /** Repayment cap as a multiple of the amount (e.g. 1.2). */
  capMultiple: number;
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
}

/**
 * Risk from the Why-now verdicts, conservative by design: what we can't show
 * with sources counts against the startup, never for it.
 *
 * - A verdict is **supported** when it isn't `unclear` and has grounded evidence on both sides.
 * - **risky** = `still_alive`, or any unsupported verdict.
 * - `high`: no verdicts at all, no supported verdict, or at least half of them risky.
 * - `low`: every verdict is supported and `gone` (each killer verifiably went away).
 * - `medium`: everything in between (e.g. some `weaker`, or under half risky).
 */
export function riskFromWhyNow(verdicts: readonly RiskVerdict[] | null): RiskLevel {
  if (!verdicts || verdicts.length === 0) return "high";
  const supported = (v: RiskVerdict) => v.verdict !== "unclear" && v.insufficientEvidence !== true;
  if (!verdicts.some(supported)) return "high";
  const risky = verdicts.filter((v) => !supported(v) || v.verdict === "still_alive").length;
  if (risky / verdicts.length >= 0.5) return "high";
  if (verdicts.every((v) => supported(v) && v.verdict === "gone")) return "low";
  return "medium";
}

/**
 * Offer sized from verified revenue and the twins' risk: a multiple of annualised
 * revenue, a higher share and cap when the risk is higher.
 */
export function proposeTerms(mrr: number, risk: RiskLevel): DealTerms {
  const table: Record<RiskLevel, { arrMultiple: number; sharePct: number; capMultiple: number }> = {
    low: { arrMultiple: 0.5, sharePct: 6, capMultiple: 1.15 },
    medium: { arrMultiple: 0.35, sharePct: 8, capMultiple: 1.25 },
    high: { arrMultiple: 0.2, sharePct: 10, capMultiple: 1.4 },
  };
  const row = table[risk];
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
  const cap = Math.round(terms.amount * terms.capMultiple);
  const clamped = Math.min(repaid, cap);
  return {
    cap,
    repaid: clamped,
    remaining: cap - clamped,
    progress: cap === 0 ? 1 : clamped / cap,
    capReached: clamped >= cap,
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
