import type { Candidate } from "./types";

/** Listings that are not one complete working watch of the right kind. */
const JUNK =
  /\b(?:for parts|parts only|parts or repair|spares?|repair|not working|non[- ]?working|doesn'?t work|broken|as[- ]is|untested|lot of|lots?|bundle|strap|band only|bracelet only|links?|clasp|buckle|box only|empty box|case only|dial only|movement only|crystal|bezel only|manual|booklet|papers only|display|replica|homage|fake|custom|mod)\b/i;

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";
const DATE_RE = new RegExp(`\\b(${MONTHS})[a-z]*\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`, "i");
const ISO_RE = /\b(\d{4})-(\d{2})-(\d{2})\b/;
const SLASH_RE = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/;

/** A price-looking token: $1,400.00 or 1,400 or 1400. */
const PRICE_TOKEN = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?/g;
const BARE_PRICE = /^\s*(?:\$\s?)?(\d{1,3}(?:,\d{3})+|\d{2,6})(?:\.(\d{2}))?\s*$/;

/** Words that mean a line is page chrome or shipping, not a title. */
const NOISE =
  /^(?:sold|ended|free shipping|free returns|best offer|buy it now|or best offer|pre-owned|brand new|opens in a new|sponsored|results?|sort|filter|shipping|watch(?:list)?|see details|seller|\d+ (?:bids?|watchers?)|[\d.,]+%)\b/i;

function toIso(line: string): string | undefined {
  let m = line.match(ISO_RE);
  if (m) return m[0];
  m = line.match(DATE_RE);
  if (m) {
    const mon = MONTHS.split("|").indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
    return `${m[3]}-${String(mon).padStart(2, "0")}-${String(Number(m[2])).padStart(2, "0")}`;
  }
  m = line.match(SLASH_RE);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return undefined;
}

const num = (whole: string, cents?: string) => Number(whole.replace(/,/g, "")) + (cents ? Number(cents) / 100 : 0);

/** Other reference-looking tokens in a title (used to spot a different model). */
function refTokens(text: string): string[] {
  const out = text.match(/\b\d{3,4}(?:\.\d{2,3}){1,5}\b|\b[A-Z]{2,4}\d{3,5}[A-Z]?\b|\b\d{4,6}[A-Z]{1,2}\b|\b\d{5}\b/g) ?? [];
  return out.map((t) => t.toLowerCase());
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Turn whatever the owner pasted (eBay sold search page, Terapeak table, or just typed
 * prices) into candidate sales for review. Nothing here is saved or trusted: every
 * line can be unticked in the UI. Auto-unticks parts/straps/lots/broken, a different
 * reference number in the title, and prices far from the rest.
 */
export function parseSoldPaste(text: string, opts: { ref?: string } = {}): Candidate[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const found: Candidate[] = [];
  let title = "";
  let date: string | undefined;

  const push = (price: number, t: string, d?: string) => {
    if (price < 20 || price > 500_000) return;
    found.push({ title: t || "(typed price)", price, soldDate: d, include: true });
  };

  for (const line of lines) {
    const d = toIso(line);
    if (d) date = d;

    // A line that is only a price: pairs with the title above it.
    const bare = line.match(BARE_PRICE);
    if (bare && (line.includes("$") || lines.length === 1 || !title || bare[1].replace(/,/g, "").length >= 3)) {
      // Plain numbers on their own count as typed prices only when there is no title context.
      if (line.includes("$") || !title) {
        push(num(bare[1], bare[2]), title, date);
        title = "";
        date = undefined;
        continue;
      }
    }

    // Typed list: "1400, 1350, $1,450 1500" with no words.
    if (!/[a-z]{3,}/i.test(line.replace(/\b(?:usd)\b/i, ""))) {
      const nums = line.match(/\$?\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\$?\d{2,6}(?:\.\d{2})?/g) ?? [];
      if (nums.length && !d) {
        for (const n of nums) {
          const m = n.replace(/[$,]/g, "");
          push(Number(m), "", date);
        }
        continue;
      }
    }

    // Shipping and "was" prices are not the sale price.
    const priceMatches = [...line.matchAll(PRICE_TOKEN)].filter((m) => {
      const before = line.slice(Math.max(0, m.index! - 12), m.index!).toLowerCase();
      const after = line.slice(m.index! + m[0].length, m.index! + m[0].length + 14).toLowerCase();
      return !/\+\s*$/.test(before) && !/shipping|delivery|postage/.test(after) && !/was\s*$/.test(before);
    });
    const withText = line.replace(PRICE_TOKEN, " ").trim();
    if (priceMatches.length && /[a-z]{3,}/i.test(withText) && !NOISE.test(withText) && withText.length > 12) {
      // Title and price share a line (table row).
      push(num(priceMatches[0][1], priceMatches[0][2]), withText.replace(/\s{2,}/g, " "), date);
      title = "";
      date = undefined;
      continue;
    }

    if (!priceMatches.length && /[a-z]{3,}/i.test(line) && !NOISE.test(line) && !d && line.length > 8) title = line;
  }

  // Auto-untick.
  const ref = opts.ref?.toLowerCase();
  for (const c of found) {
    if (JUNK.test(c.title)) {
      c.include = false;
      c.reason = "parts, strap, lot or not a working watch";
    } else if (ref) {
      const others = refTokens(c.title).filter((t) => t !== ref && !ref.includes(t) && !t.includes(ref));
      if (others.length && !c.title.toLowerCase().includes(ref)) {
        c.include = false;
        c.reason = `different model (${others[0]})`;
      }
    }
  }
  const keep = found.filter((c) => c.include).map((c) => c.price);
  if (keep.length >= 4) {
    const m = median(keep);
    for (const c of found) {
      if (c.include && (c.price > m * 2.5 || c.price < m / 2.5)) {
        c.include = false;
        c.reason = "price far from the rest";
      }
    }
  }
  return found;
}
