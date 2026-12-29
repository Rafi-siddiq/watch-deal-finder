import { Redis } from "@upstash/redis";
import type { Deal } from "./types";
import { excludedListing } from "./watchrecon";

/**
 * Single shared Upstash client. Reads REST creds from env.
 * Throws lazily (only when first used) so importing this module in build/test
 * without creds set doesn't crash.
 */
let _redis: Redis | null = null;
function redis(): Redis {
  if (!_redis) {
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (!url || !token) {
      throw new Error(
        "Missing UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN env vars"
      );
    }
    _redis = new Redis({ url, token });
  }
  return _redis;
}

const SEEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const DEALS_KEY = "deals:store"; // hash: field = "{source}:{id}" -> Deal JSON
// Caps returned to the dashboard, per source, so a flood of eBay finds can't push out
// older Reddit lowball targets (a full sweep finds ~270 Reddit deals).
const DEALS_MAX: Record<string, number> = { reddit: 320, ebay: 120 };
/** Posts with no price comparison have their own cap, so they can't push out priced deals. */
const UNPRICED_MAX = 400;
// Scanner deals are re-confirmed every 12h while the post is live (or reposted) and
// eBay items are re-checked every 6h, so one unseen for 7 days is gone.
const WR_PRUNE_MS = 7 * 24 * 60 * 60 * 1000;
// Reddit posts the seller stopped bumping have often sold, but nothing tells us for sure, so
// they stay (marked "May be gone") for 14 days, or 7 when the flip rests on asking prices only.
// Until 2026-12-29 flips went after 36h, which hid nearly all of them, proven ones included.
const DAY = 24 * 60 * 60 * 1000;
/** Underpriced-at-asking deals (flips, cheap flips) go within hours; offer-based ones sit. */
function sellsFast(d: Deal): boolean {
  return d.kind === "fresh" || (d.kind === "cheap" && !d.maxOffer);
}
/**
 * Priced with an old method: the 93%-of-median-ask resale (its comp basis predates the "sells ~$"
 * wording), or "similar listings", which matched other models (a TAG Heuer 2000 against any blue TAG). Still-live listings come back re-priced the next time the scanner sees them.
 */
function oldResale(d: Deal): boolean {
  return Boolean(d.compBasis) && d.compBasis !== "model table" && (!d.compBasis!.includes("sells ~$") || d.compBasis!.startsWith("similar listings"));
}
function silentTooLong(d: Deal, now: number): boolean {
  if (d.source !== "reddit" || !d.lastPostedAt) return false;
  if (d.checkedUpAt && now - d.checkedUpAt < 2 * DAY) return false; // you saw it still for sale
  const guess = sellsFast(d) && !d.compBasis?.startsWith("your saved sales");
  return now - d.lastPostedAt > (d.kind === "unpriced" ? 4 : guess ? 7 : 14) * DAY;
}

function seenKey(source: string, id: string): string {
  return `seen:${source}:${id}`;
}

function dealField(source: string, id: string): string {
  return `${source}:${id}`;
}

interface SeenRecord {
  f: number; // firstSeenAt (Unix ms)
  l: number; // lastConfirmedActiveAt (Unix ms)
}

export interface TrackResult {
  firstSeenAt: number;
  lastConfirmedActiveAt: number;
  isNew: boolean;
}

/**
 * Record that a listing was seen this scan. Persists (does NOT discard on
 * repeat): keeps the original firstSeenAt and refreshes lastConfirmedActiveAt +
 * the 30-day TTL each time the listing reappears. Returns the record so the
 * caller can compute days-listed / staleness.
 */
export async function trackListing(source: string, id: string): Promise<TrackResult> {
  const key = seenKey(source, id);
  const now = Date.now();

  const raw = await redis().get<SeenRecord | string | null>(key);
  let firstSeenAt = now;
  let isNew = true;
  const rec = typeof raw === "string" ? safeParse<SeenRecord>(raw) : (raw as SeenRecord | null);
  if (rec && typeof rec.f === "number") {
    firstSeenAt = rec.f;
    isNew = false;
  }

  const next: SeenRecord = { f: firstSeenAt, l: now };
  await redis().set(key, JSON.stringify(next), { ex: SEEN_TTL_SECONDS });
  return { firstSeenAt, lastConfirmedActiveAt: now, isNew };
}

/** Upsert a flagged deal (keyed by source:id) so staleness/profit refresh each scan. */
export async function upsertDeal(deal: Deal): Promise<void> {
  const field = dealField(deal.source, deal.id);
  try {
    await redis().hset(DEALS_KEY, { [field]: JSON.stringify(deal) });
  } catch (e) {
    // Migration guard: an older build stored deals as a LIST under a different
    // key; if this key is ever the wrong type, reset it and retry once.
    if (String((e as Error).message).includes("WRONGTYPE")) {
      await redis().del(DEALS_KEY);
      await redis().hset(DEALS_KEY, { [field]: JSON.stringify(deal) });
    } else {
      throw e;
    }
  }
}

/**
 * Upsert many deals with one HSET per 25 (a multi-field HSET is a single Redis command), so a
 * scan that refreshes hundreds of deals costs a handful of commands instead of hundreds.
 */
export async function upsertDeals(deals: Deal[]): Promise<void> {
  for (let i = 0; i < deals.length; i += 25) {
    const fields: Record<string, string> = {};
    for (const d of deals.slice(i, i + 25)) fields[dealField(d.source, d.id)] = JSON.stringify(d);
    if (Object.keys(fields).length) await redis().hset(DEALS_KEY, fields);
  }
}

/** Remove deals by id (e.g. the watch was marked sold). */
export async function removeDeals(source: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await redis().hdel(DEALS_KEY, ...ids.map((id) => dealField(source, id)));
}

const SOLD_MARK_TTL_SECONDS = 30 * 24 * 60 * 60;

/** You said it sold: remove it and keep the scanner from re-adding it for 30 days. */
export async function markSold(source: string, id: string): Promise<void> {
  await redis().set(`sold:${dealField(source, id)}`, "user", { ex: SOLD_MARK_TTL_SECONDS });
  await removeDeals(source, [id]);
}

/** You looked and it is still for sale: keep it on the list and say so. */
export async function markStillUp(source: string, id: string): Promise<number | null> {
  const field = dealField(source, id);
  const raw = await redis().hget<string | Deal>(DEALS_KEY, field);
  const deal = typeof raw === "string" ? safeParse<Deal>(raw) : raw;
  if (!deal) return null;
  const now = Date.now();
  await upsertDeal({ ...deal, checkedUpAt: now, lastConfirmedActiveAt: now });
  return now;
}

/**
 * Of these deals, the ones marked sold. Reddit marks saved as a plain 1 don't count: until
 * 2026-12-29 a checker wrote those for live posts, after Reddit ended the feeds it read.
 */
export async function soldMarked(deals: Deal[]): Promise<Set<string>> {
  if (deals.length === 0) return new Set();
  const fields = deals.map((d) => dealField(d.source, d.id));
  const marks = await redis().mget<(string | number | null)[]>(...fields.map((f) => `sold:${f}`));
  return new Set(fields.filter((f, i) => marks[i] && !(f.startsWith("reddit:") && Number(marks[i]) === 1)));
}

/**
 * All current flagged deals, newest-first, capped. Prunes deals whose listing
 * hasn't been re-confirmed in a week, legacy watchlist deals, and Reddit posts the
 * seller stopped bumping (probably sold).
 */
export async function getDeals(): Promise<Deal[]> {
  const map = (await redis().hgetall<Record<string, string | Deal>>(DEALS_KEY)) ?? {};
  const now = Date.now();
  const keep: Deal[] = [];
  const expiredFields: string[] = [];

  for (const [field, value] of Object.entries(map)) {
    const deal = typeof value === "string" ? safeParse<Deal>(value) : (value as Deal);
    if (!deal) continue;
    // Deals from the retired watchlist-median scorer (no `kind`) were mostly noise; drop them.
    // Legacy watchlist deals, posts the seller stopped bumping, and titles a newer filter excludes.
    if (!deal.kind || silentTooLong(deal, now) || excludedListing(deal.source, deal.title) || oldResale(deal)) {
      expiredFields.push(field);
      continue;
    }
    if (deal.lastConfirmedActiveAt && now - deal.lastConfirmedActiveAt > WR_PRUNE_MS) {
      expiredFields.push(field);
      continue;
    }
    keep.push(deal);
  }

  if (expiredFields.length > 0) {
    try {
      await redis().hdel(DEALS_KEY, ...expiredFields);
    } catch {
      /* best-effort prune */
    }
  }

  // Newest first, but deals the AI review marked "skip" go last so the caps drop them first.
  // By when they were posted, not found: a scan reads the newest posts first, so by found time those were cut first.
  const skipped = (d: Deal) => (d.ai?.verdict === "skip" ? 1 : 0);
  const posted = (d: Deal) => d.lastPostedAt || d.foundAt || 0;
  keep.sort((a, b) => skipped(a) - skipped(b) || posted(b) - posted(a));
  const taken: Record<string, number> = {};
  const capped = keep.filter((d) => {
    const group = d.kind === "unpriced" ? "unpriced" : d.source;
    taken[group] = (taken[group] ?? 0) + 1;
    return taken[group] <= (group === "unpriced" ? UNPRICED_MAX : DEALS_MAX[group] ?? 120);
  });
  return capped.sort((a, b) => (b.foundAt || 0) - (a.foundAt || 0));
}

function safeParse<T>(s: string): T | null {
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

// --- Daily limits (the site has no sign-in, so its buttons are capped) ---

/** Counts one use of a button today (UTC). False once the day's limit is used up. */
export async function underDailyLimit(name: string, max: number): Promise<boolean> {
  const key = `limit:${name}:${new Date().toISOString().slice(0, 10)}`;
  const used = await redis().incr(key);
  if (used === 1) await redis().expire(key, 2 * 86_400);
  return used <= max;
}

// --- Saved sold-price comps (pasted by hand; see lib/comps) ---

const COMPS_KEY = "comps:store"; // hash: field = comp key (reference or model slug) -> SavedComp JSON

/** Upsert one saved comp (a single command). */
export async function compsSave(field: string, comp: unknown): Promise<void> {
  await redis().hset(COMPS_KEY, { [field]: JSON.stringify(comp) });
}

/** Save many comps in one command. */
export async function compsSaveMany(comps: Record<string, unknown>): Promise<void> {
  await redis().hset(COMPS_KEY, Object.fromEntries(Object.entries(comps).map(([k, c]) => [k, JSON.stringify(c)])));
}

/** One saved comp, or null. */
export async function compsGet<T>(field: string): Promise<T | null> {
  const v = await redis().hget<string | T>(COMPS_KEY, field);
  return typeof v === "string" ? safeParse<T>(v) : v ?? null;
}

/** Every saved comp in one command. */
export async function compsLoadAll<T>(): Promise<Record<string, T>> {
  const map = (await redis().hgetall<Record<string, string | T>>(COMPS_KEY)) ?? {};
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(map)) {
    const parsed = typeof v === "string" ? safeParse<T>(v) : v;
    if (parsed) out[k] = parsed;
  }
  return out;
}

const CHRONO24_KEY = "chrono24:checks"; // hash: field = comp key -> Chrono24Check JSON (asking prices, see lib/comps/chrono24.ts)

/** Save one Chrono24 check. */
export async function chrono24Save(field: string, check: unknown): Promise<void> {
  await redis().hset(CHRONO24_KEY, { [field]: JSON.stringify(check) });
}

/** Every Chrono24 check in one command. */
export async function chrono24LoadAll<T>(): Promise<Record<string, T>> {
  const map = (await redis().hgetall<Record<string, string | T>>(CHRONO24_KEY)) ?? {};
  return Object.fromEntries(Object.entries(map).flatMap(([k, v]) => {
    const parsed = typeof v === "string" ? safeParse<T>(v) : v;
    return parsed ? [[k, parsed]] : [];
  }));
}

/** Remove a saved comp. */
export async function compsDelete(...fields: string[]): Promise<void> {
  await redis().hdel(COMPS_KEY, ...fields);
}
