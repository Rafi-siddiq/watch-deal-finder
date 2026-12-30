import type { SavedComp } from "./types";
import { refByName } from "./names.ts";

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "");

/** Not references: "ETA-2824", "ESA9210", "WR-100M", "mid-1960", "1950s". */
const NOT_REF = /^(?:eta|cal|sn|no|wr|mid|pre|late|circa|size|approx)-|^fc-\d{3}$|^(?:cal|eta|esa)\d|^(?:1[89]|20)\d0s$|^\d+(?:m|mm|ft|k|hz)$/;

const REFS = new RegExp(
  [
    "l\\d\\.\\d{3}(?:\\.\\d(?:\\.\\d{2}(?:\\.\\d)?)?)?", // Longines L2.385.4.76.6, or L2.385.4
    "[tmc]\\d{3}\\.\\d{3}(?:\\.\\d{2}\\.\\d{3}\\.\\d{2})?", // Tissot T137.407.11.041.00, Mido, Certina
    "fc-\\d{3}[a-z0-9]{2,12}", // Frederique Constant FC-303NB5B6
    "r[aekn]-[a-z]{2}\\d[a-z0-9]{4}", // Orient RK-AV0B03B
    "[a-z]{2,3}-[a-z]{0,2}\\d{3,5}[a-z]{0,2}", // Casio GMW-B5000D
    "\\d{3}\\.\\d{4}", // Rado 633.3649
    "\\d{3,4}(?:\\.\\d{2,3}){1,5}", // Omega 166.010, 210.30.42.20.03.001
    "\\d[a-z0-9]\\d{2}-\\d[a-z0-9]{3}", // Seiko 6139-6002, 7S26-03V0
    "[a-z]{2,3}\\d{5}[a-z]\\d", // Orient SAK00002B0
    "[a-z]{2,4}\\d{3,5}[a-z]?", // Seiko SBGX097, TAG WAY201A
    "\\d{4,6}[a-z]{1,2}", // Rolex 126610LN
    "\\d{5}", // Tudor 91450
    "[hr]\\d{8}|h\\d{6}|iw\\d{6}|[a-z]\\d{5}", // Hamilton, Rado, IWC, Breitling
  ].map((p) => `\\b(?:${p})\\b`).join("|"),
  "gi"
);

/** Seiko's four-letter references: SRPC93, SNXJ89, SKXA55, SMGG21. */
const SEIKO_4_LETTERS = /\b(?:sn[dekxz]|srp|skx|smg)[a-z]\d{2}\b/gi;

/** Formats that only mean a reference next to their own brand: Bulova 96K118, Citizen 4-900014, Longines 501-1002, Laco 862109. */
const BRAND_REFS: Record<string, RegExp> = {
  Bulova: /\b\d{2}[a-z]\d{2,3}\b/gi,
  Citizen: /\b(?:\d-\d{6}|\d{2}-(?!19|20)\d{4})\b/g,
  Longines: /\b\d{3}-\d{4}\b/g,
  Laco: /\b86\d{4}\b/g,
};

/** Brands that name a watch with a bare number: Sinn 556i, Nomos 707.GB, Squale 1521, Raymond Weil 2970, Omega 2782. */
const BRAND_NUMBERS: Record<string, RegExp> = {
  Sinn: /\b[1-9]\d{2}(?=[a-z]{0,2}\b)/gi,
  Nomos: /\b[1-9]\d{2}(?=[a-z]{0,2}\b)/gi,
  Squale: /\by?1[0-8]\d{2}(?=[a-z]{0,2}\b)/gi,
  "Raymond Weil": /\b[2-9]\d{3}\b/g,
  Omega: /\b2[1-9]\d{2}\b/g,
};
/** Bare numbers that say something else: $1,650, cal. 2507, 200m, 12 hrs, 1545/3000. */
const OTHER_NUMBERS = /[$€£]\s?[\d,.]+|\b\d{1,3}(?:,\d{3})+\b|\b(?:cal(?:iber|ibre)?|cb|movement)\b\.?\s*\d+|#\s?\w+|\/\s?\d+|\b\d+\s?(?:mm|m|ft|feet|meters?|atm|atmos|bar|khz|hz|bph|vph|hours?|hrs?|years?|yrs?|pcs|pieces|usd|eur|gbp|shipped)\b/gi;
/** A year, or a number that reads as an asking price: 950, 1475, 2495. */
const YEAR_OR_PRICE = /^(?:19|20)\d\d$|(?:00|25|50|75|95|99)$/;

/**
 * The bare number that names the watch, for the brands that use one. These only look up saved sold
 * prices: rawRefs leaves them out, because other sellers' asks can't be searched by "556" alone.
 */
function modelNumber(text: string): string | undefined {
  const re = BRAND_NUMBERS[brandIn(text) ?? ""];
  const found = re && text.replace(OTHER_NUMBERS, " ").match(re);
  return found?.map((x) => x.toLowerCase()).find((x) => !YEAR_OR_PRICE.test(x));
}

/**
 * One reference per watch: the parts that only change the dial, strap or finish are dropped,
 * because sellers leave them off or copy them wrong. Two spellings of a watch then share a price.
 */
function sameWatch(ref: string): string {
  return ref
    .replace(/^(l\d\.\d{3}\.\d)\.\d{2}(?:\.\d)?$/, "$1") // Longines L3.742.4.56.6 -> L3.742.4
    .replace(/^(\d{4}\.\d{2})\.\d{2}$/, "$1") // Omega 3570.50.00 -> 3570.50
    .replace(/^fc-(\d{3})fc(\d{3})/, "fc-$1$2")
    .replace(/^(fc-\d{6})[a-z].*$/, "$1") // Frederique FC-303310X3P5 -> FC-303310: case backs list every size and finish
    .replace(/^(fc-\d{3}x\d?[a-z]+)\d+$/, "$1") // FC-270X3P4 -> FC-270X3P
    .replace(/^(fc-\w*\d[a-z]{1,3}\d)b$/, "$1"); // FC-303BL4NH6B is FC-303BL4NH6 on a bracelet
}

/** The references in a text, one spelling per watch. See rawRefs for what counts as one. */
export function refTokens(text: string): string[] {
  return rawRefs(text).map(sameWatch);
}

/**
 * Reference-looking tokens in free text, lowercased and written one way, so the same watch
 * matches however a seller typed it (RK AV0B03B -> rk-av0b03b, FC-303/310X3P5 -> fc-303310x3p5,
 * SPB121J1 -> spb121, M79030N -> 79030n, L37884066 -> l3.788.4.06.6). Calibers, beat rates, depth ratings, year ranges and
 * shop stock numbers (#12345) are skipped. A family alone (FC-303) is not a reference.
 */
export function rawRefs(text: string): string[] {
  // Oris sellers write 733 7707 4065, 7707 or 7562P; the four digits name the model.
  if (/\boris\b/i.test(text)) {
    const models = text.replace(/#\s?\w+/g, " ").match(/\b7\d{3}(?=[a-z]{0,2}\b)/gi);
    if (models) return models;
  }
  let t = text.replace(/\bref(?:erence)?\b\.?\s*#?/gi, " ")
    .replace(/\b\d{5}\s?(?:bph|vph|a\/h)\b|\b(?:18000|19800|21600|28800|36000)\b/gi, " ")
    .replace(/#\s?\w+/g, " ")
    .replace(/\b(?:19|20)\d\d-(?:19|20)\d\d\b/g, " ")
    .replace(/\b(s[a-z]{2,3}\d{3}|s[a-z]{3}\d{2})[jkp]\d\b/gi, "$1")
    .replace(/\bm(\d{5}[a-z]{0,2})\b/gi, "$1")
    .replace(/\bl(\d)(\d{3})(\d)(\d{2})(\d)\b/gi, "L$1.$2.$3.$4.$5")
    .replace(/\bfc[\s-]?(\d{3})\/?([a-z0-9]*)/gi, "fc-$1$2")
    .replace(/\b(r[aekn])[\s-]?([a-z]{2}\d[a-z0-9]{4})(?:\d{2}[a-z])?\b/gi, "$1-$2");
  if (/\b(?:seiko|credor)\b/i.test(text)) t = t.replace(/\b(?!19|20)(\d{4}) (\d{4})\b/g, "$1-$2");
  // TAG Heuer mixes letters into the number: CBN2A1B, SAR2A80.
  if (/\bheuer\b/i.test(text)) t = t.replace(/\b([cws][a-z]{2}\d[a-z0-9]{2,4})\.[a-z]{2}\d{4}\b/gi, "$1");
  const found = t.match(REFS) ?? [];
  const tag = /\bheuer\b/i.test(text) ? t.match(/\b[cws][a-z]{2}\d[a-z]\d[a-z0-9]{1,2}\b/gi) ?? [] : [];
  // First, since the same title often adds a case or caliber number that many watches share.
  const byBrand = BRAND_REFS[brandIn(text) ?? ""];
  const own = [...(t.match(SEIKO_4_LETTERS) ?? []), ...((byBrand && t.match(byBrand)) ?? [])];
  return [...tag, ...own, ...found].map((x) => x.toLowerCase()).filter((x) => !NOT_REF.test(x));
}

/** The reference that names the watch in a text, or its bare model number (Sinn 556). */
export function refFromText(text: string): string | undefined {
  return refTokens(text)[0] ?? modelNumber(text);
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
  /** The asking price. Lets a match by name rule out straps, bracelets and older models. */
  price?: number;
}

/** Under this share of what the watch sells for, a post matched by name is a strap, a typo or an older model. */
const NAME_MIN_PRICE = 0.6;

/** The reference a deal's model name stands for, when its title gives no number and names one watch. */
function namedRef(d: CompDealInfo): string | undefined {
  const text = `${d.brand} ${d.title}`;
  const brands = brandsIn(text);
  return brands.length === 1 && !refFromText(text) ? refByName(d.title, brands[0]) : undefined;
}

/** True when a deal's saved price was found by its model name, not by a number in the title. */
export function matchedByName(d: CompDealInfo, c: Pick<SavedComp, "key">): boolean {
  const ref = namedRef(d);
  return Boolean(ref) && c.key === `ref:${slug(ref!)}`;
}

/** Words that describe any watch, so they don't help find this one. */
const GENERIC = /^(?:the|a|an|and|with|w|in|on|for|from|by|of|to|new|used|rare|vintage|excellent|mint|near|nice|watch|watches|wristwatch|automatic|auto|quartz|manual|wind(?:ing)?|hand|mechanical|swiss|japan|jewels?|mens?|men's|ladies|womens?|women's|unisex|date|day|dial|case|box|papers?|full|set|steel|stainless|ss|black|white|blue|silver|green|gold|cream|two-tone|analog|edition|limited|special|d\d\d|\d{1,3}(?:\.\d+)?(?:mm|m|k)?|(?:19|20)\d\d)$/i;

/** The model name in a title, for watches sold without a reference: "Farer Oxley GMT", "Rado Golden Horse". */
function modelFromTitle(title: string, brand: string): string {
  const at = title.toLowerCase().lastIndexOf(brand.toLowerCase());
  const rest = at >= 0 ? title.slice(at + brand.length) : title;
  return rest.split(/[\s,/|()[\]—–]+/).filter((w) => /[a-z0-9]/i.test(w) && !GENERIC.test(w)).slice(0, 3).join(" ");
}

/** What to search for this deal: brand + reference when there is one, else brand + model. */
export function queryForDeal(d: CompDealInfo): string {
  const text = `${d.brand} ${d.title}`;
  // The scanner sometimes keeps only the start of a reference (L3.782), so the title's comes first.
  // Longines sellers mostly write the short number, and it finds the long one too.
  const raw = rawRefs(text)[0];
  const ref = (raw?.startsWith("l") ? sameWatch(raw) : raw ?? modelNumber(text))?.toUpperCase() ?? d.refNumber ?? namedRef(d)?.toUpperCase();
  const brand = brandIn(text) ?? d.brand;
  return `${brand} ${ref ?? (d.model || modelFromTitle(d.title, brand))}`.trim();
}

/** The saved comp for a deal: by its own key, else any saved reference in its title, else the one watch its name can mean. */
export function findComp<T extends Pick<SavedComp, "key" | "label"> & { median?: number; usLow?: number }>(d: CompDealInfo, comps: Record<string, T>): T | undefined {
  // Reference numbers repeat across brands (Rolex 15210, Audemars Piguet 15210).
  const brand = brandIn(`${d.brand} ${d.title}`);
  const sameBrand = (c: T) => !brand || (brandIn(c.label) ?? brand) === brand;
  const direct = comps[keyFromQuery(queryForDeal(d))];
  if (direct && sameBrand(direct)) {
    const sells = direct.median ?? direct.usLow;
    const tooCheap = d.price && sells && d.price < NAME_MIN_PRICE * sells && matchedByName(d, direct);
    return tooCheap ? undefined : direct;
  }
  for (const ref of refTokens(`${d.brand} ${d.title}`)) {
    const c = comps[`ref:${slug(ref)}`];
    if (c && sameBrand(c)) return c;
  }
  const title = d.title.toLowerCase();
  return Object.values(comps).find((c) => {
    // A bare number (Sinn 556) is only matched above, where prices and years are ruled out.
    if (!c.key.startsWith("ref:") || /^ref:y?\d{3,4}$/.test(c.key) || !sameBrand(c)) return false;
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

/** Every brand named in a title: a "Tudor and Longines" post is not one watch. */
function brandsIn(text: string): string[] {
  const t = plain(text);
  return BRAND_WORDS.filter(([, w]) => t.includes(w)).map(([b]) => b);
}

const enc = (q: string) => encodeURIComponent(q.trim()).replace(/%20/g, "+");

/** Saved sales needed before six months of sales is enough; below that, look back a full year. */
const ENOUGH_SALES = 5;
export const lookbackDays = (saved?: { n: number }): number => (saved && saved.n >= ENOUGH_SALES ? 180 : 365);

/** eBay Product Research (Seller Hub): Sold tab, Wristwatches only, pre-owned (3000). Needs the owner's own sign-in. */
export function researchUrl(query: string, days = 365): string {
  return `https://www.ebay.com/sh/research?marketplace=EBAY-US&keywords=${enc(query)}&dayRange=${days}&categoryId=31387&conditionId=3000&offset=0&limit=50&tabName=SOLD`;
}

/** Chrono24 listings for the watch. Sold prices there need the owner's Premium sign-in. */
export function chrono24Url(query: string): string {
  return `https://www.chrono24.com/search/index.htm?query=${enc(query)}&dosearch=true`;
}

/** The same search, cheapest first, for finding who you'd be selling against. */
export const chrono24CheapestUrl = (query: string) => `${chrono24Url(query)}&sortorder=1&pageSize=120`;

/** Public eBay sold + completed wristwatch results, newest first. */
export function soldSearchUrl(query: string): string {
  return `https://www.ebay.com/sch/i.html?_nkw=${enc(query)}&_sacat=31387&LH_Sold=1&LH_Complete=1&_sop=13`;
}
