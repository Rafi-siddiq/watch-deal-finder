import type { SavedComp } from "./types";

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * Reference-looking tokens in free text, lowercased: 166.010, 210.30.42.20.03.001,
 * L2.385.4.76.6, SBGX097, 126610LN, 91450, H69439931, 6139-6002. Region and catalogue
 * extras are dropped (SPB121J1 -> spb121, M79030N -> 79030n). Calibers, beat rates, depth
 * ratings, year ranges and shop stock numbers (#12345) are skipped.
 */
export function refTokens(text: string): string[] {
  const t = text.replace(/\bref(?:erence)?\b\.?\s*#?/gi, " ")
    .replace(/\b\d{5}\s?(?:bph|vph|a\/h)\b|\b(?:18000|19800|21600|28800|36000)\b/gi, " ")
    .replace(/#\s?\w+/g, " ")
    .replace(/\b(?:19|20)\d\d-(?:19|20)\d\d\b/g, " ")
    .replace(/\b(s[a-z]{2,3}\d{3})[jkp]\d\b/gi, "$1")
    .replace(/\bm(\d{5}[a-z]{0,2})\b/gi, "$1");
  const found =
    t.match(/\bL\d\.\d{3}\.\d\.\d{2}\.\d\b|\b\d{3,4}(?:\.\d{2,3}){1,5}\b|\b[a-z]{2,4}\d{3,5}[a-z]?\b|\b\d{4,6}[a-z]{1,2}\b|\b\d{5}\b|\bh\d{8}\b|\biw\d{6}\b|\b[a-z]\d{5}\b|\b\d{4}-\d{4}\b/gi) ?? [];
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
  // Reference numbers repeat across brands (Rolex 15210, Audemars Piguet 15210).
  const brand = brandIn(`${d.brand} ${d.title}`);
  const sameBrand = (c: SavedComp) => !brand || (brandIn(c.label) ?? brand) === brand;
  const direct = comps[keyFromQuery(queryForDeal(d))];
  if (direct && sameBrand(direct)) return direct;
  const title = d.title.toLowerCase();
  return Object.values(comps).find((c) => {
    if (!c.key.startsWith("ref:") || !sameBrand(c)) return false;
    const ref = c.key.slice(4).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Tudor writes 91450 as M91450 and 91450-0011; both are the same reference.
    return new RegExp(`(?:^|[^a-z0-9.])m?${ref}(?:[jkp]\\d)?(?![a-z0-9])`).test(title);
  });
}

const BRANDS = [
  "Grand Seiko", "King Seiko", "Credor", "Seiko", "Omega", "Tudor", "Rolex", "Longines", "Cartier", "Hamilton", "Oris", "TAG Heuer", "Breitling", "IWC", "Zenith",
  "Nomos", "Sinn", "Junghans", "Frederique Constant", "Maurice Lacroix", "Rado", "Tissot", "Mido", "Certina", "Ball", "Bulova", "Citizen", "Casio", "Orient Star", "Orient",
  "Christopher Ward", "Doxa", "Squale", "Panerai", "Bell & Ross", "Baume & Mercier", "Raymond Weil", "Eterna", "Universal Geneve", "Jaeger-LeCoultre", "Audemars Piguet",
  "Patek Philippe", "Vacheron Constantin", "Girard-Perregaux", "Ulysse Nardin", "Chopard", "Bulgari", "Movado", "Glycine", "Fortis", "Damasko", "Stowa", "Laco", "Alpina",
  "Farer", "Baltic", "Lorier", "Traska", "Halios", "Kurono", "Kuoe", "Studio Underd0g", "Monta", "Formex", "Nivada", "Yema", "Zodiac", "Breguet", "Blancpain", "Hublot", "Montblanc",
];
const plain = (s: string) => ` ${s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim()} `;
const BRAND_WORDS = BRANDS.map((b) => [b, plain(b)] as const);

/** The watch brand named in a title, most specific first ("Grand Seiko" before "Seiko"). */
export function brandIn(text: string): string | undefined {
  const t = plain(text);
  return BRAND_WORDS.find(([, w]) => t.includes(w))?.[0];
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
