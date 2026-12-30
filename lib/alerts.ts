import { findComp, matchedByName } from "./comps/key";
import { DEFAULT_COSTS, profitAt } from "./comps/maxPay";
import { notAWatch } from "./comps/parse";
import { MIN_SALES, missingCheapSales, provenPrice } from "./comps/stats";
import type { SavedComp } from "./comps/types";
import type { EbayItemDetails } from "./ebay";
import type { RawListing } from "./types";
import { ebayDefect, excludedListing } from "./watchrecon";

/** Profit left even if it only sells for what the cheapest quarter sold for. */
const MIN_CAUTIOUS_PROFIT = 200;
/** And priced at no more than this share of what it usually sells for. */
const MAX_SHARE = 0.7;
/** Under this it is a typo, a part or a fake. */
const MIN_SHARE = 0.2;
const MIN_FEEDBACK = 10;
const MIN_POSITIVE_PCT = 97;
/** Older than this, a listing we haven't seen is a late arrival others have already looked at. */
const FRESH_MS = 30 * 60_000;

export interface Alert {
  id: string;
  title: string;
  message: string;
  url: string;
}

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** An alert when a listing is far under what that exact reference really sells for, else null. */
export function crazyDeal(l: RawListing, comps: Record<string, SavedComp>): Alert | null {
  if (!l.price || (l.sellerFeedback ?? 0) < MIN_FEEDBACK || (l.sellerPositivePct ?? 0) < MIN_POSITIVE_PCT) return null;
  if (/parts|not working/i.test(l.condition ?? "") || notAWatch(l.title) || excludedListing("reddit", l.title)) return null;
  const total = l.price + (l.shippingCost ?? 0);
  const info = { brand: "", model: "", title: l.title, price: total };
  const comp = findComp(info, comps);
  const sold = comp && provenPrice(comp, DEFAULT_COSTS.sellOn);
  if (!comp || !sold || sold.n < MIN_SALES || missingCheapSales(comp)) return null;
  const share = total / sold.median;
  if (share > MAX_SHARE || share < MIN_SHARE) return null;
  const prices = (sold.venue ? comp.venues[sold.venue]?.sales ?? [] : Object.values(comp.venues).flatMap((v) => v.sales)).map((s) => s.price).sort((a, b) => a - b);
  const low = profitAt(prices[Math.floor((prices.length - 1) / 4)], total, DEFAULT_COSTS);
  if (low < MIN_CAUTIOUS_PROFIT) return null;
  return {
    id: l.id,
    title: `${comp.label}: ${usd(total)}, sells for about ${usd(sold.median)}`,
    message: [
      `Profit ${usd(low)} to ${usd(profitAt(sold.median, total, DEFAULT_COSTS))} (${sold.n} sales).`,
      l.title,
      l.shippingCost === undefined && "Shipping isn't shown, so add it.",
      matchedByName(info, comp) && "Matched by name, so check the model number.",
      "Check the photos and description before you buy.",
    ].filter(Boolean).join("\n"),
    url: l.url.replace(/\?.*$/, ""),
  };
}

export interface AlertDeps {
  newest: () => Promise<RawListing[]>;
  /** false = already sold; null = couldn't tell. */
  available: (id: string) => Promise<boolean | null>;
  details: (id: string) => Promise<EbayItemDetails | null>;
  /** true the first time a listing is claimed, so a restarted job doesn't send it twice. */
  claim: (id: string) => Promise<boolean>;
  send: (a: Alert) => Promise<void>;
  now?: () => number;
}

/** One look at the newest listings. `seen` lives in memory for the whole job, so repeats cost nothing. */
export async function alertPass(comps: Record<string, SavedComp>, seen: Set<string>, deps: AlertDeps): Promise<{ fresh: number; priced: number; sent: number; full: boolean }> {
  const now = (deps.now ?? Date.now)();
  const listings = await deps.newest();
  const fresh = listings.filter((l) => !seen.has(l.id));
  // Nothing overlaps the last look: more was listed than one page holds, so some were missed.
  const full = seen.size > 0 && fresh.length > 0 && fresh.length === listings.length;
  let sent = 0;
  let priced = 0;
  for (const l of fresh) {
    if (findComp({ brand: "", model: "", title: l.title, price: l.price }, comps)) priced++;
    const alert = now - l.createdAt <= FRESH_MS ? crazyDeal(l, comps) : null;
    if (alert) {
      const [live, det] = await Promise.all([deps.available(l.id), deps.details(l.id)]);
      if (live !== false && !(det && ebayDefect(det)) && (await deps.claim(l.id))) {
        await deps.send(alert);
        sent++;
      }
    }
    // Only now: if sending failed, the next look tries this one again.
    seen.add(l.id);
  }
  return { fresh: fresh.length, priced, sent, full };
}
