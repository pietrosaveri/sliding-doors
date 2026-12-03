/**
 * Every claim the agents store must point to a page we actually retrieved and
 * quote words that appear on it. Claims that fail this check are dropped.
 */
export interface Evidence {
  url: string;
  quote: string;
  /** When Keenable captured the page (ISO), if known. */
  capturedAt?: string | null;
  publishedAt?: string | null;
}

export interface RetrievedDoc {
  url: string;
  text: string;
  capturedAt?: string | null;
  publishedAt?: string | null;
}

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/-\s*\n\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function canonicalUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    const host = u.hostname.replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "");
    return `${host}${path}${u.search}`;
  } catch {
    return url.trim();
  }
}

/**
 * Keeps only evidence whose URL was retrieved and whose quote appears in that
 * document, and fills capture dates from the retrieved copy.
 */
export function groundEvidence(evidence: Evidence[], docs: RetrievedDoc[]): Evidence[] {
  const byUrl = new Map<string, RetrievedDoc[]>();
  for (const doc of docs) {
    const key = canonicalUrl(doc.url);
    byUrl.set(key, [...(byUrl.get(key) ?? []), doc]);
  }
  const grounded: Evidence[] = [];
  for (const ev of evidence) {
    const candidates = byUrl.get(canonicalUrl(ev.url)) ?? [];
    const quote = normalize(ev.quote);
    if (quote.length < 8) continue;
    const doc = candidates.find((d) => normalize(d.text).includes(quote));
    if (doc) grounded.push({ ...ev, url: doc.url, capturedAt: doc.capturedAt ?? null, publishedAt: doc.publishedAt ?? null });
  }
  return grounded;
}
