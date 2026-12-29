import type { SavedComp } from "./types";

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * Reference-looking tokens in free text, lowercased: 166.010, 210.30.42.20.03.001,
 * L2.385.4.76.6, SBGX097, 126610LN, 91450. Calibers, beat rates and depth ratings are skipped.
 */
export function refTokens(text: string): string[] {
  const t = text.replace(/\bref(?:erence)?\b\.?\s*#?/gi, " ").replace(/\b\d{5}\s?(?:bph|vph|a\/h)\b/gi, " ");
  const found =
    t.match(/\bL\d\.\d{3}\.\d\.\d{2}\.\d\b|\b\d{3,4}(?:\.\d{2,3}){1,5}\b|\b[a-z]{2,4}\d{3,5}[a-z]?\b|\b\d{4,6}[a-z]{1,2}\b|\b\d{5}\b/gi) ?? [];
  return found.map((x) => x.toLowerCase()).filter((x) => !/^(?:cal|eta)\d/.test(x) && !/^\d+(?:m|mm|ft|k|hz)$/.test(x));
}

export function refFromText(text: string): string | undefined {
  return refTokens(text)[0];
}

/** Same reference -> same key however it was typed; falls back to the words themselves. */
export function keyFromQuery(query: string): string {
  const ref = refFromText(query);
  return ref ? `ref:${slug(ref)}` : `model:${slug(query)}`;
}

/** The bits of a deal needed to look up its comp. */
export interface CompDealInfo {
  brand: string;
  model: string;
  title: string;
  refNumber?: string;
}

/** What to search for this deal: brand + reference when there is one, else brand + model. */
export function queryForDeal(d: CompDealInfo): string {
  const ref = d.refNumber ?? refFromText(d.title)?.toUpperCase();
  return `${d.brand} ${ref ?? d.model}`.trim();
}

/** The saved comp for a deal: by its own key, else any saved reference that appears in its title. */
export function findComp(d: CompDealInfo, comps: Record<string, SavedComp>): SavedComp | undefined {
  const direct = comps[keyFromQuery(queryForDeal(d))];
  if (direct) return direct;
  const title = d.title.toLowerCase();
  return Object.values(comps).find((c) => {
    if (!c.key.startsWith("ref:")) return false;
    const ref = c.key.slice(4).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Tudor writes 91450 as M91450 and 91450-0011; both are the same reference.
    return new RegExp(`(?:^|[^a-z0-9.])m?${ref}(?![a-z0-9])`).test(title);
  });
}

const enc = (q: string) => encodeURIComponent(q.trim()).replace(/%20/g, "+");

/** eBay Product Research (Seller Hub), Sold tab, last 6 months. Needs the owner's own sign-in. */
export function researchUrl(query: string): string {
  return `https://www.ebay.com/sh/research?marketplace=EBAY-US&keywords=${enc(query)}&dayRange=180&categoryId=0&offset=0&limit=50&tabName=SOLD`;
}

/** Chrono24 listings for the watch. Sold prices there need the owner's Premium sign-in. */
export function chrono24Url(query: string): string {
  return `https://www.chrono24.com/search/index.htm?query=${enc(query)}&dosearch=true`;
}

/** Public eBay sold + completed wristwatch results, newest first. */
export function soldSearchUrl(query: string): string {
  return `https://www.ebay.com/sch/i.html?_nkw=${enc(query)}&_sacat=31387&LH_Sold=1&LH_Complete=1&_sop=13`;
}
