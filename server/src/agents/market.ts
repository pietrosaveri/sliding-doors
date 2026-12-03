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
