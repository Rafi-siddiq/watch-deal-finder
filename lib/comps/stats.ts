import type { CompSample, PriceStats, SavedComp, Venue, VenueSales } from "./types";
import { brandIn, refFromText } from "./key.ts";
import { venueLabel } from "./venues.ts";

export const STALE_AFTER_DAYS = 60;
export const MIN_SALES = 5;

const quantile = (sorted: number[], q: number) => {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

/** Median, low, high and count. Null when there are no sales. */
export function summarize(samples: Pick<CompSample, "price" | "qty" | "soldDate">[]): PriceStats | null {
  const prices = samples
    .filter((s) => Number.isFinite(s.price) && s.price > 0)
    .flatMap((s) => Array<number>(Math.min(s.qty ?? 1, 200)).fill(s.price))
    .sort((a, b) => a - b);
  if (!prices.length) return null;
  const dates = samples.map((s) => s.soldDate).filter((d): d is string => !!d).sort();
  return {
    median: Math.round(quantile(prices, 0.5)),
    low: Math.round(prices[0]),
    high: Math.round(prices[prices.length - 1]),
    n: prices.length,
    newestSale: dates[dates.length - 1],
    oldestSale: dates[0],
  };
}

/**
 * Add one place's sales to a saved comp. A fresh lookup replaces that place's old numbers, so
 * the same sale is never counted twice; the owner's own sales are added to the ones before.
 * Any future feed (an approved eBay API, WatchCharts) only has to hand its sales to this.
 */
export function mergeSales(prev: SavedComp | undefined, key: string, label: string, venue: Venue, sales: VenueSales["sales"], now = Date.now()): SavedComp | null {
  const venues = { ...prev?.venues };
  venues[venue] = { savedAt: now, sales: venue === "mine" ? [...(venues.mine?.sales ?? []), ...sales] : sales };
  const stats = summarize(Object.values(venues).flatMap((v) => v.sales));
  return stats && { key, label, ...stats, savedAt: now, venues };
}

/**
 * Add sales from a page of many watches. Several pages can hold the same reference, so these
 * join the ones already saved; a sale with the same price and date counts once, and sales
 * over a year old drop off.
 */
export function addSales(prev: SavedComp | undefined, key: string, label: string, venue: Venue, sales: VenueSales["sales"], now = Date.now()): SavedComp | null {
  const yearAgo = new Date(now - 365 * 86_400_000).toISOString().slice(0, 10);
  const all = new Map<string, VenueSales["sales"][number]>();
  // Sales saved without dates are the same ones a fresh dated page shows, so they aren't counted on top of it.
  const dated = venue !== "mine" && sales.filter((s) => s.soldDate).length >= MIN_SALES;
  for (const s of [...(prev?.venues[venue]?.sales ?? []).filter((s) => s.soldDate || !dated), ...sales]) {
    if (s.soldDate && s.soldDate < yearAgo && venue !== "mine") continue;
    const id = `${s.price}|${s.soldDate ?? ""}`;
    const same = all.get(id);
    all.set(id, same ? { ...same, qty: Math.max(same.qty ?? 1, s.qty ?? 1) } : s);
  }
  const venues = { ...prev?.venues, [venue]: { savedAt: now, sales: [...all.values()] } };
  const stats = summarize(Object.values(venues).flatMap((v) => v.sales));
  return stats && { key, label: prev?.label ?? label, ...stats, savedAt: now, venues };
}

/**
 * Saved prices with one entry per watch: spellings that now count as the same reference are
 * joined, entries saved by name whose name is now read as a reference move to it, and entries
 * saved under something that isn't a reference ("1950S") are dropped.
 */
export function condense(comps: Record<string, SavedComp>): { comps: Record<string, SavedComp>; removed: string[] } {
  const out: Record<string, SavedComp> = {};
  const removed: string[] = [];
  // Entries already under the right name first, so their label is kept.
  const entries = Object.values(comps).map((c) => ({ c, ref: refFromText(c.label) }));
  for (const { c, ref } of entries.sort((a, b) => Number(`ref:${b.ref}` === b.c.key) - Number(`ref:${a.ref}` === a.c.key))) {
    if (!c.key.startsWith("ref:") && !ref) {
      out[c.key] = c;
      continue;
    }
    const key = `ref:${ref}`;
    if (!ref || key !== c.key) removed.push(c.key);
    if (!ref) continue;
    const label = `${brandIn(c.label) ?? ""} ${ref.toUpperCase()}`.trim();
    if (!out[key]) {
      out[key] = key === c.key ? c : { ...c, key, label };
      continue;
    }
    const into = out[key];
    const venues = { ...into.venues };
    for (const [v, s] of Object.entries(c.venues) as [Venue, VenueSales][]) {
      const have = venues[v]?.sales ?? [];
      // The same dated sale can be saved under both spellings.
      const fresh = s.sales.filter((x) => !x.soldDate || !have.some((h) => h.price === x.price && h.soldDate === x.soldDate));
      venues[v] = { savedAt: Math.max(venues[v]?.savedAt ?? 0, s.savedAt), sales: [...have, ...fresh] };
    }
    const stats = summarize(Object.values(venues).flatMap((v) => v.sales));
    if (stats) out[key] = { key, label: into.label, ...stats, savedAt: Math.max(into.savedAt, c.savedAt), venues };
  }
  return { comps: out, removed };
}

/** Comps saved before places were tracked were all from eBay; keep their price as eBay sales. */
export function upgradeComp(c: SavedComp): SavedComp {
  return c.venues ? c : { ...c, venues: { ebay: { savedAt: c.savedAt, sales: [{ price: c.median, qty: c.n }] } } };
}

export interface Typical extends PriceStats {
  /** Set when the price comes from one place only; unset when all places are combined. */
  venue?: Venue;
}

/** The price to plan on: sales from where you resell once there are enough, else every sale saved. */
export function typicalPrice(c: SavedComp, sellOn: Venue): Typical {
  const own = summarize(c.venues[sellOn]?.sales ?? []);
  if (own && own.n >= MIN_SALES) return { ...own, venue: sellOn };
  const only = Object.keys(c.venues) as Venue[];
  return { median: c.median, low: c.low, high: c.high, n: c.n, venue: only.length === 1 ? only[0] : undefined };
}

/** Fewer separate listings sold than this say nothing about what the next one will sell for. */
const MIN_FOR_PROFIT = 3;

/**
 * The typical price when there is enough behind it to work out a profit: 3+ separate listings
 * sold. One listing that sold several times is still one seller's price.
 */
export function provenPrice(c: SavedComp, sellOn: Venue): Typical | null {
  const t = typicalPrice(c, sellOn);
  const sales = t.venue ? (c.venues[t.venue]?.sales ?? []) : Object.values(c.venues).flatMap((v) => v.sales);
  return sales.length >= MIN_FOR_PROFIT ? t : null;
}

/** Some eBay lookups were run with this minimum price, so cheaper sales were never saved. */
const LOOKUP_MIN = 400;

/**
 * True when the cheap end of the eBay sales looks cut off at the lookup's minimum, which makes
 * the middle price too high: nothing sold below it, and the sales either start right at it or
 * are few and all cheap. One saved sale below the minimum clears this.
 */
export function missingCheapSales(c: SavedComp): boolean {
  const s = summarize(c.venues.ebay?.sales ?? []);
  if (!s || s.n < MIN_FOR_PROFIT || s.low < LOOKUP_MIN) return false;
  return (s.low <= LOOKUP_MIN + 50 && s.median < 2 * LOOKUP_MIN) || (s.n < 10 && s.median < LOOKUP_MIN + 175);
}

/** Warnings to show next to a saved comp. Empty = trustworthy. */
export function compFlags(c: SavedComp, now = Date.now()): string[] {
  const flags: string[] = [];
  if (missingCheapSales(c)) flags.push(`Sales under $${LOOKUP_MIN} are missing, so this may sell for less`);
  for (const [v, s] of Object.entries(c.venues) as [Venue, VenueSales][]) {
    const days = Math.floor((now - s.savedAt) / 86_400_000);
    if (v !== "mine" && days > STALE_AFTER_DAYS) flags.push(`${venueLabel(v)} prices are ${days} days old, so check again`);
  }
  if (c.n < MIN_SALES) flags.push(`Only ${c.n} sale${c.n === 1 ? "" : "s"}, too few to rely on`);
  return flags;
}
