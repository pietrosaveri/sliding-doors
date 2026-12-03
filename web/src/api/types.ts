/** Shapes mirrored from server/src (store.ts, domain/*.ts, agents/*.ts). Money is in cents. */

export interface Evidence {
  url: string;
  quote: string;
  capturedAt?: string | null;
  publishedAt?: string | null;
}

export interface RevenuePoint {
  timestamp: number;
  grossRevenue: number;
  netRevenue: number;
}

export interface Traction {
  currency: string;
  mrr: number;
  activeSubscriptions: number;
  customers: number;
  totalRevenue: number;
  growthPct: number | null;
  churnPct: number | null;
  series: RevenuePoint[];
}

export type KillerCategory =
  | "no_distribution_channel"
  | "nobody_pays"
  | "price"
  | "market_not_ready"
  | "regulation"
  | "competition"
  | "ran_out_of_money"
  | "technology"
  | "team";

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

export interface Tier {
  name: string;
  price: number;
  billing: "monthly" | "yearly" | "one_time";
  description: string;
  rationale: string;
  evidence: Evidence[];
}

export interface LaunchedTier extends Tier {
  productId: string;
  checkoutUrl: string;
}

export interface Research {
  twins: Twin[] | null;
  killers: Killer[] | null;
  whyNow: WhyNowVerdict[] | null;
  history: Record<string, TwinSnapshot[]> | null;
  launchPlan: { positioning: string; tiers: Tier[] } | null;
  launched: LaunchedTier[] | null;
}

export interface Thesis {
  sectors?: string[];
  countries?: string[];
  minMrr?: number;
  minGrowthPct?: number;
  maxChurnPct?: number;
  minActiveSubscriptions?: number;
  /** Paying customers verified by CREEM (one-time buyers count). */
  minCustomers?: number;
}

export interface ThesisCheck {
  matches: boolean;
  reasons: { rule: string; ok: boolean; detail: string }[];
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

export interface DealTerms {
  amount: number;
  sharePct: number;
  capMultiple: number;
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
  recipients: { storeId: string; investorId: string | null; sharePct: number; received: number }[];
  repayment: Repayment;
}

export interface StartupSummary {
  id: string;
  name: string;
  codename: string;
  oneLiner: string;
  sector: string;
  country: string;
  creemStoreId: string;
}

export interface StartupDetail extends StartupSummary {
  traction: Traction | null;
  research: Research;
  deals: Deal[];
  matches: Match[];
}

export interface Investor {
  id: string;
  name: string;
  creemStoreId: string;
  thesis: Thesis;
}

export interface AnonymousProfile {
  startupId: string;
  codename: string;
  sector: string;
  country: string;
  traction: Traction | null;
  verified: true;
  /** Present only once the startup and the investor have matched. */
  name?: string;
}

export interface FeedItem {
  status: MatchStatus;
  check: ThesisCheck;
  profile: AnonymousProfile;
}

export interface Offer {
  risk: "low" | "medium" | "high";
  terms: DealTerms;
  repayment: Repayment;
}

export type EventType =
  | "startup_joined"
  | "store_launched"
  | "sale"
  | "traction_updated"
  | "threshold_crossed"
  | "intro_requested"
  | "matched"
  | "intro_declined"
  | "deal_opened"
  | "split_payout"
  | "deal_repaid"
  | "split_missing"
  | "churn"
  | "twins_found"
  | "killers_found"
  | "why_now_ready"
  | "killer_signal";

export const EVENT_TYPES: EventType[] = [
  "startup_joined",
  "store_launched",
  "sale",
  "traction_updated",
  "threshold_crossed",
  "intro_requested",
  "matched",
  "intro_declined",
  "deal_opened",
  "split_payout",
  "deal_repaid",
  "split_missing",
  "churn",
  "twins_found",
  "killers_found",
  "why_now_ready",
  "killer_signal",
];

export interface AppEvent<P = unknown> {
  id: number;
  type: EventType | string;
  startupId: string | null;
  investorId: string | null;
  payload: P;
  createdAt: number;
}

export interface SalePayload {
  amount: number;
  currency: string;
  eventType: string;
}

export interface SplitPayoutPayload {
  dealId: string;
  payouts: { storeId: string; investorId: string | null; amount: number }[];
}
