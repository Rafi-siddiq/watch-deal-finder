import type { SavedComp } from "./types";
import { brandIn, findComp, rawRefs, refFromText } from "./key.ts";
import { MIN_SALES, missingCheapSales, provenPrice, upgradeComp } from "./stats.ts";

/** Dearer than this isn't worth a lookup. */
const MAX_ASK = 3000;
/** eBay shows 50 sales a page, so a few watches at a time still leaves several sales each. */
const PER_SEARCH = 7;
const MAX_SEARCH_CHARS = 95;

const DAY = 86_400_000;
/** A watch you could buy right now gets its price checked again this often. */
export const RECHECK_DAYS = 30;
/** A watch looked up without finding enough sales isn't suggested again for this long. */
export const RETRY_DAYS = 14;
/** With no saved sale newer than this, the price may have moved. */
const QUIET_DAYS = 60;
/** The date ranges eBay research offers, up to the year of sales that is kept. */
const RANGES = [30, 90, 180, 365];
/** An auction ending within this is urgent, and so is a deal posted this recently. */
const SOON = 3 * DAY;

interface NextDeal {
  brand: string;
  model: string;
  title: string;
  price: number;
  estimatedNetProfit: number;
  /** Unix ms when it was posted. */
  createdAt?: number;
}

/** Japan auctions of one watch: `yen` and `endsAt` are the cheapest and the soonest. */
export interface NextLot {
  key: string;
  label: string;
  endsAt: number;
  lots?: number;
}

/** new: never priced. more: too few sales. update: the sales are getting old. ok: nothing to do until dueAt. */
export type LookupState = "new" | "more" | "update" | "ok";

/** A watch you could buy right now, and what its sold price needs. */
export interface Lookup {
  key: string;
  label: string;
  /** What to type into eBay for it. */
  term: string;
  brand: string;
  state: LookupState;
  why: string;
  /** How many days of sales to open on eBay. */
  days: number;
  /** Unix ms of the next check; now or earlier when it needs one. */
  dueAt: number;
  /** Saved sales so far. */
  n: number;
  checkedAt?: number;
  newestSale?: string;
  deals: number;
  /** The lowest asking price among those deals. */
  from?: number;
  lots: number;
  /** When the first of those auctions ends. */
  endsAt?: number;
  /** Likely profit on the best deal, to put the ones worth money first. */
  best: number;
  /** Unix ms the newest of those deals was posted. */
  posted: number;
}

/** One eBay research search covering one or more watches. */
export interface NextSearch {
  query: string;
  days: number;
  watches: Lookup[];
}

/** Enough real sales are saved to work out a profit; one or two sales still leave the deal unproven. */
export function hasSoldPrice(d: Pick<NextDeal, "brand" | "model" | "title">, comps: Record<string, SavedComp>): boolean {
  const c = findComp(d, comps);
  return Boolean(c && provenPrice(upgradeComp(c), "chrono24"));
}

/** The shortest eBay range that reaches back this many days. */
const rangeFor = (days: number) => RANGES.find((r) => r >= days) ?? RANGES[RANGES.length - 1];
const sales = (n: number) => `${n} sale${n === 1 ? "" : "s"}`;

/** What a watch's saved price needs. `triedAt` is when it was last looked up, even if nothing was found. */
function need(c: SavedComp | undefined, triedAt: number | undefined, now: number): Pick<Lookup, "state" | "why" | "days" | "dueAt" | "n" | "checkedAt" | "newestSale"> {
  const checkedAt = c ? c.venues.ebay?.savedAt ?? c.savedAt : undefined;
  const base = { n: c?.n ?? 0, checkedAt: Math.max(checkedAt ?? 0, triedAt ?? 0) || undefined, newestSale: c?.newestSale, dueAt: now };
  const age = Math.floor((now - (checkedAt ?? now)) / DAY);
  const quiet = c?.newestSale ? Math.floor((now - Date.parse(c.newestSale)) / DAY) : 0;
  const found = ((): { state: LookupState; why: string; days: number } | null => {
    if (!c) return { state: "new", why: "No sold price yet", days: 365 };
    if (c.n < MIN_SALES || !provenPrice(c, "chrono24")) return { state: "more", why: `Only ${sales(c.n)} saved`, days: 365 };
    if (missingCheapSales(c)) return { state: "more", why: "Sales under $400 are missing", days: 365 };
    if (!c.newestSale) return { state: "update", why: "The saved sales have no dates", days: 365 };
    if (age >= RECHECK_DAYS) return { state: "update", why: `Checked ${age} days ago`, days: rangeFor(age + 7) };
    if (quiet > QUIET_DAYS) return { state: "update", why: `No saved sale in the last ${quiet} days`, days: rangeFor(quiet) };
    return null;
  })();
  if (!found) return { ...base, state: "ok", why: `${sales(c!.n)} saved`, days: rangeFor(RECHECK_DAYS + 7), dueAt: (checkedAt ?? now) + RECHECK_DAYS * DAY };
  // Just looked up: eBay had no more to give, so leave it a while.
  if (triedAt && now - triedAt < RETRY_DAYS * DAY) return { ...base, ...found, state: "ok", why: c ? found.why : "No sales found", dueAt: triedAt + RETRY_DAYS * DAY };
  return { ...base, ...found };
}

/** Higher is more worth looking up now: a fresh deal, an auction about to end, real money in it, or several to buy. */
function urgency(w: Lookup, now: number): number {
  return (w.endsAt && w.endsAt - now < SOON ? 2 : 0) + (now - w.posted < SOON ? 3 : 0) + (w.best >= 150 ? 2 : w.best > 0 ? 1 : 0) + Math.min(2, w.deals + w.lots - 1);
}

/**
 * Every watch on the deal list or in a Japan auction, the most urgent first, with what its sold price
 * needs and when to look. Deals and Japan-only watches take turns, since dozens of auctions end every day. `tried` holds when a watch was last looked up. Plain movements and prices are left out.
 */
export function lookups(deals: NextDeal[], lots: NextLot[], comps: Record<string, SavedComp>, tried: Record<string, number> = {}, now = Date.now()): Lookup[] {
  const out = new Map<string, Lookup>();
  const add = (key: string, label: string, term: string, c: SavedComp | undefined) => {
    const have = out.get(key);
    if (have) return have;
    const saved = c && upgradeComp(c);
    const w: Lookup = { key, label: c?.label ?? label, term, brand: brandIn(label) ?? "", ...need(saved, tried[key], now), deals: 0, lots: 0, best: 0, posted: 0 };
    out.set(key, w);
    return w;
  };
  for (const d of deals) {
    if (!(d.price <= MAX_ASK)) continue;
    const c = findComp(d, comps);
    const ref = c?.key.startsWith("ref:") ? c.key.slice(4) : refFromText(d.title);
    const brand = brandIn(c?.label ?? `${d.brand} ${d.title}`);
    // Without a brand it is mostly a movement (SW200) or a price (600.00).
    if (!ref || !brand || (c && !c.key.startsWith("ref:"))) continue;
    // Longines sellers mostly write the short number; other brands' sellers write it out.
    const term = (c || ref.startsWith("l") ? ref : rawRefs(d.title)[0] ?? ref).toUpperCase();
    const w = add(`ref:${ref}`, `${brand} ${ref.toUpperCase()}`, term, c);
    w.deals++;
    w.from = Math.min(w.from ?? Infinity, d.price);
    w.best = Math.max(w.best, c ? c.median - d.price : d.estimatedNetProfit || 0);
    w.posted = Math.max(w.posted, d.createdAt ?? 0);
  }
  for (const l of lots) {
    if (!(l.endsAt > now)) continue;
    const w = add(l.key, l.label, l.key.slice(4).toUpperCase(), comps[l.key]);
    w.lots += l.lots ?? 1;
    w.endsAt = Math.min(w.endsAt ?? Infinity, l.endsAt);
  }
  const ranked = [...out.values()].sort((a, b) => urgency(b, now) - urgency(a, now) || b.best - a.best || b.posted - a.posted || b.lots - a.lots);
  const due = ranked.filter((w) => w.state !== "ok");
  const [onDeals, inJapan] = [due.filter((w) => w.deals), due.filter((w) => !w.deals)];
  const turns = Array.from({ length: Math.max(onDeals.length, inJapan.length) }, (_, i) => [onDeals[i], inJapan[i]]).flat().filter(Boolean);
  return [...turns, ...ranked.filter((w) => w.state === "ok")];
}

/** One search for one watch. */
export const searchFor = (w: Lookup): NextSearch => ({ query: w.label.replace(/\S+$/, w.term), days: w.days, watches: [w] });

/**
 * Packs watches into as few eBay searches as fit with OR, keeping their order. Watches needing different date
 * ranges stay apart. Plain numbers (Oris 7551) are only searched with their brand, since on their own they
 * match things that aren't watches.
 */
export function pack(watches: Lookup[]): NextSearch[] {
  const groups: { brand: string; days: number; list: Lookup[] }[] = [];
  for (const w of watches) {
    const brand = /^\d+$/.test(w.term) ? w.brand : "";
    const size = (g: (typeof groups)[number]) => queryOf(g.brand, [...g.list.map((x) => x.term), w.term]).length;
    const room = groups.find((g) => g.brand === brand && g.days === w.days && g.list.length < PER_SEARCH && size(g) <= MAX_SEARCH_CHARS);
    if (room) room.list.push(w);
    else groups.push({ brand, days: w.days, list: [w] });
  }
  return groups.map((g) => (g.list.length === 1 ? searchFor(g.list[0]) : { query: queryOf(g.brand, g.list.map((x) => x.term)), days: g.days, watches: g.list }));
}

const queryOf = (brand: string, terms: string[]) => `${brand} (${terms.join(" OR ")})`.trim();
