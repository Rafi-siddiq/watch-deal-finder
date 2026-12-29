export interface MaxPayInput {
  /** Expected resale price (the saved median). */
  resale: number;
  /** Selling fees as a fraction of the sale (eBay final value fee + payment, about 0.13-0.15). */
  feePct: number;
  /** Flat per-order fee, if any. */
  feeFlat?: number;
  /** Shipping you pay to send it to the buyer. */
  shipping: number;
  /** Profit you want after everything. */
  targetProfit: number;
}

/**
 * Highest price to pay and still hit the target profit:
 *   resale * (1 - fee%) - flat fee - shipping - target profit
 * Rounded down to $5. Never negative.
 */
export function maxPay(i: MaxPayInput): number {
  const raw = i.resale * (1 - i.feePct) - (i.feeFlat ?? 0) - i.shipping - i.targetProfit;
  return Math.max(0, Math.floor(raw / 5) * 5);
}

/** Same defaults the scanner's profit math uses (config/watchlist.json profit block). */
export const DEFAULT_MAXPAY = { feePct: 0.15, feeFlat: 0, shipping: 35, targetProfit: 150 };
