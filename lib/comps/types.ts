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
  /** Why it was auto-unticked (parts, unworn, other model, far-off price). */
  reason?: string;
}

/** What gets saved per reference. Numbers only. */
export interface SavedComp {
  key: string;
  /** What the owner searched, e.g. "Tudor 91450". */
  label: string;
  median: number;
  low: number;
  high: number;
  n: number;
  /** Unix ms when saved. */
  savedAt: number;
  /** Newest / oldest sale date in the batch (ISO), when known. */
  newestSale?: string;
  oldestSale?: string;
  /** Id of the CompSource that produced it ("paste" today). */
  source: string;
}

/**
 * Where sold prices come from. Today the only source is "paste" (the owner copies eBay's
 * sold results by hand). An approved eBay API or WatchCharts would add a source with
 * `fetch`, return CompSamples, and go through the same review/save path.
 */
export interface CompSource {
  id: string;
  label: string;
  /** "manual" sources need the owner to supply the data; "api" sources can fetch by themselves. */
  kind: "manual" | "api";
  fetch?(query: string): Promise<CompSample[]>;
}
