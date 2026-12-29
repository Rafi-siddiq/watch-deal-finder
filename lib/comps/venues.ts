import type { Venue } from "./types";

export const VENUES: { id: Venue; label: string }[] = [
  { id: "ebay", label: "eBay" },
  { id: "chrono24", label: "Chrono24" },
  { id: "reddit", label: "Reddit" },
  { id: "mine", label: "My own sales" },
  { id: "other", label: "Other" },
];

export const venueLabel = (v: Venue): string => VENUES.find((x) => x.id === v)?.label ?? v;

/** Places to resell, with the usual cut each takes. The owner can overwrite the percent. */
export const SELL_ON: { id: Venue; label: string; feePct: number }[] = [
  { id: "chrono24", label: "Chrono24", feePct: 6.5 },
  { id: "ebay", label: "eBay", feePct: 15 },
  { id: "reddit", label: "Reddit", feePct: 3.5 },
];
