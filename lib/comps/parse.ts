import type { Candidate } from "./types";
import { refTokens } from "./key.ts";

const NOT_WORKING = /\b(?:for parts|parts only|parts or repair|(?:for|needs) repair|not working|non[- ]?working|doesn'?t work|broken|defective|as[- ]is|untested|spares)\b/i;
const NOT_REAL = /\b(?:replica|homage|fake)\b/i;
const LOT = /\b(?:lot of|bundle|\d+ ?pcs)\b/i;
const PIECE_ONLY = /\b(?:strap|band|bracelet|box(?:es)?|case|dial|movement|bezel|crystal|links?|papers|manual|clasp|buckle)\s+only\b/i;
/** Accessory words also appear in real watch titles ("sapphire crystal", "leather strap"), so they
 *  only count against a title that has nothing saying it is a whole watch. */
const ACCESSORY = /\b(?:strap|band|bracelet|links?|clasp|buckle|crystal|bezel|booklet|manual|pouch|empty box|watch box)\b/i;
/** "with ... bracelet" / "on a strap" describes a watch and what it comes with. */
const COMES_WITH = /(?:\bwith|\bw\/?|\bon)\s(?:\S+\s){0,5}(?:strap|band|bracelet)\b/i;
const WHOLE_WATCH = /\b(?:watch|wristwatch|automatic|auto|quartz|chronograph|dial|\d{2}(?:\.\d)?\s?mm|full set)\b/i;
/** Comps are for used watches; unworn ones sell higher. */
const UNWORN = /\b(?:unworn|bnib|nos|new old stock)\b|\bnew\b(?!\s+(?:strap|band|battery|crystal|bracelet))/i;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_DATE = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/i;
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/;
const SLASH_DATE = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/;

function toIso(line: string): string | undefined {
  const iso = line.match(ISO_DATE);
  if (iso) return iso[0];
  const m = line.match(MONTH_DATE);
  if (m) return `${m[3]}-${String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  const s = line.match(SLASH_DATE);
  if (s) return `${s[3]}-${s[1].padStart(2, "0")}-${s[2].padStart(2, "0")}`;
  return undefined;
}

const DOLLARS = /\$\s?(\d[\d,]*(?:\.\d{1,2})?)/;
const dollars = (s: string): number | undefined => {
  const m = s.match(DOLLARS);
  return m ? Number(m[1].replace(/,/g, "")) : undefined;
};
const cents = (n: number) => Math.round(n * 100) / 100;

function sale(title: string, item: number, shipping: number | undefined, soldDate?: string, qty = 1): Candidate {
  return { title, price: cents(item + (shipping ?? 0)), shipping: shipping || undefined, qty, soldDate, include: true };
}

/** Marks the start of each row when eBay's Product Research (Terapeak) table is copied. */
const RESEARCH_MARK = /^,?\s*preview full size image$/i;

/**
 * Product Research rows copy as: title, ", preview full size image", title, "Edit", avg price,
 * format, avg shipping, "N% Free shipping", units sold, item sales, bids, last sold date.
 */
function parseResearch(lines: string[]): Candidate[] {
  const out: Candidate[] = [];
  const marks = lines.flatMap((l, i) => (RESEARCH_MARK.test(l) ? [i] : []));
  marks.forEach((at, k) => {
    // The next row's title sits just above its marker, so stop one line short of it.
    const row = lines.slice(at + 1, k + 1 < marks.length ? marks[k + 1] - 1 : undefined);
    const title = row[0] ?? lines[at - 1] ?? "";
    const cells = row.slice(1);
    const priceAt = cells.findIndex((c) => /^\$/.test(c));
    if (priceAt < 0) return;
    const shipAt = cells.findIndex((c, i) => i > priceAt && /^\$/.test(c));
    const freeAt = cells.findIndex((c) => /free shipping/i.test(c));
    const qty = freeAt >= 0 ? cells.slice(freeAt + 1).find((c) => /^\d[\d,]*$/.test(c)) : undefined;
    const date = cells.map(toIso).find(Boolean);
    const shipping = shipAt >= 0 && (freeAt < 0 || shipAt < freeAt) ? dollars(cells[shipAt]) : undefined;
    out.push(sale(title, dollars(cells[priceAt])!, shipping, date, qty ? Number(qty.replace(/,/g, "")) : 1));
  });
  return out;
}

/** Lines on eBay's sold search page that are never a title. */
const NOISE =
  /^(?:sold\b|ended\b|free |best offer|or best offer|buy it now|pre-owned|brand new|new \(|open box|opens in|sponsored|results?\b|sort\b|filter|shipping|watch(?:list)?$|see |seller|located in|from |view similar|sell one|customs|authenticity|\d+ (?:bids?|watchers?|sold)\b|.*\(\d[\d,]*\)\s+[\d.]+%)/i;

/** eBay's sold search page, or any table with a title and a price. */
function parsePage(lines: string[]): Candidate[] {
  const out: Candidate[] = [];
  let title = "";
  let date: string | undefined;
  for (const line of lines) {
    const amount = dollars(line);
    // "+$25.00 shipping" / "$25.00 delivery" belongs to the sale just read.
    if (amount !== undefined && /shipping|delivery|postage/i.test(line) && line.length < 45) {
      const last = out[out.length - 1];
      if (last && last.shipping === undefined) {
        last.shipping = amount;
        last.price = cents(last.price + amount);
      }
      continue;
    }
    if (amount !== undefined) {
      const words = line.replace(new RegExp(DOLLARS.source, "g"), " ").replace(SLASH_DATE, " ").replace(MONTH_DATE, " ").replace(/\s+/g, " ").trim();
      const inline = words.length > 12 && !NOISE.test(words);
      if (inline || title) out.push(sale(inline ? words : title, amount, undefined, toIso(line) ?? date));
      title = "";
      date = undefined;
      continue;
    }
    const d = toIso(line);
    if (d) date = d;
    else if (line.length > 8 && /[a-z]{3}/i.test(line) && !NOISE.test(line)) title = line;
  }
  return out;
}

/** "1400, 1350, $1,450" with no words at all. */
function parseTyped(text: string): Candidate[] {
  return (text.match(/\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?/g) ?? []).map((n) => sale("Typed price", Number(n.replace(/,/g, "")), undefined));
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function problemWith(title: string, ref?: string): string | undefined {
  if (NOT_WORKING.test(title)) return "Parts or not working";
  if (NOT_REAL.test(title)) return "Not genuine";
  if (LOT.test(title)) return "Lot of several";
  if (PIECE_ONLY.test(title) || (ACCESSORY.test(title) && !WHOLE_WATCH.test(title) && !COMES_WITH.test(title))) return "Accessory, not a watch";
  if (ref && !title.toLowerCase().includes(ref)) {
    const other = refTokens(title)[0];
    if (other) return `Different model (${other.toUpperCase()})`;
  }
  if (UNWORN.test(title)) return "Unworn, sells higher than used";
  return undefined;
}

/**
 * Turn a paste (eBay Product Research, eBay's sold search page, or typed prices) into sales
 * for the owner to review. Nothing is saved here, and every line can be ticked or unticked.
 */
export function parseSoldPaste(text: string, opts: { ref?: string } = {}): Candidate[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const typed = !/[a-z]{3}/i.test(text);
  const found = (typed ? parseTyped(text) : lines.some((l) => RESEARCH_MARK.test(l)) ? parseResearch(lines) : parsePage(lines)).filter(
    (c) => c.price >= 20 && c.price <= 500_000
  );

  if (!typed) {
    const ref = opts.ref?.toLowerCase();
    for (const c of found) {
      c.reason = problemWith(c.title, ref);
      c.include = !c.reason;
    }
  }
  const kept = found.filter((c) => c.include);
  if (kept.length >= 4) {
    const m = median(kept.map((c) => c.price));
    for (const c of kept) {
      if (c.price > m * 2.5 || c.price < m / 2.5) {
        c.include = false;
        c.reason = "Price far from the rest";
      }
    }
  }
  return found;
}
