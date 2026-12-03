/** Money arrives in cents (EUR). */
export function euros(cents: number, opts: { decimals?: boolean } = {}): string {
  const value = cents / 100;
  const decimals = opts.decimals ?? !Number.isInteger(value);
  return new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: decimals ? 2 : 0,
  }).format(value);
}

export function pct(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined) return "n/a";
  return `${n.toFixed(digits)}%`;
}

export function timeAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
