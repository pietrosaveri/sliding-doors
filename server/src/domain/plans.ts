export type PlanSide = "founder" | "investor";
export type Plan = "free" | "season";
export type WalletOwner = { side: PlanSide; id: string };

export const PLANS = [
  { side: "founder", plan: "free", price: 0, ticketsPerMonth: 2, features: ["Twins summary"] },
  { side: "founder", plan: "season", price: 2900, ticketsPerMonth: 5, features: ["Full twins research", "Earned tickets"] },
  { side: "investor", plan: "free", price: 0, ticketsPerMonth: 2, features: ["Alerts 24 h later"] },
  { side: "investor", plan: "season", price: 14900, ticketsPerMonth: 20, features: ["Instant alerts", "Agent API"] },
] as const;

export function allowancePeriod(now: number) {
  const date = new Date(now);
  return {
    startsAt: Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1),
    resetsAt: Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1),
  };
}
