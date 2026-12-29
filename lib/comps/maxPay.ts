import type { Venue } from "./types";

/** What it costs you to resell, editable on the Sold prices page and kept on the device. */
export interface ResaleCosts {
  /** Where you resell. Decides the usual fee and which saved sales count most. */
  sellOn: Venue;
  /** Selling fees as a percent of the sale (see SELL_ON for the usual cut). */
  feePct: number;
  /** What you pay to ship it to your buyer. */
  shipping: number;
  /** Profit you want left over. */
  profit: number;
}

/** The owner sells mostly on Chrono24. Shipping and profit match config/watchlist.json. */
export const DEFAULT_COSTS: ResaleCosts = { sellOn: "chrono24", feePct: 6.5, shipping: 35, profit: 150 };

/** Profit if you buy at `price` and it sells for `resale`. */
export function profitAt(resale: number, price: number, c: ResaleCosts): number {
  return Math.round(resale * (1 - c.feePct / 100) - c.shipping - price);
}

/** Highest price to pay and still clear the profit: resale - fees - shipping - profit, rounded down to $5. */
export function maxPay(resale: number, c: ResaleCosts): number {
  const raw = resale * (1 - c.feePct / 100) - c.shipping - c.profit;
  return Math.max(0, Math.floor(raw / 5) * 5);
}
