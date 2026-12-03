/** API shapes the platform pages use (API_CONTRACT.md). */
import type { Evidence, Killer, LaunchedTier, Thesis, ThesisCheck, Tier, Traction, Twin, TwinSnapshot, WhyNowVerdict } from "../api/types";
import type { Compare, TwinCurves } from "../story/data";

export interface GoToMarket {
  firstCustomer: string;
  channels: { channel: string; why: string; evidence: Evidence[] }[];
  firstSteps: string[];
  avoid: { twin: string; lesson: string }[];
}
export interface LaunchPlan {
  positioning: string;
  goToMarket?: GoToMarket;
  tiers: Tier[];
}

/** GET /startups/:id/projection: where we could go, read against the twins' verified revenue (TrustMRR). */
export interface Projection {
  ourMonth: number | null;
  ourMrr: number;
  currency: string;
  ours: { month: number; revenue: number }[];
  atOurAge: { twin: string; status: string; month: number; revenue: number; currency: string; provider: string; source: string }[];
  following: { twin: string; ratio: number } | null;
  scenarios: { twin: string; status: string; provider: string; monthlyGrowthPct: number; basedOnMonths: number; mrrIn: { months: number; mrr: number }[]; source: string; trust: string }[];
  endings: { twin: string; status: string; endMonth: number }[];
}

export interface Milestone {
  kind: "customers" | "mrr";
  value: number;
  label: string;
}
export interface Tranche {
  milestone: Milestone;
  amount: number;
  unlockedAt: number | null;
}

export type MatchStatus = "none" | "alerted" | "intro_requested" | "matched" | "declined";
export interface Match {
  investorId: string;
  startupId: string;
  matches: boolean;
  check: ThesisCheck;
  status: MatchStatus;
  investorName?: string;
}

export interface TicketStamp {
  action: "intro" | "invite" | "accept" | "decline" | "return" | "invest";
  by: "investor" | "startup" | "platform";
  credits: number;
  amount: number;
  ref: string | null;
  at: number;
}
export interface Ticket {
  id: string;
  investorId: string;
  startupId: string;
  status: "requested" | "boarded" | "declined" | "returned";
  direction: "investor_to_startup" | "startup_to_investor";
  paidWith: "earned" | "allowance" | "credits" | null;
  expiresAt: number | null;
  stamps: TicketStamp[];
  value: { credits: number; invested: number };
  investorName?: string;
  codename?: string;
}

export interface Wallet {
  plan: "free" | "season";
  credits: number | null;
  earned: number;
  allowance: { included: number; used: number; resetsAt: number };
  fares: { intro: number; ticket: number; agentQuery: number };
  perPack: number;
  ticketTtlHours: number;
}

export interface DealTerms {
  amount: number;
  sharePct: number;
  capMultiple: number;
  /** A milestone cheque: `amount` is their sum (committed); only unlocked tranches are funded. */
  tranches?: Tranche[];
}
export interface Repayment {
  cap: number;
  repaid: number;
  remaining: number;
  progress: number;
  capReached: boolean;
}
export interface Deal {
  id: string;
  startupId: string;
  terms: DealTerms;
  splitId: string | null;
  status: "active" | "repaid" | "split_missing";
  recipients: { storeId: string; investorId: string | null; sharePct: number; received: number; cap: number | null; capital: "pledged" | "confirmed" | null; capitalConfirmedAt: number | null }[];
  repayment: Repayment;
  createdAt: number;
  /** When the CREEM split began paying; null while a milestone cheque waits for its first tranche. */
  splitStartedAt?: number | null;
  estimated: true;
}

export interface Offer {
  risk: "low" | "medium" | "high";
  assessment: { level: string; score: number; signals: unknown; reasons: string[] };
  terms: DealTerms;
  repayment: Repayment;
}

export interface TrustMrrProfile {
  source: string;
  url: string;
  provider: string;
  allTime: number;
  last30Days: number;
  mrr: number;
  syncedAt: string;
}

export interface StartupFull {
  id: string;
  name: string | null;
  codename: string;
  oneLiner: string | null;
  sector: string;
  country: string;
  creemStoreId: string | null;
  traction: Traction | null;
  risk: "low" | "medium" | "high" | null;
  research: {
    twins: Twin[] | null;
    killers: Killer[] | null;
    whyNow: WhyNowVerdict[] | null;
    history: Record<string, (TwinSnapshot & { sources?: { url: string; acquiredAt: string | null }[]; evidence?: Evidence[] })[]> | null;
    launchPlan: LaunchPlan | null;
    launched: LaunchedTier[] | null;
    twinInvestors: unknown[] | null;
    curves: TwinCurves | null;
    verifiedRevenue: Record<string, TrustMrrProfile | null> | null;
  };
  deals: Deal[];
  matches: Match[];
  tickets: Ticket[];
}

export interface Investor {
  id: string;
  name: string;
  creemStoreId: string;
  thesis: Thesis;
}

export interface FeedItem {
  status: MatchStatus;
  check: ThesisCheck;
  profile: { startupId: string; codename: string; sector: string; country: string; traction: Traction | null; verified: true; name?: string };
  ticket: Ticket | null;
}

export interface RankedInvestor {
  investor: string;
  score: number;
  survivorsBacked: number;
  twinsBacked: number;
  twins: { twin: string; twinStatus: string; rounds: string; firstSeen: string; source: string }[];
  platformInvestorId: string | null;
}

export interface Backtest {
  id: string;
  asOf: string;
  case: { name: string; oneLiner: string; sector: string; asOf: string };
  predicted: { risk: string; twins: string[]; killers: { twin: string; category: string }[]; verdicts: { twin: string; category: string; verdict: string }[]; survivors?: string[]; score?: number; reasons?: string[] };
  actual: { outcome: string; explanation: string; evidence: Evidence[] };
  correct: boolean | null;
  limitations: string[];
  ranAt: number;
}

export interface WatchState {
  monitors: { monitorId: string; twin: string; category: string; query: string; lastTriggeredAt?: number }[];
  signals: { twin: string; category: string; at: number; result: { url: string; title: string | null; summary: string | null; importance: number | null; publishedAt: string | null } | null }[];
  error: string | null;
}

export interface NewFund {
  fund: string;
  size: string | null;
  focus: string;
  url: string;
  foundAt: number;
  matchedStartupIds: string[];
  sectors: string[];
  evidence: Evidence[];
}

export interface RealDeals {
  fund: string;
  refreshedAt: number | null;
  status: "idle" | "refreshing" | "ready" | "failed";
  error: string | null;
  deals: { company: string; sector: string; round: string; announced: string; source: string }[];
  focus: { stated: string[]; actual: { sector: string; count: number }[]; lastDealAt: string | null; drift: string } | null;
}

export interface Position {
  dealId: string;
  startupId: string;
  codename: string;
  name?: string;
  sharePct: number;
  invested: number;
  capital: "pledged" | "confirmed";
  received: number;
  estimated: true;
  cap: number;
  progress: number;
  status: string;
}

export type { Compare, TwinCurves };

/** GET /startups/:id/forecast: our revenue 12 months ahead, by analogy with the twins (agents/forecast.ts). EUR cents. */
export interface RevenueForecast {
  horizonMonths: number;
  currency: "EUR";
  ourLevel: number | null;
  ourLevelBasis: string | null;
  ours: { month: string; revenue: number }[];
  bands: { monthsAhead: number; month: string; p10: number; p50: number; p90: number; mean: number }[];
  stillSelling: number | null;
  analogs: {
    twin: string;
    status: "alive" | "dead" | "acquired" | "pivoted" | "unknown";
    matchedMonth: string;
    matchedRevenue: number;
    weight: number;
    reasons: string[];
    path: number[];
    closesAfter: number | null;
  }[];
  skipped: { twin: string; reason: string }[];
  validation: { cases: number; inBand: number; coverage: number | null; medianAbsErrorPct: number | null };
  notes: string[];
}
