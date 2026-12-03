/**
 * Verified traction, computed only from aggregates CREEM returns
 * (stats summary + subscription statuses). Never customer names or emails.
 * All money is in minor units (cents) of one currency.
 */
export interface RevenuePoint {
  /** Start of the period, Unix ms. */
  timestamp: number;
  grossRevenue: number;
  netRevenue: number;
}

export interface StatsSnapshot {
  currency: string;
  monthlyRecurringRevenue: number;
  netMonthlyRecurringRevenue: number;
  activeSubscriptions: number;
  totalCustomers: number;
  totalRevenue: number;
  periods: RevenuePoint[];
}

export type SubscriptionStatus = "active" | "trialing" | "canceled" | "scheduled_cancel" | "past_due" | "unpaid" | "expired" | "paused" | string;

export interface Traction {
  currency: string;
  mrr: number;
  activeSubscriptions: number;
  customers: number;
  totalRevenue: number;
  /** Month-over-month growth of gross revenue in percent, or null with fewer than two months of revenue. */
  growthPct: number | null;
  /** Share of subscriptions that ended (canceled or expired), in percent, or null without subscriptions. */
  churnPct: number | null;
  /** Gross revenue per period, oldest first. */
  series: RevenuePoint[];
}

export function computeTraction(stats: StatsSnapshot, subscriptionStatuses: SubscriptionStatus[] = []): Traction {
  return {
    currency: stats.currency,
    mrr: stats.monthlyRecurringRevenue,
    activeSubscriptions: stats.activeSubscriptions,
    customers: stats.totalCustomers,
    totalRevenue: stats.totalRevenue,
    growthPct: growthPct(stats.periods),
    churnPct: churnPct(subscriptionStatuses),
    series: [...stats.periods].sort((a, b) => a.timestamp - b.timestamp),
  };
}

/** Growth between the last two periods, ignoring leading empty periods. */
export function growthPct(periods: RevenuePoint[]): number | null {
  const sorted = [...periods].sort((a, b) => a.timestamp - b.timestamp);
  const firstWithRevenue = sorted.findIndex((p) => p.grossRevenue > 0);
  if (firstWithRevenue === -1) return null;
  const active = sorted.slice(firstWithRevenue);
  if (active.length < 2) return null;
  const prev = active[active.length - 2]!.grossRevenue;
  const last = active[active.length - 1]!.grossRevenue;
  if (prev === 0) return null;
  return round1(((last - prev) / prev) * 100);
}

export function churnPct(statuses: SubscriptionStatus[]): number | null {
  if (statuses.length === 0) return null;
  const ended = statuses.filter((s) => s === "canceled" || s === "expired").length;
  return round1((ended / statuses.length) * 100);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
