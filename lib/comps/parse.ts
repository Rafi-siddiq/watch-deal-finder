import type { Candidate } from "./types";
import { brandIn, refFromText, refTokens } from "./key.ts";

const NOT_WORKING = /\b(?:for parts|parts only|parts or repair|(?:for|needs) repair|not working|non[- ]?working|doesn'?t work|broken|defective|as[- ]is|untested|spares)\b/i;
const NOT_REAL = /\b(?:replica|homage|fake)\b/i;
const LOT = /\b(?:lot of|bundle|\d+ ?pcs)\b/i;
const PIECE_ONLY = /\b(?:strap|band|bracelet|box(?:es)?|case|dial|movement|bezel|crystal|links?|papers|manual|clasp|buckle)\s+only\b/i;
/** Accessory words also appear in real watch titles ("sapphire crystal", "leather strap"), so they
 *  only count against a title that has nothing saying it is a whole watch. */
const ACCESSORY = /\b(?:strap|band|bracelet|links?|clasp|buckle|crystal|bezel|booklet|manual|pouch|empty box|watch box)\b/i;
/** Small parts whose titles name the watch they fit. */
const SPARE = /\b(?:gasket|(?:battery|strap|band|bracelet|crystal|links?|buckle|clasp|bezel|case ?back|crown|hands?)\s+(?:for|fits?))\b/i;
/** "with ... bracelet" / "on a strap" describes a watch and what it comes with. */
const COMES_WITH = /(?:\bwith|\bw\/?|\bon)\s(?:\S+\s){0,5}(?:strap|band|bracelet)\b/i;
const WHOLE_WATCH = /\b(?:watch|wristwatch|automatic|auto|quartz|chronograph|dial|\d{2}(?:\.\d)?\s?mm|full set)\b/i;
/** Comps are for used watches; unworn ones sell higher. */
const UNWORN = /\b(?:unworn|bnib|nos|new old stock)\b|\bnew\b(?!\s+(?:strap|band|battery|crystal|bracelet))/i;

/** One eBay listing that sold this many is a dealer's new stock, not a used watch. */
const DEALER_QTY = 3;
const DEALER = "from one listing, so new from a dealer";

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

/** Rows on Product Research's Active tab show "Free shipping" or "+$35.00 shipping"; Sold rows show "0% Free shipping". */
const STILL_FOR_SALE = /^(?:free shipping|\+\$[\d,.]+ shipping)$/i;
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
    if (priceAt < 0 || cells.some((c) => STILL_FOR_SALE.test(c))) return;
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
      const inline = (words.length > 12 || refTokens(words).length > 0) && !NOISE.test(words);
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

/** Why a title isn't one whole, genuine, working watch. */
export function notAWatch(title: string): string | undefined {
  if (NOT_WORKING.test(title)) return "Parts or not working";
  if (NOT_REAL.test(title)) return "Not genuine";
  if (LOT.test(title)) return "Lot of several";
  if (SPARE.test(title) || PIECE_ONLY.test(title) || (ACCESSORY.test(title) && !WHOLE_WATCH.test(title) && !COMES_WITH.test(title))) return "Accessory, not a watch";
  return undefined;
}

function problemWith(title: string, ref?: string): string | undefined {
  const bad = notAWatch(title);
  if (bad) return bad;
  if (ref && !title.toLowerCase().includes(ref)) {
    const refs = refTokens(title);
    const other = refs.includes(ref) ? undefined : refs[0];
    if (other) return `Different model (${other.toUpperCase()})`;
  }
  if (UNWORN.test(title)) return "Unworn, sells higher than used";
  return undefined;
}

/** Every sale in a paste, not yet judged. Whole eBay pages are read one by one, each with its own filters. */
function readSales(text: string): Candidate[] {
  const pages = text.split(/^(?=Skip to main content)/m).filter((p) => p.trim());
  return pages.flatMap((p) => {
    const used = usedOnly(p);
    return readPage(p).map((c) => (used ? { ...c, used } : c));
  });
}

function readPage(text: string): Candidate[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const found = isTyped(text) ? parseTyped(text) : lines.some((l) => RESEARCH_MARK.test(l)) ? parseResearch(lines) : parsePage(lines);
  return found.filter((c) => c.price >= 20 && c.price <= 500_000);
}

const isTyped = (text: string) => !/[a-z]{3}/i.test(text);

/** Untick sales far from the typical price (parts, sets, typos). */
function dropOutliers(rows: Candidate[]): void {
  const kept = rows.filter((c) => c.include);
  if (kept.length < 4) return;
  const m = median(kept.map((c) => c.price));
  for (const c of kept) {
    if (c.price > m * 2.5 || c.price < m / 2.5) {
      c.include = false;
      c.reason = "Price far from the rest";
    }
  }
}

/** eBay research was filtered to used conditions only, so a listing that sold many is still used. */
function usedOnly(text: string): boolean {
  const chips = text.match(/condition filter[^\n]*\n([\s\S]*?)\n\s*sold\s*active/i)?.[1].split("\n").map((l) => l.trim()) ?? [];
  return chips.some((l) => /^(?:used|pre-?owned|very good|good|acceptable)$/i.test(l)) && !chips.some((l) => /^(?:brand )?new\b/i.test(l));
}

function judge(rows: Candidate[], ref?: string): void {
  for (const c of rows) {
    c.reason = problemWith(c.title, ref) ?? (!c.used && (c.qty ?? 1) >= DEALER_QTY ? `${c.qty} sold ${DEALER}` : undefined);
    c.include = !c.reason;
  }
}

/** True when sales were found but every watch among them is new, so there is no used price. */
/** Parts, broken watches and replicas, going by the title. */
export const notAWholeWatch = (title: string) => NOT_WORKING.test(title) || NOT_REAL.test(title) || PIECE_ONLY.test(title) || SPARE.test(title);

export function onlyNewWatches(rows: Candidate[]): boolean {
  return !rows.some((r) => r.include) && rows.some((r) => r.reason?.endsWith(DEALER) || r.reason?.startsWith("Unworn"));
}

/** True for a copied eBay research page, sold or active. */
export const isResearchPage = (text: string) => /preview full size image/i.test(text);

/** True when a paste is eBay research's Active tab: watches still for sale, so no sold prices. */
export function isForSalePaste(text: string): boolean {
  return /avg listing price|total active listings/i.test(text) && !/avg sold price/i.test(text);
}

/**
 * Turn a paste (eBay Product Research, eBay's sold search page, or typed prices) into sales
 * for the owner to review. Nothing is saved here, and every line can be ticked or unticked.
 */
export function parseSoldPaste(text: string, opts: { ref?: string } = {}): Candidate[] {
  if (isForSalePaste(text)) return [];
  const found = readSales(text);
  if (!isTyped(text)) judge(found, opts.ref?.toLowerCase());
  dropOutliers(found);
  return found;
}

export interface WatchGroup {
  key: string;
  label: string;
  rows: Candidate[];
}

/**
 * Split a paste of many different watches (a whole brand's sold results) by reference number.
 * Sales with no reference in the title can't be placed, so they are handed back separately.
 */
export function parseManyWatches(text: string): { groups: WatchGroup[]; unplaced: Candidate[] } {
  if (isForSalePaste(text) || isTyped(text)) return { groups: [], unplaced: [] };
  const byRef = new Map<string, Candidate[]>();
  const seen = new Set<string>();
  const unplaced: Candidate[] = [];
  for (const c of readSales(text)) {
    // The same page pasted twice counts once.
    const id = `${c.title}|${c.price}|${c.soldDate ?? ""}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const ref = refFromText(c.title);
    if (!ref) unplaced.push(c);
    else byRef.set(ref, [...(byRef.get(ref) ?? []), c]);
  }
  const groups = [...byRef].map(([ref, rows]) => {
    judge(rows, ref);
    const counts = new Map<string, number>();
    for (const r of rows) {
      const b = brandIn(r.title);
      if (b) counts.set(b, (counts.get(b) ?? 0) + 1);
    }
    const brand = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (/^l\d\.\d{3}/.test(ref) ? "Longines" : undefined);
    for (const r of rows) {
      const b = brandIn(r.title);
      if (r.include && brand && b && b !== brand) {
        r.include = false;
        r.reason = `Different brand (${b})`;
      }
    }
    dropOutliers(rows);
    return { key: `ref:${ref}`, label: `${brand ? `${brand} ` : ""}${ref.toUpperCase()}`, rows };
  });
  return { groups: groups.sort((a, b) => b.rows.length - a.rows.length), unplaced };
}
