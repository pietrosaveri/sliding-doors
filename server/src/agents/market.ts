import { fundDealsQuery, type KeenableSelect } from "../clients/keenable-select.js";
import type { Twin } from "./scout.js";
import type { Store } from "../store.js";

export const nameKey = (name: string): string => name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
/** Strip legal suffixes, never fund numerals or words such as 'Ventures'. */
export const companyKey = (name: string): string => nameKey(name).replace(/(?:\s+(?:inc|incorporated|llc|ltd|limited|oy|ab|corp|corporation))+$/, "");
export function sourceUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    url.hash = "";
    return url.toString();
  } catch { return null; }
}
export function sourceKey(value: string): string | null {
  if (!sourceUrl(value)) return null;
  const url = new URL(value);
  for (const key of [...url.searchParams.keys()]) if (/^utm_|^(?:gclid|fbclid)$/.test(key)) url.searchParams.delete(key);
  return url.host.replace(/^www\./, "") + url.pathname.replace(/\/$/, "") + url.search;
}
export function sameSource(a: string, b: string): boolean {
  return sourceKey(a) !== null && sourceKey(a) === sourceKey(b);
}
/** Whole words/phrases prevent 'AI' from matching 'paid' or 'retail'. */
export function sectorMatches(sector: string, text: string): boolean {
  const key = nameKey(sector);
  return key.length > 0 && ` ${nameKey(text)} `.includes(` ${key} `);
}

export interface FundDeal { company: string; sector: string; round: string; announced: string; source: string }
interface DealCache { fund: string; deals: FundDeal[]; refreshedAt: number | null; status: "idle" | "refreshing" | "ready" | "failed"; error: string | null }

/** GET is cache-only. Explicit refreshes share one paid query per fund. */
export class MarketIntelligence {
  private readonly refreshing = new Map<string, { promise: Promise<void>; investors: Set<string> }>();
  constructor(private readonly store: Store, private readonly select: Pick<KeenableSelect, "query"> | null) {}

  private key(fund: string): string { return `market:real_deals:${nameKey(fund)}`; }
  cached(investorId: string, fund?: string) {
    const investor = this.store.getInvestor(investorId);
    if (!investor) throw new Error("Unknown investor");
    fund = fund?.trim() || investor.name;
    const cache = this.store.getSetting<DealCache>(this.key(fund)) ?? { fund, deals: [], refreshedAt: null, status: "idle" as const, error: null };
    const recent = cache.deals.slice(0, 10);
    const counts = new Map<string, number>();
    for (const deal of recent) if (deal.sector) counts.set(nameKey(deal.sector), (counts.get(nameKey(deal.sector)) ?? 0) + 1);
    const stated = investor.thesis.sectors ?? [];
    const aligned = recent.filter((d) => stated.some((s) => sectorMatches(s, d.sector))).length;
    const unknown = recent.filter((d) => !d.sector).length;
    return {
      ...cache,
      ...(cache.status === "refreshing" && !this.refreshing.has(this.key(fund)) ? { status: "failed" as const, error: "Refresh interrupted; retry explicitly" } : {}),
      focus: {
        stated,
        actual: [...counts].map(([sector, count]) => ({ sector, count })).sort((a, b) => b.count - a.count || a.sector.localeCompare(b.sector)),
        lastDealAt: recent.find((d) => d.announced)?.announced ?? null,
        drift: !recent.length ? "No sourced deals cached yet." : !stated.length ? "No stated sectors to compare."
          : `${aligned} of ${recent.length} recent sourced deals match the stated sectors; ${recent.length - aligned - unknown} differ and ${unknown} have unknown sector.`,
      },
    };
  }

  refresh(investorId: string, fund?: string): void {
    const investor = this.store.getInvestor(investorId);
    if (!investor) throw new Error("Unknown investor");
    if (!this.select) throw new Error("Keenable SELECT needs KEENABLE_API_KEY");
    fund = fund?.trim() || investor.name;
    const key = this.key(fund);
    const running = this.refreshing.get(key);
    if (running) { running.investors.add(investorId); return; }
    const before = this.store.getSetting<DealCache>(key);
    this.store.setSetting(key, { fund, deals: before?.deals ?? [], refreshedAt: before?.refreshedAt ?? null, status: "refreshing", error: null });
    const investors = new Set([investorId]);
    const promise = Promise.resolve().then(async () => {
      try {
        const result = await this.select!.query(fundDealsQuery(fund!), 50);
        const deals = cleanDeals(result.rows);
        this.store.setSetting(key, { fund, deals, refreshedAt: Date.now(), status: "ready", error: null });
        for (const id of investors) this.store.emit("real_deals_ready", { fund, deals: deals.length }, { investorId: id });
      } catch {
        this.store.setSetting(key, { fund, deals: before?.deals ?? [], refreshedAt: before?.refreshedAt ?? null, status: "failed", error: "Keenable SELECT refresh failed; cached results retained" });
        for (const id of investors) this.store.emit("real_deals_failed", { fund, error: "Refresh failed; cached results retained" }, { investorId: id });
      } finally { this.refreshing.delete(key); }
    });
    this.refreshing.set(key, { promise, investors });
  }

  async whenIdle(): Promise<void> { await Promise.all([...this.refreshing.values()].map((job) => job.promise)); }
}

export function cleanDeals(rows: Record<string, string>[]): FundDeal[] {
  const seen = new Set<string>();
  return rows.flatMap((r) => {
    const source = sourceUrl(r.source);
    if (!source || !r.company?.trim()) return [];
    const announced = /^\d{4}-(0[1-9]|1[0-2])(?:-\d{2})?$/.test(r.announced ?? "") && r.announced! <= new Date().toISOString().slice(0, 10) ? r.announced! : "";
    return [{ company: r.company.trim(), sector: r.sector?.trim() ?? "", round: r.round?.trim() ?? "", announced, source }];
  }).sort((a, b) => b.announced.localeCompare(a.announced) || a.company.localeCompare(b.company))
    .filter((d) => { const key = companyKey(d.company); if (!key || seen.has(key)) return false; seen.add(key); return true; });
}

interface TwinBacking { twin: string; twinStatus: Twin["status"]; rounds: string; firstSeen: string; source: string }
export interface RankedInvestor { investor: string; score: number; survivorsBacked: number; twinsBacked: number; twins: TwinBacking[]; platformInvestorId: string | null }

/** Purely cached ranking; no SELECT or model call on reads. */
export function rankTwinInvestors(store: Store, startupId: string): RankedInvestor[] {
  const twins = store.getResearch<Twin[]>(startupId, "twins") ?? [];
  const rows = store.getResearch<Record<string, string>[]>(startupId, "twin_investors") ?? [];
  const grouped = new Map<string, { investor: string; twins: Map<string, TwinBacking> }>();
  for (const row of rows) {
    const source = sourceUrl(row.source);
    const key = companyKey(row.investor ?? "");
    const twin = twins.find((t) => companyKey(t.name) === companyKey(row.company || row.twin || ""));
    if (!source || !key || !twin) continue;
    const group = grouped.get(key) ?? { investor: row.investor!.trim(), twins: new Map<string, TwinBacking>() };
    const twinKey = companyKey(twin.name);
    const prior = group.twins.get(twinKey);
    group.twins.set(twinKey, { twin: twin.name, twinStatus: twin.status, rounds: [...new Set([prior?.rounds, row.rounds].flatMap((r) => (r ?? "").split(",").map((s) => s.trim()).filter(Boolean)))].join(", "), firstSeen: [prior?.firstSeen, row.first_seen].filter((date): date is string => Boolean(date && /^\d{4}-\d{2}(?:-\d{2})?$/.test(date))).sort()[0] ?? "", source: prior?.source ?? source });
    grouped.set(key, group);
  }
  const platform = store.listInvestors();
  return [...grouped].map(([key, group]) => {
    const backed = [...group.twins.values()].sort((a, b) => a.twin.localeCompare(b.twin));
    const survivorsBacked = backed.filter((t) => t.twinStatus === "alive" || t.twinStatus === "acquired").length;
    const matches = platform.filter((i) => companyKey(i.name) === key);
    return { investor: group.investor, score: Number(((survivorsBacked + (backed.length - survivorsBacked) * 0.25) / Math.max(twins.length, 1)).toFixed(4)), survivorsBacked, twinsBacked: backed.length, twins: backed, platformInvestorId: matches.length === 1 ? matches[0]!.id : null };
  }).sort((a, b) => b.survivorsBacked - a.survivorsBacked || b.score - a.score || a.investor.localeCompare(b.investor));
}
