/**
 * Revenue-share deals repaid through a CREEM split.
 *
 * CREEM splits have no cap, so we track what each investor has received and
 * delete the split once the cap is reached. Split shares apply to the split net:
 * the payment minus tax, minus CREEM's 2% split fee. CREEM does not expose split
 * payouts through the API, so these figures are our own estimate.
 */
export const SPLIT_FEE = 0.02;
/** CREEM allows at most 10 recipients and shares summing to at most 100%. */
export const MAX_SPLIT_RECIPIENTS = 10;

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
  /** Percentage share for the CREEM split recipient (CREEM accepts 1–100). */
  amount: number;
}

export type RiskLevel = "low" | "medium" | "high";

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
 * optional platform cut. CREEM shares are whole-ish percentages ≥ 1, so each
 * recipient gets at least 1%.
 */
export function splitRecipients(terms: DealTerms, participants: Participation[], platform?: { storeId: string; sharePct: number }): RecipientShare[] {
  if (participants.length === 0) throw new Error("A deal needs at least one investor");
  const total = participants.reduce((s, p) => s + p.weight, 0);
  if (Math.abs(total - 1) > 1e-6) throw new Error("Investor weights must add up to 1");
  const recipients: RecipientShare[] = participants.map((p) => ({
    storeId: p.investor.storeId,
    amount: Math.max(1, round2(terms.sharePct * p.weight)),
  }));
  if (platform) recipients.push({ storeId: platform.storeId, amount: Math.max(1, platform.sharePct) });
  if (recipients.length > MAX_SPLIT_RECIPIENTS) throw new Error(`CREEM splits take at most ${MAX_SPLIT_RECIPIENTS} recipients`);
  const sum = recipients.reduce((s, r) => s + r.amount, 0);
  if (sum > 100) throw new Error("Split shares cannot exceed 100%");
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

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
