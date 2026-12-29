import { brandIn, keyFromQuery, rawRefs } from "./key.ts";
import { notAWholeWatch } from "./parse.ts";

/** What one copied Chrono24 page says about a watch: asking prices only, no seller names or links. */
export interface Chrono24Check {
  key: string;
  label: string;
  /** Unix ms when the page was copied. */
  at: number;
  /** Cheapest and middle US ask, shipping included when the page shows it. Missing when nobody in the US has one. */
  usLow?: number;
  usMedian?: number;
  usN: number;
  /** Cheapest ask anywhere. */
  low: number;
  n: number;
  /** Listings on the pages not copied that could be cheaper. 0 when the page was complete or sorted by price. */
  unread: number;
}

/** Asking prices move, so a check only counts for this long. */
export const CHECK_GOOD_FOR_DAYS = 14;

export const isChrono24Page = (text: string) => /chrono24/i.test(text) && /\d[\d,.]* listings? including promoted/i.test(text);

export function checkIsFresh(c: Chrono24Check, now = Date.now()): boolean {
  return now - c.at < CHECK_GOOD_FOR_DAYS * 86_400_000;
}

/** Price, then shipping, then the seller's country, each on its own line. */
const LISTING = /(?:^|\n)[ \t]*\$[ \t]?(\d[\d,]*)\s*\n\s*(?:\+[ \t]*\$[ \t]?(\d[\d,]*) for shipping|Free shipping|Plus shipping)\s*\n\s*([A-Z]{2})[ \t]*(?=\n|$)/g;

/** Reads a copied Chrono24 results page for one watch, or says why it can't be used. */
export function readChrono24(raw: string, key: string, label: string, now = Date.now()): { check: Chrono24Check } | { problem: string } {
  const text = raw.replace(/\r/g, "").replace(/\u00a0/g, " ");
  const total = Number(text.match(/(\d[\d,]*) listings? including promoted/i)?.[1].replace(/,/g, "") ?? 0);
  // Below the results are ads for other watches.
  const results = text.split(/Our Recommendations for You|More Information About/)[0].split(/\bSort by\b/).at(-1)!;
  // Some references only read as one next to their brand (Oris 7551). Grand Seiko adds a G or J: SBGP005G.
  const brand = brandIn(label) ?? "";
  const refsIn = (s: string) => rawRefs(`${brand} ${s}`).map((r) => keyFromQuery(`${brand} ${r.replace(/^(sb[a-z]{2}\d{3})[gj]$/, "$1")}`));
  const isIt = (s: string) => refsIn(s).includes(key);
  const pageRef = text.match(/Reference number[ \t:]+([^\n]+)/i)?.[1];
  if (pageRef && refsIn(pageRef).length && !isIt(pageRef)) return { problem: `That page is for ${pageRef.trim()}, not ${label}. Copy the ${label} page.` };

  const asks: { price: number; country: string }[] = [];
  let from = 0;
  for (const m of results.matchAll(LISTING)) {
    const title = results.slice(from, m.index);
    from = m.index + m[0].length;
    if (notAWholeWatch(title)) continue;
    // A page for one reference lists only that watch. A plain search can mix in others.
    if (!(pageRef && isIt(pageRef)) && !isIt(title)) continue;
    asks.push({ price: Number(m[1].replace(/,/g, "")) + Number(m[2]?.replace(/,/g, "") ?? 0), country: m[3] });
  }
  if (!asks.length) {
    return { problem: /[€£¥]\s?\d|\d\s?(?:€|CHF)/.test(results) ? "Those prices aren't in US dollars. Switch Chrono24 to USD, then copy it again." : `No ${label} listings on that page.` };
  }
  const sorted = (list: typeof asks) => list.map((a) => a.price).sort((a, b) => a - b);
  const us = sorted(asks.filter((a) => a.country === "US"));
  // Sorted cheapest first, the pages not copied only hold dearer ones.
  const cheapestFirst = asks.length > 5 && asks[0].price < asks.at(-1)!.price && !asks.slice(1).some((a, i) => a.price < asks[i].price * 0.9);
  const mid = Math.floor(us.length / 2);
  return {
    check: {
      key,
      label,
      at: now,
      ...(us.length ? { usLow: us[0], usMedian: Math.round(us.length % 2 ? us[mid] : (us[mid - 1] + us[mid]) / 2) } : {}),
      usN: us.length,
      low: sorted(asks)[0],
      n: asks.length,
      unread: cheapestFirst ? 0 : Math.max(0, total - asks.length),
    },
  };
}
