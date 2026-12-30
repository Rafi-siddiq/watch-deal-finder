import type { SavedComp } from "./types";
import { brandIn, findComp, rawRefs, refFromText } from "./key.ts";
import { MIN_SALES, missingCheapSales, provenPrice, STALE_AFTER_DAYS, upgradeComp } from "./stats.ts";

/** Dearer than this isn't worth a lookup. */
const MAX_ASK = 2000;
/** eBay shows 50 sales a page, so a few watches at a time still leaves several sales each. */
const PER_SEARCH = 7;
const MAX_SEARCH_CHARS = 95;

interface NextDeal {
  brand: string;
  model: string;
  title: string;
  price: number;
  estimatedNetProfit: number;
}

/** One eBay research search covering several watches. */
export interface NextSearch {
  query: string;
  watches: { key: string; label: string; deals: number; why?: string }[];
  deals: number;
}

interface Wanted {
  key: string;
  label: string;
  /** What to type into eBay for it. */
  term: string;
  brand: string;
  deals: number;
  best: number;
  why?: string;
}

/** Enough real sales are saved to work out a profit; one or two sales still leave the deal unproven. */
export function hasSoldPrice(d: Pick<NextDeal, "brand" | "model" | "title">, comps: Record<string, SavedComp>): boolean {
  const c = findComp(d, comps);
  return Boolean(c && provenPrice(upgradeComp(c), "chrono24"));
}

/**
 * The deals still missing sold prices, packed into as few eBay searches as possible with OR,
 * the search covering the most deals first. Plain numbers (Oris 7551) are only searched with their brand,
 * since on their own they match things that aren't watches. `skip` holds keys already looked up.
 */
export function nextSearches(deals: NextDeal[], comps: Record<string, SavedComp>, skip: Set<string> = new Set()): NextSearch[] {
  const watches = new Map<string, Wanted>();
  for (const d of deals) {
    const ref = refFromText(d.title);
    const key = `ref:${ref}`;
    if (!ref || !(d.price <= MAX_ASK) || skip.has(key) || hasSoldPrice(d, comps)) continue;
    const w = watches.get(key);
    if (w) {
      w.deals++;
      w.best = Math.max(w.best, d.estimatedNetProfit || 0);
      continue;
    }
    const brand = brandIn(`${d.brand} ${d.title}`) ?? "";
    // Longines sellers mostly write the short number; other brands' sellers write it out.
    const term = (ref.startsWith("l") ? ref : rawRefs(d.title)[0] ?? ref).toUpperCase();
    // Without a brand it is mostly a movement (SW200) or a price (600.00).
    if (!brand) continue;
    watches.set(key, { key, label: `${brand} ${ref.toUpperCase()}`.trim(), term, brand, deals: 1, best: d.estimatedNetProfit || 0 });
  }

  return pack([...watches.values()]);
}

/** What makes a saved price worth looking up again, if anything. */
function whyRefresh(c: SavedComp, now: number): string | undefined {
  if (c.n < MIN_SALES) return `only ${c.n} sale${c.n === 1 ? "" : "s"}`;
  if (missingCheapSales(c)) return "sales under $400 missing";
  const days = Math.floor((now - c.savedAt) / 86_400_000);
  return days > STALE_AFTER_DAYS ? `${days} days old` : undefined;
}

/** Saved watches on a deal right now whose price is thin, old or missing its cheap sales: a fresh look makes the profit real. */
export function refreshSearches(deals: NextDeal[], comps: Record<string, SavedComp>, skip: Set<string> = new Set(), now = Date.now()): NextSearch[] {
  const watches = new Map<string, Wanted>();
  for (const d of deals) {
    const c = d.price <= MAX_ASK ? findComp(d, comps) : undefined;
    if (!c?.key.startsWith("ref:") || skip.has(c.key)) continue;
    const saved = upgradeComp(c);
    const why = whyRefresh(saved, now);
    if (!why) continue;
    // The closest to a flip first: those are the ones a wrong price would cost you on.
    const best = saved.median - d.price;
    const w = watches.get(c.key);
    if (w) {
      w.deals++;
      w.best = Math.max(w.best, best);
      continue;
    }
    const brand = brandIn(c.label) ?? "";
    const term = c.key.slice(4).toUpperCase();
    watches.set(c.key, { key: c.key, label: c.label, term, brand, deals: 1, best, why });
  }
  return pack([...watches.values()]);
}

/** Packs watches into as few searches as fit, the most promising first. */
function pack(watches: Wanted[]): NextSearch[] {
  const groups: { brand: string; list: Wanted[] }[] = [];
  for (const w of watches.sort((a, b) => b.best - a.best)) {
    const brand = /^\d+$/.test(w.term) ? w.brand : "";
    const size = (g: (typeof groups)[number]) => queryOf(g.brand, [...g.list.map((x) => x.term), w.term]).length;
    const room = groups.find((g) => g.brand === brand && g.list.length < PER_SEARCH && size(g) <= MAX_SEARCH_CHARS);
    if (room) room.list.push(w);
    else groups.push({ brand, list: [w] });
  }
  const searches = groups.map((g) => ({
    query: g.list.length === 1 ? g.list[0].label.replace(/\S+$/, g.list[0].term) : queryOf(g.brand, g.list.map((x) => x.term)),
    watches: g.list.map(({ key, label, deals: n, why }) => ({ key, label, deals: n, ...(why && { why }) })),
    deals: g.list.reduce((n, w) => n + w.deals, 0),
  }));
  return searches.sort((a, b) => b.deals - a.deals);
}

const queryOf = (brand: string, terms: string[]) => `${brand} (${terms.join(" OR ")})`.trim();
