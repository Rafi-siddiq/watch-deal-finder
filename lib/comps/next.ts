import type { SavedComp } from "./types";
import { brandIn, findComp, rawRefs, refFromText } from "./key.ts";
import { provenPrice, upgradeComp } from "./stats.ts";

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
  watches: { key: string; label: string; deals: number }[];
  deals: number;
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
  const watches = new Map<string, { key: string; label: string; term: string; brand: string; deals: number; best: number }>();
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
    if (!brand && /^\d+$/.test(term)) continue;
    watches.set(key, { key, label: `${brand} ${ref.toUpperCase()}`.trim(), term, brand, deals: 1, best: d.estimatedNetProfit || 0 });
  }

  const groups: { brand: string; list: { key: string; label: string; term: string; deals: number }[] }[] = [];
  for (const w of [...watches.values()].sort((a, b) => b.best - a.best)) {
    const brand = /^\d+$/.test(w.term) ? w.brand : "";
    const size = (g: (typeof groups)[number]) => queryOf(g.brand, [...g.list.map((x) => x.term), w.term]).length;
    const room = groups.find((g) => g.brand === brand && g.list.length < PER_SEARCH && size(g) <= MAX_SEARCH_CHARS);
    if (room) room.list.push(w);
    else groups.push({ brand, list: [w] });
  }
  const searches = groups.map((g) => ({
    query: g.list.length === 1 ? g.list[0].label.replace(/\S+$/, g.list[0].term) : queryOf(g.brand, g.list.map((x) => x.term)),
    watches: g.list.map(({ key, label, deals: n }) => ({ key, label, deals: n })),
    deals: g.list.reduce((n, w) => n + w.deals, 0),
  }));
  return searches.sort((a, b) => b.deals - a.deals);
}

const queryOf = (brand: string, terms: string[]) => `${brand} (${terms.join(" OR ")})`.trim();
