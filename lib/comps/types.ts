/** One sold sale, reduced to what we keep: no seller names, no item links, no photos. */
export interface CompSample {
  title: string;
  /** What the buyer paid in USD: item price plus shipping, when the paste shows shipping. */
  price: number;
  /** Units sold at this price (Terapeak groups repeat sales of one listing). Default 1. */
  qty?: number;
  /** ISO date (YYYY-MM-DD) the item sold, when the paste included one. */
  soldDate?: string;
}

/** A parsed sale from a paste, before the owner reviews it. */
export interface Candidate extends CompSample {
  /** Part of `price` that was shipping, for display. */
  shipping?: number;
  /** true = counted in the stats unless the owner unticks it. */
  include: boolean;
  /** The page it came from only showed used watches. */
  used?: boolean;
  /** Why it was auto-unticked (parts, unworn, other model, far-off price). */
  reason?: string;
}

/** Where a sale happened. "mine" is the owner's own sales. */
export type Venue = "ebay" | "chrono24" | "reddit" | "mine" | "other";

export interface VenueSales {
  /** Unix ms when these were last saved. */
  savedAt: number;
  sales: Pick<CompSample, "price" | "qty" | "soldDate">[];
}

export interface PriceStats {
  median: number;
  low: number;
  high: number;
  n: number;
  /** Newest / oldest sale date (ISO), when known. */
  newestSale?: string;
  oldestSale?: string;
}

/** What gets saved per reference: prices and dates only, kept apart by where they sold. Stats cover all of them. */
export interface SavedComp extends PriceStats {
  key: string;
  /** What the owner searched, e.g. "Tudor 91450". */
  label: string;
  /** Unix ms when anything was last saved. */
  savedAt: number;
  venues: Partial<Record<Venue, VenueSales>>;
}
