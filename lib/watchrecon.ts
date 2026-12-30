import { ARCHIVE_GIVE_UP, fetchPostInfo, type PostItem } from "./postItems";
import { Redis } from "@upstash/redis";
import { brandIn, findComp, matchedByName, rawRefs, refTokens } from "./comps/key";
import { provenPrice, upgradeComp } from "./comps/stats";
import type { SavedComp } from "./comps/types";
import { compsLoadAll } from "./redis";
import type { Deal, RawListing } from "./types";
import { ebayItemDetails, type EbayItemDetails } from "./ebay";

/**
 * WatchRecon mirrors r/Watchexchange (RWX) and r/watch_swap (RWS) and keeps every
 * repost, so it gives us what Reddit's own API won't from a datacenter IP:
 * listings, live comps (other sellers' asks for the same reference), and each
 * seller's full posting history (repost-proof listing age + price drops).
 */

const BASE = "https://www.watchrecon.com/";
const UA = "watch-deal-finder/1.0 (personal deal research)";
const DAY_MS = 24 * 60 * 60 * 1000;

const SOURCES = ["RWX", "RWS"];
const PRICE_MIN = 150;
const PRICE_MAX = 8000;
/** Deepest WatchRecon page to sweep per subreddit (50 listings each, ~12 days of r/WE). */
const MAX_PAGES = 60;
/** Pages read every run (about the last day of r/WE), plus older pages read in rotation. */
const NEWEST_PAGES = 6;
const OLDER_PAGES_PER_RUN = 12;
/** Pages read per subreddit by a quick "newest" sweep (~10h of r/WE): catches fresh posts within minutes. */
const QUICK_PAGES = 4;

/** The owner resells mostly on Chrono24: ~6.5% fee + ~$35 insured shipping (same as DEFAULT_COSTS in lib/comps/maxPay.ts). */
const SALE_KEEP = 0.935;
const SALE_COST = 35;
/**
 * Resale for profit math is conservative: the median of posts marked sold when there are
 * 3+, else the lower of the cheapest quarter of other sellers' asks and 90% of the median
 * (with under 8 asks the quartile isn't used, so one lowball ask can't set it). Median
 * asks overstated what watches sell for.
 */
const QUARTILE_MIN_ASKS = 8;
const SMALL_SAMPLE_RATIO = 0.9;
/** Target profit for a lowball buy (the user's flip goal). */
const LOWBALL_TARGET_NET = 400;
/** A listing must have been up this long (across reposts) to be lowball-able. */
const LOWBALL_MIN_DAYS = 21;
/** Offers below this fraction of ask are insulting / rarely accepted. */
const LOWBALL_MIN_OFFER_RATIO = 0.6;
/** Asks this far under comps on a fresh post are the classic scam pattern. */
const SCAM_RATIO = 0.6;
/** Collection picks: priced at or below this fraction of comps. */
const COLLECTION_MAX_RATIO = 0.9;

/** Models that are under 40mm when the title doesn't state a size. */
const SMALL_MODELS = /black bay 5[48]|bb5[48]|\b79(0[0-3]0|93\d)|1926 3[69]|ranger 36|tudor.*(prince|oysterdate|royal 3[468])|sbg[xwkp]\d|sbgy|sarb0(33|35|59|65)|alpinist.*(spb121|spb155|sarb017)|62mas|spb143|aqua terra.*(36|38)|255[12]|256[12]|seamaster 120|constellation|speedmaster reduced|3510\.|tangente|orion|club campus|ludwig|metro|sinn.*556|longines spirit 37|legend diver 36|master collection|conquest 38|kuoe|lorier|\bfarer\b|furlan marri|serica|halios|baltic|nivada|monta|kurono|underd0g|\bbrew\b|nodus|christopher ward.*(36|38|twelve)|formex essence|king seiko|credor|tank (must|solo|francaise)|santos galbee|khaki field|intra-?matic 38|explorer 36|1427\d|datejust 36|1623\d|oyster perpetual 3[46]|air.?king|reverso|calatrava|oris.*(65|sixty.?five).*3[68]|pointer date 36/i;
// Without a stated size these run 40mm+ (41mm Hydronaut, 40mm world-timers, most GMTs and chronographs).
const NOT_SMALL = /\b4\d(\.\d)?\s?mm\b|\bxl\b|\blarge\b|gmt|big crown pointer date 40|planet ocean|marinemaster|tuna|hydronaut|world ?time|chrono(graph)?\b|aquis/i;
/** Already owned — never suggest for the collection. */
const OWNED = /tissot.*prx|\bprx\b/i;

export function caseSizeOf(title: string): number | undefined {
  const m = title.match(/\b(\d{2}(?:\.\d)?)\s?mm\b/i);
  const n = m ? Number(m[1]) : NaN;
  return n >= 20 && n <= 50 ? n : undefined;
}

function isSmall(title: string): boolean {
  const mm = caseSizeOf(title);
  if (mm !== undefined) return mm < 40;
  return SMALL_MODELS.test(title) && !NOT_SMALL.test(title);
}

// Accessory-only / parts / non-sale posts. A title that merely mentions "extra links" or a
// strap that comes with the watch is fine; one that starts with the accessory is not.
const NOT_WATCH = /^\W*(?:\[[^\]]*\]\s*)*(?:oem\s+|original\s+|genuine\s+)?(?:strap|bracelet|band|end ?links?|clasp|buckle|deployant|bezel insert)\b|\b(?:strap|bracelet|band|box|dial|movement|parts|links?) only\b|\b(?:straps?|bracelets?|bands?)\s+(?:for|fits?)\b|\b(?:strap|bracelet|band)\s*[-–]?\s*\d{2}\s?mm\b|\bbader\b|strapcode|\bbx\d{3}\b|\bwatch strap\b|\bsilencer\b|\breplacement\b|\bfor parts\b|\blot of\b|\bwtb\b|^\W*\[wtt\](?!.*\bwts\b)|\bseiko mod\b|^\W*(?:\[[^\]]*\]\s*)*mod\b|\bmodded\b|aftermarket|a-m dial|redial|homage/i;
export const ACCOUNT_BLOCKLIST = /^(Motor-Special6097|Consistent-Sir629|Evening-Quit-6836|Rosspring|Kwinka000|Local_Abrocoma_749|otf_santos|Legitimate_Box_7803|StatisticianDry2101|deFischer94|Holden-DHLuxuryTime)$/i;

/**
 * Vintage asks on r/WE run well above what these actually sell for (a 1971 Constellation
 * C-Case comped at ~$1,100 from Reddit asks sells for $500-600 on eBay), so their comps
 * get a haircut and the card says to check eBay sold first.
 */
const VINTAGE = /\bvintage\b|\b19[4-8]\d\b|pie ?pan|\bcal\.? ?[3-7]\d\d\b|\bbumper\b|crosshair|\bc-?case\b|king seiko|lord marvel|\b61gs\b/i;
const VINTAGE_HAIRCUT = 0.85;

/** Variants that price very differently from the base model: same-model comps must agree on each. */
// TAG chronographs are often listed by calibre, name or ref (Carrera Calibre 16, Glassbox, Heuer 02, CV2010) without "chrono".
const VARIANT_WORDS = [/quartz/i, /chrono(graph)?\b|\bcalibre ?(?:1[167]|1887|36)\b|\bheuer ?0[12]\b|glass ?box|seafarer|\b(?:cv|cb[a-z]|ca[ryz])\d/i, /\bgmt\b/i,
  // 1970s Seiko Grand/King Quartz share words with Grand/King Seiko but sell for a fraction.
  /grand ?quartz/i, /king ?quartz/i, /grand seiko/i, /moon ?phase/i, /\b(?:18k|14k|solid gold|rose gold|yellow gold)\b/i, /\bdiamonds?\b/i];
const variantSig = (t: string) => {
  // Every MoonSwatch is a "Mission to ..."; a Moonphase in that name isn't a pricier version.
  const title = /moon ?swatch/i.test(t) ? t.replace(/(?:moon|earth) ?phase/gi, "") : t;
  return VARIANT_WORDS.map((re) => (re.test(title) ? 1 : 0)).join("");
};

/** Fallback resale for popular models usually listed without a reference (r/WE asks, Oct 2026). */
const MODEL_COMPS: [RegExp, number][] = [
  [/kuoe.*sombrero/i, 725], [/kuoe.*royal smith/i, 650], [/kuoe.*old smith/i, 500],
  [/christopher ward.*twelve/i, 925], [/monta.*triumph/i, 1100], [/nivada.*f77/i, 950],
  [/zodiac.*(super )?sea ?wolf.*gmt/i, 875], [/zodiac.*super sea ?wolf/i, 775],
  [/oris.*(divers? )?sixty.?five.*40/i, 1100], [/oris.*big crown pointer date.*40/i, 900],
  [/hamilton.*khaki field mechanical/i, 450], [/hamilton.*khaki field.*auto/i, 550],
  [/tudor.*black bay 58|bb58/i, 3050], [/tudor.*ranger.*39|79950/i, 2650],
  [/omega.*speedmaster reduced/i, 2600], [/baltic.*aquascaphe/i, 550], [/\bfarer\b/i, 950],
  [/seiko.*alpinist.*sarb017/i, 700], [/sarb033/i, 650], [/sbgp013/i, 1800],
];

export interface WrListing {
  postId: string;
  title: string;
  price: number;
  url: string;
  user: string;
  when: string;
  sold: boolean;
  sub: "Watchexchange" | "watch_swap";
  brand: string;
  imageUrl?: string;
  /** For one watch out of a multi-watch post: the post's own title (title is then the watch's name). */
  postTitle?: string;
}

// --- Redis (same Upstash creds as lib/redis.ts) ---
let _redis: Redis | null = null;
function redis(): Redis {
  if (!_redis) {
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (!url || !token) throw new Error("Missing UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN env vars");
    _redis = new Redis({ url, token });
  }
  return _redis;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** eBay item details, cached a week: the scan and the AI review both read them. */
export async function ebayDetailsCached(id: string): Promise<EbayItemDetails | null> {
  const key = `ebay:det:${id}`;
  const hit = await redis().get<EbayItemDetails>(key);
  if (hit) return hit;
  const det = await ebayItemDetails(id);
  if (det) await redis().set(key, { ...det, description: det.description.slice(0, 4000) }, { ex: 7 * 24 * 3600 });
  return det;
}

// Cache reads asked for at the same moment go out as one MGET: one command and one round trip for all of them.
const CACHE_BATCH = 50;
let cacheQueue: { key: string; resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = [];
function cacheGet<T>(key: string): Promise<T | null> {
  return new Promise<T | null>((resolve, reject) => {
    if (!cacheQueue.length) setTimeout(flushCacheQueue, 2);
    cacheQueue.push({ key, resolve: resolve as (v: unknown) => void, reject });
  });
}
function flushCacheQueue() {
  const queue = cacheQueue;
  cacheQueue = [];
  for (let i = 0; i < queue.length; i += CACHE_BATCH) {
    const batch = queue.slice(i, i + CACHE_BATCH);
    redis().mget<unknown[]>(...batch.map((q) => q.key)).then(
      (vals) => batch.forEach((q, j) => q.resolve(vals[j] ?? null)),
      (e) => batch.forEach((q) => q.reject(e))
    );
  }
}

const REMEMBER_MS = 60 * 60_000;
const remembered = new Map<string, { at: number; value: Promise<unknown> }>();
/** Work out a value once per hour per process, however many listings ask for it at once. Failures are not kept. */
function once<T>(key: string, work: () => Promise<T>): Promise<T> {
  const hit = remembered.get(key);
  if (hit && Date.now() - hit.at < REMEMBER_MS) return hit.value as Promise<T>;
  const value = work();
  remembered.set(key, { at: Date.now(), value });
  value.catch(() => remembered.delete(key));
  return value;
}

// eBay listings already checked: one Redis set per 8 hours (this one and the last are read, so 8-16h),
// because a key for every listing cost a command each.
const CHECKED_MS = 8 * 3600 * 1000;
const CHECKED_BATCH = 500;
const checkedKey = (ago: number) => `wr:echecked1:${Math.floor(Date.now() / CHECKED_MS) - ago}`;
async function ebayChecked(ids: string[]): Promise<Set<string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const done = new Set<string>();
  for (const key of [checkedKey(0), checkedKey(1)]) {
    for (let i = 0; i < unique.length; i += CHECKED_BATCH) {
      const chunk = unique.slice(i, i + CHECKED_BATCH);
      (await redis().smismember(key, chunk)).forEach((v, j) => v && done.add(chunk[j]));
    }
  }
  return done;
}
async function markEbayChecked(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const key = checkedKey(0);
  for (let i = 0; i < ids.length; i += CHECKED_BATCH) {
    const [first, ...rest] = ids.slice(i, i + CHECKED_BATCH);
    await redis().sadd(key, first, ...rest);
  }
  await redis().expire(key, (2 * CHECKED_MS) / 1000);
}

/** Ids evaluated in the last 12h, looked up 200 keys per MGET so a big sweep costs a few Redis commands, not thousands. */
async function alreadyEvaluated(prefix: string, ids: string[]): Promise<Set<string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const done = new Set<string>();
  for (let i = 0; i < unique.length; i += 200) {
    const chunk = unique.slice(i, i + 200);
    const vals = await redis().mget<(number | null)[]>(...chunk.map((id) => prefix + id));
    vals.forEach((v, j) => v && done.add(chunk[j]));
  }
  return done;
}

function unesc(s: string): string {
  return s
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ")
    .replace(/&ndash;|&mdash;/g, "-").replace(/&[lr]squo;/g, "'").replace(/&[lr]dquo;/g, '"');
}

const PAGE_SIZE = 50;

/**
 * One WatchRecon results page. `full` comes from the raw entry count: parse() drops
 * non-Reddit entries, so a full page can parse to fewer than 50 listings.
 */
async function getPage(params: Record<string, string | number>, sources: string[] = []): Promise<{ items: WrListing[]; full: boolean }> {
  while (openPages >= MAX_OPEN_PAGES) await new Promise<void>((r) => pageWaiters.push(r));
  openPages++;
  try {
    return await readPage(params, sources);
  } finally {
    openPages--;
    pageWaiters.shift()?.();
  }
}

/** Pages read from WatchRecon at the same time, so checking many listings at once doesn't flood it. */
const MAX_OPEN_PAGES = 4;
let openPages = 0;
const pageWaiters: (() => void)[] = [];

async function readPage(params: Record<string, string | number>, sources: string[]): Promise<{ items: WrListing[]; full: boolean }> {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  for (const s of sources) qs.append("source[]", s);
  // Retry transient failures (the 2026-12 full sweep died on one "fetch failed").
  let html = "";
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(BASE + "?" + qs, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`WatchRecon HTTP ${res.status}`);
      html = await res.text();
      break;
    } catch (e) {
      if (attempt >= 4) throw e;
      await sleep(1500 * attempt);
    }
  }
  return { items: parse(html), full: html.split('class="galleryItemContainer med"').length - 1 >= PAGE_SIZE };
}

async function get(params: Record<string, string | number>, sources: string[] = []): Promise<WrListing[]> {
  return (await getPage(params, sources)).items;
}

/**
 * The 50 newest Reddit posts, about 4 hours of them, from WatchRecon's front page. One request and no
 * search options: its robots.txt asks bots to leave those alone, and this gets read often. With words,
 * the newest posts that match them, up to two weeks back.
 */
export async function newestReddit(words?: string): Promise<WrListing[]> {
  const res = await fetch(words ? `${BASE}?${new URLSearchParams({ query: words })}` : BASE, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`WatchRecon HTTP ${res.status}`);
  return parse(await res.text());
}

/** Live keyword search of r/WE + r/watch_swap via WatchRecon (newest first), straps/parts/WTB dropped. days 0 = all time. */
export async function searchListings(query: string, opts: { days: number; priceMin?: number; priceMax?: number; pages?: number; unpricedOnly?: boolean }): Promise<WrListing[]> {
  const out: WrListing[] = [];
  for (let p = 1; p <= (opts.pages ?? 1); p++) {
    // WatchRecon's price filter drops posts with no title price, so those need an unfiltered read.
    const priceParams: Record<string, number> = opts.unpricedOnly ? {} : { price_start: opts.priceMin ?? PRICE_MIN, price_end: opts.priceMax ?? 30000 };
    const page = await getPage({ query, last_days: opts.days, ...priceParams, current_page: p });
    const { full } = page;
    const items = opts.unpricedOnly ? page.items.filter((i) => !i.price) : page.items;
    out.push(...items.filter((i) => !NOT_WATCH.test(i.title)));
    if (!full) break;
  }
  return out;
}

export function parse(html: string): WrListing[] {
  return html
    .split('class="galleryItemContainer med"')
    .slice(1)
    .map((b) => {
      const price = parseFloat(((b.match(/class="priceInfo">([^<]*)/) || [])[1] || "").replace(/[^\d.]/g, "")) || 0;
      const title = unesc(((b.match(/class="listingLink" (?:title|data-original-title)="([^"]*)"/) || [])[1] || "").trim());
      const url = (b.match(/class="subjectInfo">\s*<a href="([^"]+)"/) || [])[1] || "";
      const user = decodeURIComponent((b.match(/user_name=([^&"]+)/) || [])[1] || "");
      const when = ((b.match(/class="postDateInfo">([^<]*)/) || [])[1] || "").trim();
      const m = url.match(/reddit\.com\/r\/(watchexchange|watch_swap)\/comments\/([a-z0-9]+)/i);
      const brandSlug = decodeURIComponent((b.match(/[?&]brand=([^&"]+)/) || [])[1] || "");
      const img = unesc((b.match(/<img[^>]+src="(image\.php[^"]+)"/) || [])[1] || "");
      return {
        postId: m ? m[2] : "",
        sub: (m && m[1].toLowerCase() === "watch_swap" ? "watch_swap" : "Watchexchange") as WrListing["sub"],
        title, price, url, user, when,
        sold: /\(Sold\)/i.test(b),
        brand: brandSlug.replace(/(^|[\s-])\w/g, (c) => c.toUpperCase()),
        imageUrl: img ? BASE + img : undefined,
      };
    })
    .filter((x) => x.title && x.postId);
}

/** WatchRecon dates are "N mins/hours/days ago" or "Oct  9, 2026". */
export function parseWhen(when: string, now = Date.now()): number {
  const rel = when.match(/(\d+)\s*(min|hour|day)/i);
  if (rel) {
    const n = Number(rel[1]);
    const unit = rel[2].toLowerCase();
    return now - n * (unit === "min" ? 60_000 : unit === "hour" ? 3_600_000 : DAY_MS);
  }
  const t = Date.parse(when.replace(/\s+/g, " "));
  return Number.isFinite(t) ? t : now;
}

export function refOf(t: string): string | null {
  const m = t.match(/\b(\d{3}\.\d{2}\.\d{2}\.\d{2}\.\d{2}\.\d{3}|\d{4}\.\d{2}|\d{3}\.\d{4}|\d{3}\.\d{3}|\d{4}-\d{4}|[A-Z]{1,3}\d{3,5}[A-Z]{0,3}\d?|\d{5}[A-Z]{0,2}|W[A-Z]{3}\d{4}|L\d\.\d{3}|SBG[A-Z]\d{3}|SPB\d{3}|SARX?\d{3}|H\d{8}|M\d{3}\.\d{3})\b/i);
  if (!m) return null;
  const r = m[1].toUpperCase();
  return /^(19|20)\d\d$/.test(r) ? null : r;
}

/** A brand slug ("audemars-piguet") appears in a title ("Audemars Piguet Royal Oak 15210"). */
/** Asks for one comparable set: count, median, cheapest quarter, and asks of posts marked sold. */
interface AskStats {
  n: number;
  med: number;
  low: number;
  soldN: number;
  soldMed?: number;
}

/** Never worn. These asks run well above what a used one sells for, so only another new one is compared with them. */
const UNWORN = /\bbrand[- ]new\b|\bbnib\b|\bunworn\b|\bnew in box\b|\bstickered\b|\bnever worn\b|^\W*(?:\[[^\]]*\]\s*)*(?:20\d\d\s+)?new\b(?!\s+(?:price|to me|year))/i;
export const unlikeCondition = (title: string, other: string) => UNWORN.test(other) && !UNWORN.test(title);

const at = (sorted: number[], q: number) => sorted[Math.floor((sorted.length - 1) * q)];

function askStats(asks: { price: number; sold: boolean }[]): AskStats | null {
  const prices = asks.map((a) => a.price).sort((a, b) => a - b);
  if (prices.length < 4) return null;
  const sold = asks.filter((a) => a.sold).map((a) => a.price).sort((a, b) => a - b);
  const med = at(prices, 0.5);
  return {
    n: prices.length,
    med,
    low: prices.length >= QUARTILE_MIN_ASKS ? at(prices, 0.25) : Math.round(med * SMALL_SAMPLE_RATIO),
    soldN: sold.length,
    soldMed: sold.length ? at(sold, 0.5) : undefined,
  };
}

/**
 * Conservative likely sale price, and how it was found: sold posts when there are enough,
 * else the lower of the cheapest quarter of asks and 90% of the median ask (bunched asks
 * put the cheapest quarter close to the median, and watches still sell under ask).
 */
function likelySale(st: AskStats): { sale: number; how: string } {
  if (st.soldN >= 3 && st.soldMed !== undefined) return { sale: Math.min(st.soldMed, st.med), how: `median of ${st.soldN} sold` };
  const ninety = Math.round(st.med * SMALL_SAMPLE_RATIO);
  return st.low < ninety ? { sale: st.low, how: "cheapest quarter of asks" } : { sale: ninety, how: "90% of median ask" };
}

function titleHasBrand(title: string, slug: string): boolean {
  const norm = (x: string) => ` ${x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  return slug !== "" && norm(title).includes(norm(slug.replace(/-/g, " ")));
}

/**
 * Other sellers' asks for a reference (all time), from the same brand only: reference
 * numbers collide across brands (Rolex 15210 vs Audemars Piguet 15210). Raw asks (with
 * WatchRecon's sold flag) are cached 24h per reference; brand/seller filtering is per listing.
 */
type Ask = [price: number, user: string, brand: string, sold: boolean, unworn: boolean];
async function asksFor(ref: string): Promise<Ask[]> {
  const key = `wr:comp4:${ref}`;
  let asks = await cacheGet<Ask[]>(key);
  if (!asks) {
    // Digit boundaries so 15210 doesn't match 115210; letters may prefix (M79360N vs 79360N). A "$15000" price isn't a reference.
    const re = new RegExp(`(?<![0-9$])${ref.replace(/[.]/g, "\\.?").replace(/-/g, "-?")}(?![0-9])`, "i");
    asks = [];
    for (let p = 1; p <= 3; p++) {
      const { items, full } = await getPage({ query: ref, last_days: 0, price_start: PRICE_MIN, price_end: 30000, current_page: p });
      for (const i of items) if (i.price && re.test(i.title) && !NOT_WATCH.test(i.title)) asks.push([i.price, i.user, i.brand.toLowerCase(), i.sold, UNWORN.test(i.title)]);
      if (!full) break;
      await sleep(400);
    }
    await redis().set(key, asks, { ex: DAY_MS / 1000 });
  }
  return asks;
}

async function compFor(ref: string, seller: string, title: string): Promise<AskStats | null> {
  const asks = await once(`asks:${ref}`, () => asksFor(ref));
  // One ask per seller (their newest), so somebody reposting the same watch counts once.
  const seen = new Set([seller]);
  const others = asks.filter(([, user, , , unworn]) => !(unworn && !UNWORN.test(title)) && !seen.has(user) && seen.add(user));
  const brands = [...new Set(others.map(([, , b]) => b))];
  let pool = others.filter(([, , b]) => titleHasBrand(title, b));
  if (pool.length === 0) {
    // Title doesn't name a brand WatchRecon knows: only trust a comp that's essentially one brand.
    const top = brands.map((b) => others.filter(([, , x]) => x === b)).sort((a, b2) => b2.length - a.length)[0] ?? [];
    pool = top.length >= 0.8 * others.length ? top : [];
  }
  return askStats(pool.map(([price, , , sold]) => ({ price, sold: Boolean(sold) })));
}

/** Words that describe a watch without saying which model it is. */
const NAME_NOISE = new Set(
  ("wts wtt full set kit box papers mint excellent condition great good like new bnib lnib unworn worn with and the for of in on by at from to price drop reduced shipped obo firm only " +
  "watch watches wristwatch wristwatches timepiece mens men's men man ladies women's womens lady unisex automatic auto manual hand wind winding winder handwound mechanical quartz solar analog swiss made japan japanese jp " +
  "conus usa us eu card warranty dial serviced service fresh extra strap straps bracelet band links link rare discontinued limited edition le used pre owned preowned working running runs near exc condition rank tested authentic genuine original beautiful super " +
  "blue black white silver green grey gray red gold golden-tone orange yellow brown cream champagne salmon pink purple navy ivory beige two tone steel stainless ss titanium ceramic leather rubber nato sapphire crystal glass " +
  "date day diver diver's divers dive diving water resistant round roman numeral arabic seconds second small sub-seconds size case power reserve jewel jewels chronograph chrono professional pro classic modern vintage display back tracking free shipping certified gorgeous missing contemporary textured pattern special indicator bez model brand only plus total multiband radio controlled sized atmos will end soon please buy " +
  "ref reference series mark mk ii iii iv vi version boutique express worldwide international best ever extremely fully proof tax covered dated sold only its this that was " +
  "january february march april june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec automatik").split(" ")
);
/** Line names that cover watches selling for very different prices. On their own they don't say which one it is. */
const BROAD = new Set("constellation seamaster speedmaster geneve genève deville ville carrera aquaracer link formula conquest hydroconquest master flagship presage prospex spirit oyster prince jazzmaster khaki riviera speedtimer sub gs seiko big crown pointer sea wolf no fc".split(" "));
/** Special versions, which sell for more than the regular one. */
const SPECIAL = /\blimited\b|\bedition\b|\banniversary\b|\bexclusive\b|\bcollab/i;
/** Mixed letters and digits that name a model (C63, F77, BB58, 750T, 556i). Any other mix is a stock or calibre code. */
const MODEL_CODE = /^(?:[cf]\d{1,2}|bb\d\d|\d{3,4}t|\d{3}i)$/;
/** Year a watch was made, not a model: 1968, 2024. Leaves TAG Heuer 2000 and Tudor 1926 alone. */
const YEAR = /\b(?:19[4-9]\d|200[1-9]|20[1-3]\d)s?\b/g;
/** Up to this many model words are compared, and all of them have to match. */
const MODEL_WORDS = 3;
/** When the dearest quarter of asks starts this many times above the cheapest quarter, they aren't one watch. */
const MAX_SPREAD = 1.8;

const words = (t: string) => t.toLowerCase().replace(/&/g, " ").split(/[^\p{L}\d]+/u).filter(Boolean);

/**
 * The brand and the words that name the model, e.g. nomos + "club campus", tag heuer + "2000".
 * Colours, specs, years and reference numbers are left out. No model words means the title
 * doesn't say which watch it is, so nothing can be compared with it.
 */
export function modelWords(title: string): { brand: string[]; model: string[] } {
  let t = title.toLowerCase().replace(/\[[^\]]*\]|\([^)]*\)|\$[\d,.]+k?/g, " ");
  for (const r of rawRefs(title)) t = t.replaceAll(r, " ");
  t = t.replace(YEAR, " ").replace(/\b\d{2}(?:\.\d)?\s?mm\b/g, " ");
  const known = brandIn(title);
  const all = words(t);
  const brand = known ? words(known) : all.slice(0, 1);
  const isCode = (w: string) => /\d/.test(w) && !/^\d{3,4}$/.test(w) && !MODEL_CODE.test(w);
  const model = [...new Set(all)].filter((w) => w.length > 1 && !brand.includes(w) && !NAME_NOISE.has(w) && !isCode(w));
  return { brand, model: model.length < 3 && model.every((w) => BROAD.has(w)) ? [] : model.slice(0, MODEL_WORDS) };
}

/** Another listing is the same model: same brand, every model word, same line and variant, and same size when both say. */
export function sameModel(title: string, other: string): boolean {
  const { brand, model } = modelWords(title);
  if (!model.length || variantSig(title) !== variantSig(other) || !sameLine(title, other)) return false;
  const a = caseSizeOf(title);
  const b = caseSizeOf(other);
  if (a !== undefined && b !== undefined && Math.abs(a - b) > 1) return false;
  if (SPECIAL.test(other) && !SPECIAL.test(title)) return false;
  const have = new Set(words(other));
  return [...brand, ...model].every((w) => have.has(w));
}

/** Asks too far apart to be one watch, e.g. every Seamaster ever made. */
export function mixedPrices(prices: number[]): boolean {
  const s = [...prices].sort((a, b) => a - b);
  return s.length > 0 && at(s, 0.75) > MAX_SPREAD * at(s, 0.25);
}

/**
 * Asks for the same model from other sellers, for watches with no usable reference. Nothing when
 * the title doesn't name a model or the asks are too far apart to mean anything. Cached 24h.
 */
async function compByName(l: WrListing): Promise<AskStats | null> {
  const { brand, model } = modelWords(l.title);
  if (!model.length) return null;
  const key = `wr:ncomp7:${[...brand, ...model].join("-")}:${caseSizeOf(l.title) ?? ""}:${refLine(refOf(l.title)) ?? ""}:${variantSig(l.title)}${UNWORN.test(l.title) ? ":new" : ""}`;
  return once(key, () => sameModelAsks(l, key, [...brand, ...model].join(" ")));
}

async function sameModelAsks(l: WrListing, key: string, query: string): Promise<AskStats | null> {
  const cached = await cacheGet<AskStats | "none">(key);
  if (cached) return cached === "none" ? null : cached;

  const items = await get({ query, last_days: 0, price_start: PRICE_MIN, price_end: 30000 });
  // One ask per seller (their newest), so somebody reposting the same watch counts once.
  const bySeller = new Map<string, { price: number; sold: boolean }>();
  for (const i of items) {
    if (!i.price || i.user === l.user || bySeller.has(i.user) || NOT_WATCH.test(i.title) || unlikeCondition(l.title, i.title)) continue;
    if (sameModel(l.title, i.title)) bySeller.set(i.user, { price: i.price, sold: i.sold });
  }
  const asks = [...bySeller.values()];
  const comp = mixedPrices(asks.map((a) => a.price)) ? null : askStats(asks);
  await redis().set(key, comp ?? "none", { ex: DAY_MS / 1000 });
  return comp;
}

/** Letter prefix of a reference, which names the line on brands like TAG (WAP = Aquaracer quartz, WV = Carrera 3-hand, CV = Carrera chrono). */
export function refLine(ref: string | null): string | null {
  return ref?.match(/^[A-Z]+(?=\d)/)?.[0] ?? null;
}

/** Similar-title comps can't mix lines: a WAF1112 quartz Aquaracer isn't priced like a WAY2010 automatic. */
export function sameLine(title: string, other: string): boolean {
  const a = refLine(refOf(title));
  const b = refLine(refOf(other));
  return !a || !b || a === b;
}

function titleKey(t: string): Set<string> {
  return new Set(
    t.toLowerCase()
      .replace(/\$[\d,.]+k?|price drop|reduced|obo|shipped|firm|\[[^\]]*\]/g, " ")
      .split(/[^a-z0-9.]+/)
      .filter((w) => w.length > 2)
  );
}

/** One key per seller + watch, so reposts of the same watch collapse together. */
function watchKey(l: WrListing): string {
  return `${l.user}:${refOf(l.title) ?? [...titleKey(l.title)].sort().join("-").slice(0, 60)}`;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter || 1);
}

export interface SellerHistory {
  /** Earliest post of this same watch by this seller (repost-proof listing age). */
  firstPostedAt: number;
  reposts: number;
  firstPrice: number;
  /** Earliest post of anything by this seller — a rough account-age signal. */
  sellerSince: number;
  /** Capped at 200 (four WatchRecon pages); 200 means "200+". */
  totalPosts: number;
  soldBefore: boolean;
}

/** Seller's full WatchRecon history, grouped to this watch by reference / title overlap. Cached 6h. */
async function historyFor(l: WrListing): Promise<SellerHistory> {
  const key = `wr:hist:${l.user}:${l.postId}`;
  const cached = await redis().get<SellerHistory>(key);
  if (cached) return cached;

  // Busy dealers have hundreds of posts; page back far enough to find this watch's first post.
  const items: WrListing[] = [];
  for (let p = 1; p <= 4; p++) {
    const { items: page, full } = await getPage({ user_name: l.user, last_days: 0, include_duplicate: 1, current_page: p });
    items.push(...page);
    if (!full) break;
    await sleep(400);
  }
  const now = Date.now();
  const ref = refOf(l.title);
  const tk = titleKey(l.title);
  const same = items.filter((i) => (ref && refOf(i.title) === ref) || jaccard(tk, titleKey(i.title)) >= 0.6);
  const times = same.map((i) => parseWhen(i.when, now));
  const all = items.map((i) => parseWhen(i.when, now));
  const oldest = same.length ? same[times.indexOf(Math.min(...times))] : l;
  const h: SellerHistory = {
    firstPostedAt: times.length ? Math.min(...times) : parseWhen(l.when, now),
    reposts: Math.max(0, new Set(same.map((i) => i.postId)).size - 1),
    firstPrice: oldest.price || l.price,
    sellerSince: all.length ? Math.min(...all) : now,
    totalPosts: new Set(items.map((i) => i.postId)).size,
    soldBefore: items.some((i) => i.sold),
  };
  await redis().set(key, h, { ex: 6 * 3600 });
  return h;
}

const netAt = (resale: number, buy: number) => Math.round(SALE_KEEP * resale - SALE_COST - buy);

/** Popular microbrands: get their own tab, smaller profit targets, same-model comps. */
const MICRO = /\b(traska|kuoe|maen|lorier|baltic|farer|furlan marri|serica|halios|nivada|monta|kurono|underd0g|underdog|\bbrew\b|nodus|christopher ward|formex|beaubleu|unimatic|vaer|yema|zodiac|doxa|squale|oak (?:&|and) oscar|autodromo|mk ?ii|raven|anordain|echo.?neutra|straton|boldr|dan henry|marloe|aera|axios|wolbrook|feynman|isotope|ming|sternglas|delma|seestern|san martin|sea-?gull|ixdao|merkur|steeldive|nautage|revelot|imperial|aerotec|henry archer|jack mason|bamford|erebus|cl[eé]mence|beaucroft|lum-?tec|vostok|pagani design|addiesdive|proxima|hruodland|tisell|elliot brown|spinnaker|boschett)\b/i;
/** Profit target for a microbrand lowball (smaller watches, smaller margins). */
const MICRO_TARGET_NET = 200;
const MICRO_MAX_RATIO = 0.9;
/** Cheap flips: under CHEAP_MAX_PRICE, at least this profit at asking, or an offer that nets CHEAP_TARGET_NET. */
const CHEAP_MIN_NET = 150;
const CHEAP_TARGET_NET = 250;
const CHEAP_MIN_DAYS = 14;
const CHEAP_MIN_OFFER_RATIO = 0.65;

/**
 * Old / tired pieces that sit unsold: unserviced vintage, "as is", untested, rough.
 * eBay gets the strict version (no vintage at all); Reddit sellers usually service
 * vintage, so there only the condition words apply.
 */
const ROUGH = /\bas[- ]is\b|untested|not tested|not running|non[- ]?working|needs? (?:service|repair|work|cleaning|battery)|no maintenance|for repair|project watch|restoration|heavy wear|heavily worn|scratched|dented|cracked crystal|dirty|tarnish|\bpatina\b.*\b(?:dial|hands)\b.*\bdamage/i;
const EBAY_VINTAGE = /\bvintage\b|\bantique\b|\bestate\b|\b19[0-8]\ds?\b|\bpocket watch\b|\bmanual wind(?:ing)?\b.*\b19|\b(?:ladies|lady|lady's|women'?s|womens|ladymatic|boys?)\b|\b(?:2[0-9]|3[0-3])(?:\.\d)?\s?mm\b|tuning fork|\bgold[- ]?(?:tone|plated|filled)\b|\bgp\b|\bdial (?:&|and) hands\b|\bhands (?:&|and) dial\b|\bdial only\b|\bjunk\b|\bwatch king\b/i;

/** Plated gold (gold-tone, gold-filled, cap gold, vermeil): the plating wears and these resell far under comps. */
const PLATED = /\bgold[- ]?(?:tone|plated?|filled|fill|capped)\b|\bcap[- ]?gold\b|\bvermeil\b|\b(?:s?gp|rgp|gf|agf)\b|\b(?:10|14|18)k? gold (?:plated|filled)\b/i;
/** eBay quartz: comps come mostly from automatic asks, so these looked far cheaper than they resell. */
const EBAY_QUARTZ = /\bquartz\b|\bqz\b/i;

/** A spare crystal, sold by the watches it fits: "Seiko LM Special Cut Glass 5216-6020 Unused 187 Watch". */
const SPARE_GLASS = /\bcut glass\b.*\bunused\b/i;

/** Listings the scanner never keeps, by title. Also used to prune deals stored before a rule was added. */
export function excludedListing(source: string, title: string): boolean {
  if (NOT_WATCH.test(title) || SPARE_GLASS.test(title) || ROUGH.test(title) || PLATED.test(title)) return true;
  return source === "ebay" && (EBAY_VINTAGE.test(title) || EBAY_QUARTZ.test(title));
}

/** Defects in an eBay seller's condition notes that put a watch well under its comps. */
const EBAY_DEFECT = /\bcorro\w*|\brust(?:y|ed)?\b|\bchip(?:ped|s)?\b|\bcrack(?:ed|s)?\b|\bnot (?:working|running)\b|\bdoes(?:n'?t| not) (?:work|run)\b|\bstopped\b|\bneeds? (?:a )?(?:service|repair|overhaul)\b|\boverhaul (?:is )?(?:required|needed|necessary)\b|\bstains?\b|\bstained\b|\bpeel\w*|\bwater damage\b|\bjunk\b|\bfor parts\b|\brank\s*(?:c|bc|d)\b|\b(?:c|bc|d)\s*rank\b/gi;
const NEGATED = /\b(?:no|without|free of|not|never|zero)\b[\w\s,/-]{0,14}$/i;

/** First reason an eBay listing's item specifics or condition notes rule it out, or null. */
export function ebayDetailProblem(det: EbayItemDetails): string | null {
  const aspect = (name: string) => det.aspects.find((a) => a.toLowerCase().startsWith(name.toLowerCase() + ":"))?.slice(name.length + 1).trim() ?? "";
  const movement = aspect("Movement");
  if (/quartz|battery/i.test(movement) && !/automatic|mechanical|manual|self-?wind/i.test(movement)) return `${movement} movement`;
  if (/women|ladies|girls|boys|kids/i.test(aspect("Department"))) return `${aspect("Department")} watch`;
  const mm = parseFloat(aspect("Case Size"));
  if (mm >= 20 && mm < 34) return `${mm}mm case`;
  if (/gold[- ]?(?:plated|tone|filled)|vermeil/i.test(`${aspect("Case Material")} ${aspect("Band Material")}`)) return "plated gold";
  return ebayDefect(det);
}

/** The first defect in an eBay listing's condition notes or description, or null. */
export function ebayDefect(det: EbayItemDetails): string | null {
  const notes = `${det.conditionDescription ?? ""} ${det.description}`;
  for (const m of notes.matchAll(EBAY_DEFECT)) {
    if (!NEGATED.test(notes.slice(Math.max(0, (m.index ?? 0) - 24), m.index))) return `condition notes say "${m[0]}"`;
  }
  return null;
}

/** Case size from eBay item specifics, e.g. "Case Size: 38 mm". */
function ebayCaseMm(det: EbayItemDetails | null): number | undefined {
  const v = parseFloat(det?.aspects.find((a) => /^case size:/i.test(a))?.split(":")[1] ?? "");
  return v >= 20 && v <= 50 ? v : undefined;
}

/** ask: median of other sellers' asks (is it priced under the market?); resale: conservative likely sale (profit math). */
type Comp = { ask: number; resale: number; basis: string; compCount: number; byName: boolean };

/** Your saved sales first, then other asks for the reference, then (when allowed) the same model by name, then the model table. Vintage comps get a haircut. */
export async function compOf(title: string, seller: string, allowName: boolean, price?: number): Promise<Comp | null> {
  const c = await rawCompOf(title, seller, allowName, price);
  if (!c || !VINTAGE.test(title) || c.basis.startsWith("your saved sales")) return c;
  const cut = (v: number) => Math.round(v * VINTAGE_HAIRCUT);
  return { ...c, ask: cut(c.ask), resale: cut(c.resale), basis: `${c.basis}, vintage −${Math.round((1 - VINTAGE_HAIRCUT) * 100)}%` };
}

function fromStats(st: AskStats, what: string, byName: boolean): Comp {
  const { sale, how } = likelySale(st);
  return { ask: st.med, resale: sale, basis: `${what}: sells ~$${sale} (${how}), median ask $${st.med}, ${st.n} asks`, compCount: st.n, byName };
}

/** Your saved sold prices, reloaded every 10 minutes at most. */
let saved: { at: number; comps: Promise<Record<string, SavedComp>> } | null = null;
function savedComps(): Promise<Record<string, SavedComp>> {
  if (!saved || Date.now() - saved.at > 10 * 60_000) {
    saved = { at: Date.now(), comps: compsLoadAll<SavedComp>().catch(() => ({})) };
  }
  return saved.comps;
}

/** Real sales beat asking prices, once there are a few of them. */
async function soldCompOf(title: string, price?: number): Promise<Comp | null> {
  const d = { brand: "", model: "", title, price };
  const c = findComp(d, await savedComps());
  if (!c?.key.startsWith("ref:")) return null;
  const sold = provenPrice(upgradeComp(c), "chrono24");
  if (!sold) return null;
  const { median, n } = sold;
  return { ask: median, resale: median, basis: `your saved sales: sells ~$${median} (median of ${n} sold)${matchedByName(d, c) ? ", matched by name" : ""}`, compCount: n, byName: false };
}

async function rawCompOf(title: string, seller: string, allowName: boolean, price?: number): Promise<Comp | null> {
  const sold = await soldCompOf(title, price);
  if (sold) return sold;
  const ref = refOf(title) ?? refTokens(title)[0]?.toUpperCase();
  if (ref) {
    const c = await compFor(ref, seller, title);
    if (c) return fromStats(c, ref, false);
  }
  // Today's asks for the same model beat the table, whose values go out of date.
  if (allowName) {
    const c = await compByName({ title, user: seller } as WrListing);
    if (c) return fromStats(c, "same model", true);
  }
  const m = MODEL_COMPS.find(([re]) => re.test(title));
  // Table values are typical asks; what these sell for is a bit lower.
  return m ? { ask: m[1], resale: Math.round(m[1] * SMALL_SAMPLE_RATIO), basis: "model table", compCount: 0, byName: false } : null;
}

interface Verdict {
  kind: NonNullable<Deal["kind"]>;
  /** Conservative likely sale price (sold posts, else the cheapest quarter of asks). */
  sale: number;
  net: number;
  maxOffer: number;
  score: number;
}

/**
 * Decide what (if anything) a priced, comped listing is good for.
 * daysUp is null when the age is unknown (then lowball kinds are skipped).
 */
function judge(price: number, comp: Comp, title: string, daysUp: number | null, opts: ScanOptions, flagged: boolean): Verdict | null {
  const { ask, resale, byName } = comp;
  // ratio compares to the median ask (is this priced under the market?); profit uses the conservative sale price.
  const sale = resale;
  const net = netAt(sale, price);
  const maxOffer = Math.round(SALE_KEEP * sale - SALE_COST - LOWBALL_TARGET_NET);
  const microOffer = Math.round(SALE_KEEP * sale - SALE_COST - MICRO_TARGET_NET);
  const ratio = price / ask;
  const cap = (s: number) => Math.max(0, Math.min(flagged ? 65 : 100, Math.round(s) - (flagged ? 15 : 0)));
  const aged = daysUp !== null && daysUp >= LOWBALL_MIN_DAYS;

  // Similar-title comps are good enough to spot a fair price, not to bank a big flip on.
  if (!byName && net >= opts.minNet) return { kind: "fresh", sale, net, maxOffer, score: cap(60 + net / 25) };
  if (!byName && aged && maxOffer < price && maxOffer >= LOWBALL_MIN_OFFER_RATIO * price) {
    return { kind: "lowball", sale, net, maxOffer, score: cap(50 + ((maxOffer / price - LOWBALL_MIN_OFFER_RATIO) / (1 - LOWBALL_MIN_OFFER_RATIO)) * 35) };
  }
  if (MICRO.test(title)) {
    // Already under market: the ask is the deal, so no "offer up to" (it can be at or below zero on cheap pieces).
    if (ratio <= MICRO_MAX_RATIO) return { kind: "micro", sale, net, maxOffer: 0, score: cap(60 + (1 - ratio - (1 - MICRO_MAX_RATIO)) * 200) };
    if (aged && microOffer < price && microOffer >= 0.7 * price) {
      return { kind: "micro", sale, net, maxOffer: microOffer, score: cap(50 + ((microOffer / price - 0.7) / 0.3) * 30) };
    }
  }
  if (price <= opts.cheapMax) {
    // Small flips (your Beaubleu/Feynman range): $150+ at asking, or an offer on a stale listing that nets $250.
    // Similar-title comps are looser, so they must also show a real gap.
    const cheapOffer = Math.round(SALE_KEEP * sale - SALE_COST - CHEAP_TARGET_NET);
    if (net >= CHEAP_MIN_NET && (!byName || ratio <= 0.85)) return { kind: "cheap", sale, net, maxOffer: 0, score: cap(60 + net / 10) };
    if (daysUp !== null && daysUp >= CHEAP_MIN_DAYS && cheapOffer < price && cheapOffer >= CHEAP_MIN_OFFER_RATIO * price) {
      return { kind: "cheap", sale, net, maxOffer: cheapOffer, score: cap(50 + ((cheapOffer / price - CHEAP_MIN_OFFER_RATIO) / (1 - CHEAP_MIN_OFFER_RATIO)) * 35) };
    }
  }
  // Dearer than a cheap flip, priced by the same model's asks: a lead worth checking when it is well under them.
  if (byName && price > opts.cheapMax && price <= opts.collectionMax && net >= opts.minNet && ratio <= 0.85) return { kind: "fresh", sale, net, maxOffer: 0, score: cap(60 + net / 25) };
  if (price <= opts.collectionMax && ratio <= COLLECTION_MAX_RATIO && isSmall(title) && !OWNED.test(title)) {
    return { kind: "collection", sale, net, maxOffer, score: cap(60 + (1 - ratio - (1 - COLLECTION_MAX_RATIO)) * 200) };
  }
  return null;
}

/**
 * Price the card compares against: what others ask for collection/micro picks (is it a fair
 * price?), the likely sale price for flips (what you'd actually get reselling).
 */
function shownPrice(v: Verdict, comp: Comp): number {
  return v.kind === "collection" || v.kind === "micro" ? comp.ask : v.sale;
}

/** Profit shown on the card: at asking, or the target an offer is sized to hit. */
function profitOf(v: Verdict): number {
  if (v.kind === "lowball") return LOWBALL_TARGET_NET;
  if (v.kind === "cheap" && v.maxOffer > 0) return CHEAP_TARGET_NET;
  if (v.kind === "micro" && v.maxOffer > 0) return MICRO_TARGET_NET;
  return v.net;
}

function ageTierOf(days: number): Deal["ageTier"] {
  return days >= 90 ? "ancient" : days >= LOWBALL_MIN_DAYS ? "stale" : days >= 13 ? "aging" : "fresh";
}

export interface ScanOptions {
  /** Look-back for listings (days). Reposts bump old watches into this window. */
  days: number;
  /** Fresh-deal profit floor at full ask. */
  minNet: number;
  /** Stop starting new work at this timestamp (serverless time budget). */
  deadline: number;
  /** MAX_PURCHASE_PRICE; Infinity = no budget. Over-budget deals are flagged, not dropped. */
  maxPrice: number;
  /** COLLECTION_MAX_PRICE: ceiling for personal-collection picks. */
  collectionMax: number;
  /** CHEAP_MAX_PRICE: ceiling for the cheap-flips tab. */
  cheapMax: number;
  /**
   * Which WatchRecon pages to read: "rotate" (default, serverless) = newest pages plus a rotating
   * chunk of older ones; "newest" = just the newest few; "all" = the whole window in one run.
   */
  sweep?: "rotate" | "newest" | "all";
}

export interface ScanResult {
  fetched: number;
  evaluated: number;
  deals: Deal[];
  /** Deal ids whose watch now shows as sold — remove them from the dashboard. */
  soldIds: string[];
  /** Deal ids re-checked this run that no longer qualify (rules changed, price went up…) — remove them. */
  droppedIds: string[];
  outOfTime: boolean;
}

/** Posts without a title price checked per run (each costs one archive request). */
const PRICELESS_PER_RUN = 30;

/**
 * About one post in eight has no price in its title — single watches priced in the comments and
 * most multi-watch "collection" posts — so WatchRecon shows no price and the main pass skips them.
 * Read the newest pages without a price filter and price those posts from the seller's comment.
 * Multi-watch posts become one listing per watch.
 */
async function pricelessListings(opts: ScanOptions): Promise<WrListing[]> {
  const raw: WrListing[] = [];
  for (const src of SOURCES) {
    for (let n = 1; n <= QUICK_PAGES; n++) {
      const page = await getPage({ last_days: opts.days, current_page: n }, [src]).catch(() => null);
      if (!page) break;
      raw.push(...page.items.filter((l) => !l.price && !l.sold && !excludedListing("reddit", l.title) && !ACCOUNT_BLOCKLIST.test(l.user)));
      if (!page.full) break;
    }
  }
  const out: WrListing[] = [];
  let fetched = 0;
  let failed = 0;
  for (const l of raw) {
    if (Date.now() > opts.deadline) break;
    const key = `wr:items:${l.postId}`;
    let items = await redis().get<PostItem[] | "pending" | "sold">(key);
    if (items === null && fetched < PRICELESS_PER_RUN && failed < ARCHIVE_GIVE_UP) {
      fetched++;
      const info = await fetchPostInfo(l.postId, l.user, l.title).catch(() => null);
      if (!info) {
        failed++;
        continue;
      }
      failed = 0;
      items = info.sold ? "sold" : info.items ?? "pending";
      // The archive lags a few minutes behind Reddit: retry a missing description soon.
      await redis().set(key, items, { ex: items === "pending" ? 20 * 60 : 24 * 3600 });
    }
    if (!Array.isArray(items)) continue;
    items.forEach((it, i) => {
      const multi = items.length > 1;
      out.push({ ...l, postId: multi ? `${l.postId}_${i}` : l.postId, title: multi ? it.name : l.title, price: it.price, postTitle: multi ? l.title : undefined });
    });
  }
  return out;
}

/** Posts with nothing to compare against are kept this long; after that the good ones have sold. */
export const UNPRICED_DAYS = 4;

/** Smaller brands WatchRecon and the main brand list don't name. */
const SMALL_BRANDS = /\b(?:brew|wren|zelos|tisell|accutron|islander|smiths|heuer|corum|phoibos|revelot|erebus|heron|le jour|xeric|draken|wise|baltany|poljot|sturmanskie|relax|mmi|bamford?|trilobe|inklings|radcliffe|cw the twelve|enicar|gruen|elgin|waltham|benrus|vulcain|technos|ricoh|nethuns|helm|ocean crawler|second hour|aquastar|marathon|cwc|hanhart|archimede|steinhart|gigandet|wakmann|tockr|weiss|shinola|venezianico|spinnaker|boldr|citadel|sheffield)\b/i;
/** Boxes, winders and jewellery that carry a watch brand's name. */
const NOT_A_WATCH_ITEM = /\b(?:watch (?:box|case|roll|winder|stand)|bangle|cufflinks?|necklace|wallet)\b/i;

/** A recent, affordable post from a known brand is worth showing even when nothing prices it. */
function worthPricing(l: WrListing, opts: ScanOptions): boolean {
  // Straps and buckles, and titles that also say "$5k" (the price read is then part of a longer number or a deposit).
  if (/\b(?:strap|band|bracelet)\s*(?:\+|&|and|with)\s*(?:pin |deployant |tang )?buckle|\$\s?\d+(?:\.\d)?k\b/i.test(l.title)) return false;
  // Loose parts: "Datejust 41 Link", "Titanium Pin Buckle".
  if (/\b(?:links?|buckle|deployant(?: rubber)?|clasp|insert|caseback)\W*$/i.test(l.title.replace(/[-|~(]*\s*\$\s?[\d,.]+.*$/, "").trim())) return false;
  // The title names a much higher price than the one read, so the one read is wrong.
  if ([...l.title.matchAll(/\$\s?(\d[\d,]*)/g)].some((m) => Number(m[1].replace(/,/g, "")) > 1.5 * l.price)) return false;
  if (NOT_A_WATCH_ITEM.test(l.title)) return false;
  return l.price <= opts.collectionMax && (Boolean(brandIn(l.title) || l.brand) || MICRO.test(l.title) || SMALL_BRANDS.test(l.title)) && Date.now() - parseWhen(l.when, Date.now()) < UNPRICED_DAYS * DAY_MS;
}

/** A post with no comparison: no resale guess and no profit, just the watch, its price and its seller. */
function unpricedDeal(l: WrListing, id: string): Deal {
  const now = Date.now();
  const posted = parseWhen(l.when, now);
  const days = Math.max(0, Math.floor((now - posted) / DAY_MS));
  const ref = refOf(l.title);
  return {
    source: "reddit",
    id,
    title: l.postTitle ? `${l.title} — from multi-watch post “${l.postTitle}”` : l.title,
    url: l.url,
    price: l.price,
    brand: l.brand || (brandIn(l.title) ?? ""),
    imageUrl: l.imageUrl,
    model: ref ?? "",
    median: 0,
    discount: 0,
    score: 0,
    scoreModifier: 1,
    underDescribed: false,
    foundAt: now,
    createdAt: posted,
    refNumber: ref ?? undefined,
    estimatedNetProfit: 0,
    withinBudget: true,
    caseMm: caseSizeOf(l.title),
    daysListed: days,
    staleAfterDays: LOWBALL_MIN_DAYS,
    stale: false,
    ageTier: ageTierOf(days),
    firstSeenAt: now,
    lastConfirmedActiveAt: now,
    lastPostedAt: posted,
    kind: "unpriced",
    sub: l.sub,
    seller: l.user,
    uslUrl: `https://www.reddit.com/r/UniversalScammerList/wiki/database/${l.user.toLowerCase()}`,
  };
}

/**
 * Pull recent RWX + RWS posts, comp each one, and flag fresh flips, lowballs,
 * microbrand deals and collection picks. Each post is evaluated once per 12h.
 */
export async function scanWatchRecon(opts: ScanOptions): Promise<ScanResult> {
  const listings: WrListing[] = [];
  // r/Watchexchange posts ~250/day and each 50-listing page takes ~2s, so one run can't read
  // a whole window. Every run reads the newest pages (nothing new is missed) plus the next
  // chunk of older pages, resuming where the last run stopped; a few runs sweep the window.
  const pageCap = Math.min(MAX_PAGES, Math.ceil(opts.days * 6));
  const readPages = async (src: string, pages: number[]) => {
    let short = false;
    for (let i = 0; i < pages.length && !short; i += 3) {
      const batch = pages.slice(i, i + 3);
      const fetchPage = (n: number) => getPage({ last_days: opts.days, price_start: PRICE_MIN, price_end: PRICE_MAX, current_page: n }, [src]);
      // A failed fetch is retried once and never read as "end of list" (only a real short page is).
      const results = await Promise.all(batch.map((n) => fetchPage(n).catch(() => sleep(800).then(() => fetchPage(n)).catch(() => null))));
      results.forEach((r) => r && listings.push(...r.items));
      short = results.some((r) => r !== null && !r.full);
      await sleep(250);
    }
    return short;
  };
  const pageList = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
  // r/watch_swap first: it is small, so the busy r/Watchexchange can't starve it of time.
  for (const src of [...SOURCES].reverse()) {
    if (opts.sweep === "newest" || opts.sweep === "all") {
      await readPages(src, pageList(1, opts.sweep === "newest" ? QUICK_PAGES : pageCap));
      continue;
    }
    const newest = Array.from({ length: Math.min(NEWEST_PAGES, pageCap) }, (_, i) => i + 1);
    if (await readPages(src, newest)) continue; // the whole window fit in the newest pages
    const cursorKey = `wr:pages:${src}:${opts.days}`;
    const start = Math.max(NEWEST_PAGES + 1, Number(await redis().get<number>(cursorKey)) || NEWEST_PAGES + 1);
    const older = Array.from({ length: OLDER_PAGES_PER_RUN }, (_, i) => start + i).filter((n) => n <= pageCap);
    const reachedEnd = (await readPages(src, older)) || older.length < OLDER_PAGES_PER_RUN;
    await redis().set(cursorKey, reachedEnd ? NEWEST_PAGES + 1 : start + OLDER_PAGES_PER_RUN, { ex: 7 * 24 * 3600 });
  }

  listings.push(...(await pricelessListings(opts)));

  const deals: Deal[] = [];
  const soldIds: string[] = [];
  const judged: string[] = [];
  let evaluated = 0;
  let outOfTime = false;
  // WatchRecon lists newest first, so the first post per seller+watch is the live one.
  const seenWatches = new Set<string>();
  const done = await alreadyEvaluated("wr:eval9:", listings.map((l) => l.postId));

  for (const l of listings) {
    const wk = watchKey(l);
    if (seenWatches.has(wk)) continue;
    seenWatches.add(wk);
    // Deals are stored per seller+watch, so a repost replaces the old post's card.
    const dealId = wk.replace(/[^A-Za-z0-9_.-]/g, "_");
    if (l.sold) { soldIds.push(dealId); continue; }
    if (Date.now() > opts.deadline) { outOfTime = true; break; }
    if (!l.price || excludedListing("reddit", l.title) || ACCOUNT_BLOCKLIST.test(l.user)) continue;

    const evalKey = `wr:eval9:${l.postId}`;
    if (done.has(l.postId)) continue;
    evaluated++;
    judged.push(dealId);
    const allowName = MICRO.test(l.title) || l.price <= opts.collectionMax; // any brand up to the collection budget gets comps from the same model
    const comp = await compOf(l.title, l.user, allowName, l.price);
    await redis().set(evalKey, 1, { ex: 12 * 3600 });
    if (!comp) {
      if (worthPricing(l, opts)) deals.push(unpricedDeal(l, dealId));
      continue;
    }
    // Under 30% of comps is a part/accessory the filter missed, a typo, or a scam — never a real deal.
    if (l.price < 0.3 * comp.ask) continue;
    // Cheap pre-check (no history yet): could this be anything at all?
    if (!judge(l.price, comp, l.title, 9999, opts, false)) continue;

    const h = await historyFor(l);
    const daysUp = Math.floor((Date.now() - h.firstPostedAt) / DAY_MS);
    const sellerDays = Math.floor((Date.now() - h.sellerSince) / DAY_MS);
    const flags: string[] = [];
    if (l.price < SCAM_RATIO * comp.ask) flags.push(`${Math.round((1 - l.price / comp.ask) * 100)}% under comps — classic scam pattern, vet hard`);
    if (h.totalPosts <= 2 && sellerDays < 30) flags.push("New seller: little or no posting history");
    if (comp.basis === "model table") flags.push("Comp from model table, not live asks — confirm variant/size");
    const vintage = VINTAGE.test(l.title);

    // Vintage gets a caution note, not the flagged-score penalty: the haircut already priced it in.
    const v = judge(l.price, comp, l.title, daysUp, opts, flags.length > 0);
    if (vintage) flags.push("Vintage: Reddit asks run high — check eBay sold before offering");
    if (!v) continue;
    const ref = refOf(l.title);
    const now = Date.now();
    deals.push({
      source: "reddit",
      id: dealId,
      title: l.postTitle ? `${l.title} — from multi-watch post “${l.postTitle}”` : l.title,
      url: l.url,
      price: l.price,
      brand: l.brand || (l.title.split(/\s+/)[0] ?? ""),
      imageUrl: l.imageUrl,
      model: ref ?? "",
      median: shownPrice(v, comp),
      discount: Math.max(0, 1 - l.price / comp.ask),
      score: v.score,
      scoreModifier: 1,
      underDescribed: false,
      foundAt: now,
      createdAt: h.firstPostedAt,
      refNumber: ref ?? undefined,
      needsReview: comp.basis === "model table",
      estimatedNetProfit: profitOf(v),
      withinBudget: (v.kind === "lowball" ? v.maxOffer : l.price) <= (v.kind === "collection" ? opts.collectionMax : opts.maxPrice),
      caseMm: caseSizeOf(l.title),
      daysListed: daysUp,
      staleAfterDays: LOWBALL_MIN_DAYS,
      stale: daysUp >= LOWBALL_MIN_DAYS,
      ageTier: ageTierOf(daysUp),
      firstSeenAt: now,
      lastConfirmedActiveAt: now,
      lastPostedAt: parseWhen(l.when, now),
      kind: v.kind,
      sub: l.sub,
      seller: l.user,
      sellerSinceDays: sellerDays,
      sellerPosts: h.totalPosts,
      reposts: h.reposts,
      firstPrice: h.firstPrice,
      maxOffer: v.maxOffer,
      compBasis: comp.basis,
      compCount: comp.compCount,
      flags,
      uslUrl: `https://www.reddit.com/r/UniversalScammerList/wiki/database/${l.user.toLowerCase()}`,
    });
  }

  const kept = new Set(deals.map((d) => d.id));
  return { fetched: listings.length, evaluated, deals, soldIds, droppedIds: judged.filter((id) => !kept.has(id)), outOfTime };
}

/** eBay listings checked at the same time. */
const EBAY_AT_ONCE = 24;
/** This many failed lookups means the price source is down, so the rest wait for the next scan. */
const EBAY_MAX_FAILURES = 25;

/**
 * Score eBay listings with the same live comps and rules as Reddit (reference
 * comps from WatchRecon asks), after stricter junk filtering: no vintage, ladies or
 * under-34mm, quartz, plated gold, parts, rough or "as is" pieces, low-feedback
 * sellers, or parts-condition items.
 * Price includes shipping.
 */
export async function scanEbay(listings: RawListing[], opts: ScanOptions): Promise<{ evaluated: number; deals: Deal[]; droppedIds: string[]; outOfTime: boolean }> {
  const deals: Deal[] = [];
  let evaluated = 0;
  let outOfTime = false;
  const judgedEbay: string[] = [];
  const worth = listings.filter(
    (l) =>
      l.price && l.price >= PRICE_MIN &&
      !excludedListing("ebay", l.title) &&
      !/parts|not working/i.test(l.condition ?? "") &&
      (!l.leafCategoryIds?.length || l.leafCategoryIds.includes("31387")) &&
      (l.sellerFeedback ?? 0) >= 20 && (l.sellerPositivePct ?? 100) >= 97
  );
  const done = await ebayChecked(worth.map((l) => l.id));

  const check = async (l: RawListing): Promise<Deal | null> => {
    const price = l.price ?? 0;
    const seller = l.sellerName ?? "";
    const allowName = MICRO.test(l.title) || price <= opts.collectionMax; // any brand up to the collection budget gets comps from the same model
    const comp = await compOf(l.title, seller, allowName, price);
    if (!comp) return null;
    const total = price + (l.shippingCost ?? 0);
    if (total < 0.3 * comp.ask) return null;
    // Cheap pre-check, then read the listing itself: titles often leave out quartz, size and
    // condition, which is where most of the bad resale estimates came from.
    if (!judge(total, comp, l.title, 9999, opts, false)) return null;
    const det = await ebayDetailsCached(l.id);
    if (det && ebayDetailProblem(det)) return null;
    const caseMm = caseSizeOf(l.title) ?? ebayCaseMm(det);
    const title = caseMm && !caseSizeOf(l.title) ? `${l.title} ${caseMm}mm` : l.title;

    const daysUp = Math.max(0, Math.floor((Date.now() - l.createdAt) / DAY_MS));
    const flags: string[] = [];
    if (total < SCAM_RATIO * comp.ask) flags.push(`${Math.round((1 - total / comp.ask) * 100)}% under comps — check it's the real model, complete and genuine`);
    if (comp.basis === "model table") flags.push("Comp from model table, not live asks — confirm variant/size");
    if (l.shippingCost === undefined) flags.push("Shipping cost not shown — check before buying");
    if (!det) flags.push("Listing details unavailable — check movement, size and condition");

    const v = judge(total, comp, title, daysUp, opts, flags.length > 0);
    if (!v) return null;
    const ref = refOf(l.title);
    const now = Date.now();
    return {
      source: "ebay",
      id: l.id,
      title: l.title,
      url: l.url,
      price: total,
      brand: l.title.split(/\s+/)[0] ?? "",
      imageUrl: l.imageUrl,
      model: ref ?? "",
      median: shownPrice(v, comp),
      discount: Math.max(0, 1 - total / comp.ask),
      score: v.score,
      scoreModifier: 1,
      underDescribed: false,
      foundAt: now,
      createdAt: l.createdAt,
      refNumber: ref ?? undefined,
      condition: l.condition,
      needsReview: comp.basis === "model table",
      estimatedNetProfit: profitOf(v),
      withinBudget: (v.kind === "lowball" ? v.maxOffer : total) <= (v.kind === "collection" ? opts.collectionMax : opts.maxPrice),
      caseMm,
      daysListed: daysUp,
      staleAfterDays: LOWBALL_MIN_DAYS,
      stale: daysUp >= LOWBALL_MIN_DAYS,
      ageTier: ageTierOf(daysUp),
      firstSeenAt: now,
      lastConfirmedActiveAt: now,
      kind: v.kind,
      seller,
      sellerFeedback: l.sellerFeedback,
      sellerPositivePct: l.sellerPositivePct,
      shippingIncluded: l.shippingCost,
      detailsChecked: Boolean(det),
      country: l.country,
      maxOffer: v.maxOffer,
      compBasis: comp.basis,
      compCount: comp.compCount,
      flags,
    };
  };

  // Many at once, since nearly all the time goes on waiting for price lookups. Newest listings start first.
  const queue = worth.filter((l) => !done.has(l.id));
  let next = 0;
  let failures = 0;
  let lastError: unknown;
  await Promise.all(
    Array.from({ length: EBAY_AT_ONCE }, async () => {
      while (next < queue.length && failures < EBAY_MAX_FAILURES) {
        if (Date.now() > opts.deadline) { outOfTime = true; return; }
        const l = queue[next++];
        try {
          const deal = await check(l);
          evaluated++;
          judgedEbay.push(l.id);
          if (deal) deals.push(deal);
        } catch (e) {
          failures++; // left unmarked, so the next scan tries it again
          lastError = e;
        }
      }
    })
  );
  if (failures) console.error(`[scan] ${failures} eBay listings could not be checked:`, (lastError as Error)?.message);
  if (failures >= EBAY_MAX_FAILURES) outOfTime = true; // the price source is down: keep what was found, finish next scan
  await markEbayChecked(judgedEbay);
  const keptEbay = new Set(deals.map((d) => d.id));
  return { evaluated, deals, droppedIds: judgedEbay.filter((id) => !keptEbay.has(id)), outOfTime };
}
