import type { CompSample, SavedComp } from "./types";

export const STALE_AFTER_DAYS = 60;
export const MIN_SALES = 5;

const quantile = (sorted: number[], q: number) => {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

/** Median, low, high and count of the sales the owner kept. Null when there are none. */
export function summarize(samples: CompSample[]): Pick<SavedComp, "median" | "low" | "high" | "n" | "newestSale" | "oldestSale"> | null {
  const prices = samples.flatMap((s) => Array<number>(Math.min(s.qty ?? 1, 200)).fill(s.price)).filter((p) => Number.isFinite(p) && p > 0).sort((a, b) => a - b);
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

/** Warnings to show next to a saved comp. Empty = trustworthy. */
export function compFlags(c: Pick<SavedComp, "n" | "savedAt">, now = Date.now()): string[] {
  const flags: string[] = [];
  const ageDays = Math.floor((now - c.savedAt) / 86_400_000);
  if (ageDays > STALE_AFTER_DAYS) flags.push(`Saved ${ageDays} days ago, so check it again`);
  if (c.n < MIN_SALES) flags.push(`Only ${c.n} sale${c.n === 1 ? "" : "s"}, too few to rely on`);
  return flags;
}
