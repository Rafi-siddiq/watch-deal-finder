/** What it costs you to resell, editable on the Sold prices page and kept on the device. */
export interface ResaleCosts {
  /** Selling fees as a percent of the sale (eBay is about 13-15). */
  feePct: number;
  /** What you pay to ship it to your buyer. */
  shipping: number;
  /** Profit you want left over. */
  profit: number;
}

/** Same defaults as the scanner's profit math (config/watchlist.json profit block). */
export const DEFAULT_COSTS: ResaleCosts = { feePct: 15, shipping: 35, profit: 150 };

/** Highest price to pay and still clear the profit: resale - fees - shipping - profit, rounded down to $5. */
export function maxPay(resale: number, c: ResaleCosts): number {
  const raw = resale * (1 - c.feePct / 100) - c.shipping - c.profit;
  return Math.max(0, Math.floor(raw / 5) * 5);
}
