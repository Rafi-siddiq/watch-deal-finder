import type { CompSample, PriceStats, SavedComp, Venue, VenueSales } from "./types";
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

/** Warnings to show next to a saved comp. Empty = trustworthy. */
export function compFlags(c: SavedComp, now = Date.now()): string[] {
  const flags: string[] = [];
  for (const [v, s] of Object.entries(c.venues) as [Venue, VenueSales][]) {
    const days = Math.floor((now - s.savedAt) / 86_400_000);
    if (v !== "mine" && days > STALE_AFTER_DAYS) flags.push(`${venueLabel(v)} prices are ${days} days old, so check again`);
  }
  if (c.n < MIN_SALES) flags.push(`Only ${c.n} sale${c.n === 1 ? "" : "s"}, too few to rely on`);
  return flags;
}
