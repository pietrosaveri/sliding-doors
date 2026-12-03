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

/**
 * Traction from before the startup's CREEM store existed (its first year), as
 * monthly points. The live CREEM numbers are added on top of it, so every new
 * sale still moves traction.
 */
export interface TractionBaseline {
  currency: string;
  /** One point per month, oldest first: revenue collected that month and MRR at its end. */
  months: { timestamp: number; grossRevenue: number; mrr: number; activeSubscriptions: number; customers: number }[];
}

/**
 * Live CREEM traction plus the baseline. Growth is MRR growth over the last
 * completed month (the baseline's last two months when it has them), so
 * upfront yearly payments don't read as flat. Churn counts the baseline's
 * subscriptions as active.
 */
export function withBaseline(live: Traction, baseline: TractionBaseline | null, liveStatuses: SubscriptionStatus[] = []): Traction {
  const last = baseline?.months.at(-1);
  if (!baseline || !last) return live;
  const prev = baseline.months.at(-2);
  const series = new Map<number, RevenuePoint>();
  for (const m of baseline.months) series.set(m.timestamp, { timestamp: m.timestamp, grossRevenue: m.grossRevenue, netRevenue: m.grossRevenue });
  for (const p of live.series) {
    const at = series.get(p.timestamp);
    series.set(p.timestamp, at ? { ...at, grossRevenue: at.grossRevenue + p.grossRevenue, netRevenue: at.netRevenue + p.netRevenue } : p);
  }
  return {
    currency: live.currency,
    mrr: last.mrr + live.mrr,
    activeSubscriptions: last.activeSubscriptions + live.activeSubscriptions,
    customers: last.customers + live.customers,
    totalRevenue: baseline.months.reduce((s, m) => s + m.grossRevenue, 0) + live.totalRevenue,
    growthPct: prev && prev.mrr > 0 ? round1(((last.mrr - prev.mrr) / prev.mrr) * 100) : live.growthPct,
    churnPct: churnPct([...liveStatuses, ...Array<SubscriptionStatus>(last.activeSubscriptions).fill("active")]),
    series: [...series.values()].sort((a, b) => a.timestamp - b.timestamp),
  };
}

/**
 * A linear first year of yearly subscriptions: the same number of new customers
 * every month, no churn, each paying the yearly price upfront. Months end just
 * before `until` (the first day of the current month, UTC).
 */
export function linearYear(opts: { customers: number; months: number; yearlyPrice: number; currency: string; until: Date }): TractionBaseline {
  const start = Date.UTC(opts.until.getUTCFullYear(), opts.until.getUTCMonth() - opts.months, 1);
  const months: TractionBaseline["months"] = [];
  let customers = 0;
  for (let i = 0; i < opts.months; i++) {
    const added = Math.round((opts.customers * (i + 1)) / opts.months) - customers;
    customers += added;
    const at = new Date(start);
    at.setUTCMonth(at.getUTCMonth() + i);
    months.push({ timestamp: at.getTime(), grossRevenue: added * opts.yearlyPrice, mrr: Math.round((customers * opts.yearlyPrice) / 12), activeSubscriptions: customers, customers });
  }
  return { currency: opts.currency, months };
}
