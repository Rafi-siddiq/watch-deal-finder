import { createHash } from "node:crypto";
import { brandIn, rawRefs } from "./comps/key";
import { notAWatch } from "./comps/parse";
import { ACCOUNT_BLOCKLIST, excludedListing, parseWhen, type WrListing } from "./watchrecon";

/**
 * A seller reposting the same watch for much less than they last asked. Needs no sold prices, so it
 * catches watches the alerts can't price: a $650 Longines Flagship, down from $800, sold in hours.
 */
const MIN_SHARE = 0.15;
const MIN_DOLLARS = 75;
/** Under this share of the last price it is a typo, a part, or another watch. */
const FLOOR = 0.4;
const [MIN_PRICE, MAX_PRICE] = [250, 2500];

/** Old watches and Swatches sell on condition or hype, and their sellers post many alike. */
const SKIP = /\bvintage\b(?! edition)|\bcirca\b|\b1[89]\d0'?s\b|\b(?:18\d|19[0-8])\d\b|swatch|\blot of\b/i;

/** Selling words, which change from post to post while the watch stays the same. */
const NOISE = /^(?:wts|wtt|wtb|repost(?:ed)?|re|post|reduced|further|final|price[ds]?|drops?|dropped|lower(?:ed)?|sale|holiday|new|obo|firm|usd|conus|us|usa|shipped|shipping|express|worldwide|insured|free|the|an|and|with|w|in|on|for|from|of|to|by|full|complete|set|kit|box|papers?|card|warranty|watch|only|excellent|mint|condition|good|great|very|like|rare|mm|ref)$/;
const COLORS = /\b(?:black|white|blue|navy|green|red|burgundy|grey|gray|silver|gold|brown|pink|orange|yellow|purple|teal|turquoise|salmon|cream|champagne)\b/g;
/** Model codes the reference reader doesn't know: HDB003, HBC006J1. */
const CODES = /\b[a-z]{2,4}\d{3,}\w*/g;
const codes = (t: string) => (t.match(CODES) ?? []).map((c) => c.replace(/[jkp]\d$/, ""));
const SIZE = /\b\d{2}(?:\.\d)?(?= ?mm\b)/g;

const clean = (title: string) => title.normalize("NFKC").toLowerCase().replace(/[$€£]\s?[\d,.]+k?|\b\d{1,2},\d{3}\b|\b(?:19|20)\d\d\b/g, " ");
const words = (t: string) => [...new Set(t.split(/[^a-z0-9.]+/).map((w) => w.replace(/^\.+|\.+$/g, "")).filter((w) => w.length > 1 && !NOISE.test(w)))];
/** Both say something and none of it agrees. */
const clash = (a: string[], b: string[]) => a.length > 0 && b.length > 0 && !a.some((x) => b.includes(x));

/** Do two of one seller's titles name the same watch? When unsure, no. */
export function sameWatchTitle(a: string, b: string): boolean {
  const [ra, rb] = [rawRefs(a)[0], rawRefs(b)[0]];
  if (ra && rb && !ra.startsWith(rb) && !rb.startsWith(ra)) return false;
  const [x, y] = [clean(a), clean(b)];
  if (clash(x.match(COLORS) ?? [], y.match(COLORS) ?? []) || clash(x.match(SIZE) ?? [], y.match(SIZE) ?? []) || clash(codes(x), codes(y))) return false;
  if (ra && rb) return true;
  const [wa, wb] = [words(x), words(y)];
  const both = wa.filter((w) => wb.includes(w)).length;
  return both >= 2 && both / Math.min(wa.length, wb.length) >= 0.7 && both / Math.max(wa.length, wb.length) >= 0.4;
}

/** A whole, modern watch in the price range? */
export function mayHaveDropped(p: WrListing): boolean {
  return p.price >= MIN_PRICE && p.price <= MAX_PRICE && !p.sold && !ACCOUNT_BLOCKLIST.test(p.user) && !SKIP.test(p.title) && !excludedListing("reddit", p.title) && !notAWatch(p.title);
}

/** Words that find this watch's other posts: brand, then what sets the title apart. */
export function dropQuery(title: string): string {
  const brand = brandIn(title);
  const rest = words(clean(title)).filter((w) => !brand?.toLowerCase().split(/[\s-]+/).includes(w) && !/^\d\d(?:\.\d)?mm$/.test(w));
  return [brand, ...rest.slice(0, 2)].filter(Boolean).join(" ");
}

/** An earlier post, as the alert job keeps it. The seller is a scrambled id: usernames are never saved. */
export interface Past {
  id: string;
  seller: string;
  title: string;
  price: number;
  sold: boolean;
  at: number;
}
export const sellerId = (user: string) => createHash("sha256").update(user.toLowerCase()).digest("hex").slice(0, 16);
export const toPast = (p: WrListing, now: number): Past => ({ id: p.postId, seller: sellerId(p.user), title: p.title, price: p.price, sold: p.sold, at: parseWhen(p.when, now) });

const KEEP_MS = 45 * 86_400_000;
/** Adds the newest posts to the ones kept, and drops those too old to matter. */
export function remember(kept: Map<string, Past>, posts: WrListing[], now = Date.now()): void {
  for (const p of posts) if (p.price > 0) kept.set(p.postId, { ...toPast(p, now), at: kept.get(p.postId)?.at ?? parseWhen(p.when, now) });
  for (const [id, x] of kept) if (now - x.at > KEEP_MS) kept.delete(id);
}

/** Reddit numbers its posts in order, in base 36. */
const older = (a: string, b: string) => a.length < b.length || (a.length === b.length && a < b);

/**
 * What this seller asked for the same watch before, oldest first, when this post is a real drop from
 * the last of them. Null when it isn't. `past` may hold anyone's posts.
 */
export function priceDrop(p: WrListing, past: Iterable<Past>): number[] | null {
  if (!mayHaveDropped(p)) return null;
  const seller = sellerId(p.user);
  const before = [...past]
    .filter((o) => o.seller === seller && o.price > 0 && older(o.id, p.postId) && sameWatchTitle(o.title, p.title))
    .sort((a, b) => (older(a.id, b.id) ? -1 : 1));
  const last = before.at(-1);
  if (!last || last.sold) return null;
  const off = last.price - p.price;
  if (off < MIN_DOLLARS || off / last.price < MIN_SHARE || p.price / last.price < FLOOR) return null;
  return before.map((o) => o.price).filter((x, i, all) => x !== all[i - 1]);
}
