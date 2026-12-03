/**
 * TrustMRR: a public database of startups whose revenue is read directly from
 * their payment provider (Stripe, CREEM, Lemon Squeezy, RevenueCat…).
 *
 * We read the public Markdown profile of a startup (`/startup/{slug}.md`): no
 * key needed. It holds the verified revenue by period, a monthly timeline of
 * the last 12 months, MRR, active subscriptions and which provider verified it.
 * Amounts are US dollars on TrustMRR; we keep them in cents.
 */

export interface TrustMrrMonth {
  /** YYYY-MM */
  month: string;
  /** Verified revenue that month, USD cents. */
  revenue: number;
}

export interface TrustMrrProfile {
  slug: string;
  name: string;
  /** The TrustMRR page (human-readable). */
  url: string;
  website: string | null;
  description: string | null;
  country: string | null;
  /** YYYY-MM-DD, as the founder entered it. */
  foundedDate: string | null;
  /** The payment provider that verified the revenue ("Stripe", "Creem"…). */
  provider: string | null;
  currency: "USD";
  revenue: {
    last30Days: number | null;
    last12Months: number | null;
    allTime: number | null;
  };
  /** Up to the last 12 months, oldest first. */
  months: TrustMrrMonth[];
  mrr: number | null;
  activeSubscriptions: number | null;
  pricing: string | null;
  /** When TrustMRR last read the payment provider (ISO). */
  syncedAt: string | null;
}

export class TrustMrrClient {
  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly base = "https://trustmrr.com",
  ) {}

  /** The startup's public profile, or null when TrustMRR has no startup with that slug. */
  async profile(slug: string): Promise<TrustMrrProfile | null> {
    const res = await this.fetchImpl(`${this.base}/startup/${encodeURIComponent(slug)}.md`, { headers: { "User-Agent": "sliding-doors" } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`TrustMRR ${res.status} for ${slug}`);
    const text = await res.text();
    if (!/^# /m.test(text) || !/## Revenue/.test(text)) return null;
    return parseProfile(slug, text, `${this.base}/startup/${slug}`);
  }
}

export function parseProfile(slug: string, md: string, url: string): TrustMrrProfile {
  const field = (label: string) => {
    const m = new RegExp(`^- ${label}: (.+)$`, "m").exec(md);
    return m ? m[1]!.trim() : null;
  };
  const link = (value: string | null) => (value ? (/\((https?:[^)]+)\)/.exec(value)?.[1] ?? value) : null);
  const period = (label: string) => {
    const m = new RegExp(`^\\| ${label} \\| ([^|]+) \\|`, "m").exec(md);
    return m ? dollarsToCents(m[1]!) : null;
  };
  const months: TrustMrrMonth[] = [];
  const timeline = /### Monthly revenue timeline\n([\s\S]*?)(?:\n\n|\n#|$)/.exec(md)?.[1] ?? "";
  for (const m of timeline.matchAll(/^\| (\d{4}-\d{2}) \| ([^|]+) \|/gm)) {
    const revenue = dollarsToCents(m[2]!);
    if (revenue !== null) months.push({ month: m[1]!, revenue });
  }
  months.sort((a, b) => a.month.localeCompare(b.month));
  return {
    slug,
    name: /^# (.+)$/m.exec(md)?.[1]?.trim() ?? slug,
    url,
    website: link(field("Website")),
    description: field("Description"),
    country: field("Country"),
    foundedDate: field("Founded date"),
    provider: /payment provider API source: ([A-Za-z ]+?) \(/.exec(md)?.[1]?.trim() ?? null,
    currency: "USD",
    revenue: { last30Days: period("Last 30 days"), last12Months: period("Last 12 months"), allTime: period("All time") },
    months,
    mrr: dollarsToCents(field("Current MRR") ?? ""),
    activeSubscriptions: intOrNull(field("Current active subscriptions")),
    pricing: field("Pricing model"),
    syncedAt: field("Revenue data last synced") ?? /Revenue last synced: (\S+)/.exec(md)?.[1] ?? null,
  };
}

/** "$1,234", "$74.00", "$0.00" → cents; null when it isn't an amount. */
export function dollarsToCents(text: string): number | null {
  const m = /\$\s*([\d,]+)(?:\.(\d{1,2}))?/.exec(text);
  if (!m) return null;
  return Number(m[1]!.replace(/,/g, "")) * 100 + (m[2] ? Number(m[2].padEnd(2, "0")) : 0);
}

function intOrNull(text: string | null): number | null {
  if (text === null) return null;
  const n = Number(text.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** The TrustMRR slug a startup name most likely has ("AI SuitUp" → "ai-suitup"). */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\.(ai|io|com|app|co)\b/g, "-$1")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Slugs of TrustMRR startup pages among URLs (search results). */
export function slugsIn(urls: string[]): string[] {
  const out = new Set<string>();
  for (const u of urls) {
    const m = /trustmrr\.com\/startup\/([a-z0-9-]+?)(?:\.md)?(?:[/?#]|$)/i.exec(u);
    if (m) out.add(m[1]!.toLowerCase());
  }
  return [...out];
}

/** Same company? Same website domain, or the same name once punctuation is dropped. */
export function sameCompany(profile: Pick<TrustMrrProfile, "name" | "website">, twin: { name: string; url: string | null }): boolean {
  const host = (u: string | null) => {
    if (!u) return null;
    try {
      return new URL(u.startsWith("http") ? u : `https://${u}`).hostname.replace(/^www\./, "");
    } catch {
      return null;
    }
  };
  const a = host(profile.website);
  const b = host(twin.url);
  if (a && b && a === b) return true;
  const key = (s: string) => s.toLowerCase().replace(/\b(ai|inc|ltd|llc)\b/g, "").replace(/[^a-z0-9]/g, "");
  return key(profile.name) !== "" && key(profile.name) === key(twin.name);
}
