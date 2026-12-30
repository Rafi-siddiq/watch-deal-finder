import type { SavedComp } from "./types.ts";
import { checkIsFresh, type Chrono24Check } from "./chrono24.ts";
import { profitAt, type ResaleCosts } from "./maxPay.ts";
import { missingCheapSales, provenPrice, type Typical } from "./stats.ts";

export interface Resale {
  /** What to plan on selling it for. */
  price: number;
  /** Real sales behind it, when there are enough. */
  sold: Typical | null;
  /** The cheapest US seller on Chrono24 sets the price: buyers won't pay more than that. */
  capped: boolean;
  /** The price comes from sales that are missing the cheap ones, so it may be too high. */
  mayBeHigh?: boolean;
  /** The watch was matched by its model name, since the title gives no number. */
  byName?: boolean;
}

/** What a watch should resell for: real sales, but never more than the cheapest US ask on Chrono24. */
export function resaleFor(comp: SavedComp | undefined, check: Chrono24Check | undefined, costs: ResaleCosts, now = Date.now()): Resale | null {
  const sold = comp ? provenPrice(comp, costs.sellOn) : null;
  const rival = check && checkIsFresh(check, now) ? check.usLow : undefined;
  if (rival !== undefined && (!sold || rival < sold.median)) return { price: rival, sold, capped: true };
  if (!sold) return null;
  const fromEbay = !sold.venue || sold.venue === "ebay";
  return { price: sold.median, sold, capped: false, ...(fromEbay && missingCheapSales(comp!) && { mayBeHigh: true }) };
}

export type Level = "proven" | "likely" | "rough";
export const LEVEL: Record<Level, string> = { proven: "Proven", likely: "Likely", rough: "Rough" };

/** Asking prices for one reference needed before they count as a good lead. */
const MANY_ASKS = 8;
const MANY_US_ASKS = 3;

/** How far to trust a deal's price: real sales, many asks for the same reference, or a rough guess. */
export function levelOf(d: { compBasis?: string; compCount?: number }, resale: Resale | null, check: Chrono24Check | undefined, now = Date.now()): Level {
  if (resale?.sold) return resale.mayBeHigh || resale.byName ? "likely" : "proven";
  if (check && checkIsFresh(check, now) && check.usN >= MANY_US_ASKS) return "likely";
  const sameRef = Boolean(d.compBasis) && !/^(?:same model|similar listings|model table|your saved)/.test(d.compBasis!);
  return sameRef && (d.compCount ?? 0) >= MANY_ASKS ? "likely" : "rough";
}

/**
 * Where a post the scanner couldn't price belongs now. Once you save a price it leaves "No price yet":
 * to Flips when it makes money, else to no filter at all (null), where only a search shows it.
 */
export function tabForUnpriced(price: number, resale: Resale | null, costs: ResaleCosts): "unpriced" | "flips" | null {
  if (!resale) return "unpriced";
  return profitAt(resale.price, price, costs) > 0 ? "flips" : null;
}

/** Real sales say it clears your profit. These go to the top. */
export function isProvenFlip(price: number, resale: Resale | null, costs: ResaleCosts): boolean {
  return Boolean(resale?.sold) && profitAt(resale!.price, price, costs) >= costs.profit;
}
