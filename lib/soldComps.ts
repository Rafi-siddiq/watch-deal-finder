import { cacheGetJson, cacheSetJson, spendAdd, spendGet } from "./redis";

/**
 * Real sold prices from eBay via an Apify "sold listings" actor.
 *
 * eBay's own sold-data API (Marketplace Insights) is invite-only and its older
 * Finding API is gone, so this is the practical route. It costs money per result,
 * so everything here is built to spend as little as possible:
 *  - results are cached per query for CACHE_DAYS;
 *  - a monthly dollar cap (APIFY_MONTHLY_BUDGET, default $3) is checked BEFORE a run
 *    and the estimated cost is added after;
 *  - runs are small (default 30 results).
 * Needs APIFY_TOKEN. Without it, getSoldComps throws a clear error.
 */

const ACTOR = process.env.APIFY_SOLD_ACTOR || "caffein.dev~ebay-sold-listings";
const WRISTWATCH_CATEGORY = "31387";
const CACHE_DAYS = 7;
/** Listed price per result for this actor on the free tier (USD); close to the real bill. */
const COST_PER_RESULT = Number(process.env.APIFY_COST_PER_RESULT) || 0.004;
/** Each run also bills a small start fee; assumed about one GB-event. */
const COST_PER_RUN = Number(process.env.APIFY_COST_PER_RUN) || 0.01;
const RUN_TIMEOUT_MS = 55_000;

export interface SoldSale {
  title: string;
  /** Item price (without shipping) in USD. */
  price: number;
  shipping?: number;
  soldDate?: string;
  url?: string;
}

export interface SoldComps {
  query: string;
  /** Sales kept after dropping lots, parts, accessories and outliers. */
  n: number;
  /** How many raw results the scraper returned before filtering. */
  rawCount: number;
  median?: number;
  low25?: number;
  high75?: number;
  min?: number;
  max?: number;
  days: number;
  /** Newest first, up to 10, so the owner can click through and check. */
  recent: SoldSale[];
  fetchedAt: string;
  cached: boolean;
  note?: string;
}

const monthKey = () => new Date().toISOString().slice(0, 7);
const cacheKey = (q: string, days: number) => `soldcomps:${days}:${q.toLowerCase().replace(/\s+/g, " ").trim()}`;

const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))];

/** Titles that are not a single complete watch sale. */
const NOT_A_WATCH =
  /\b(?:lot of|lots|bundle|parts?\s*(?:only|or repair)|for parts|not working|non[- ]?working|as[- ]is|repair|strap|band only|bracelet only|box only|watch box|case only|dial only|movement only|crystal|bezel only|manual|links?)\b/i;

function num(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v.replace(/[^0-9.]/g, ""));
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return num(o.value ?? o.amount ?? o.price);
  }
  return undefined;
}

/** Pull the fields we need from one scraper record; field names differ between actors, so be forgiving. */
export function toSale(r: Record<string, unknown>): SoldSale | null {
  const title = String(r.title ?? r.name ?? "").trim();
  const price = num(r.soldPrice ?? r.price ?? r.sold_price ?? r.itemPrice ?? r.currentPrice);
  if (!title || price === undefined) return null;
  return {
    title,
    price,
    shipping: num(r.shippingPrice ?? r.shipping ?? r.shippingCost),
    soldDate: String(r.soldDate ?? r.endedAt ?? r.endDate ?? r.dateSold ?? r.sold_date ?? "") || undefined,
    url: String(r.url ?? r.itemUrl ?? r.link ?? "") || undefined,
  };
}

/** Clean raw results and compute the price band. Pure, so it can be tested without any network. */
export function summarizeSold(query: string, raw: Record<string, unknown>[], days: number): Omit<SoldComps, "fetchedAt" | "cached"> {
  const sales = raw.map(toSale).filter((s): s is SoldSale => s !== null && !NOT_A_WATCH.test(s.title));
  // Drop outliers more than 2.5x away from the rough median of what's left (one lot can wreck a median).
  const first = sales.map((s) => s.price).sort((a, b) => a - b);
  const rough = first.length ? quantile(first, 0.5) : 0;
  const kept = rough ? sales.filter((s) => s.price >= rough / 2.5 && s.price <= rough * 2.5) : sales;
  const prices = kept.map((s) => s.price).sort((a, b) => a - b);
  const byDate = [...kept].sort((a, b) => (Date.parse(b.soldDate ?? "") || 0) - (Date.parse(a.soldDate ?? "") || 0));
  const out: Omit<SoldComps, "fetchedAt" | "cached"> = {
    query,
    n: prices.length,
    rawCount: raw.length,
    days,
    recent: byDate.slice(0, 10),
  };
  if (prices.length >= 3) {
    out.median = quantile(prices, 0.5);
    out.low25 = quantile(prices, 0.25);
    out.high75 = quantile(prices, 0.75);
    out.min = prices[0];
    out.max = prices[prices.length - 1];
  } else {
    out.note = `Only ${prices.length} usable sale(s) found; too few for a reliable median. Try a broader query or more days.`;
  }
  return out;
}

export function soldCompsConfigured(): boolean {
  return Boolean(process.env.APIFY_TOKEN);
}

export async function getSoldComps(
  query: string,
  opts: { days?: number; count?: number; refresh?: boolean } = {},
): Promise<SoldComps> {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw new Error("APIFY_TOKEN is not set, so sold prices are not available yet.");
  const q = query.trim();
  if (q.length < 2) throw new Error("query is required");
  const days = Math.max(7, Math.min(90, Math.floor(opts.days ?? 60)));
  const count = Math.max(10, Math.min(60, Math.floor(opts.count ?? 30)));

  const key = cacheKey(q, days);
  if (!opts.refresh) {
    const hit = await cacheGetJson<SoldComps>(key).catch(() => null);
    if (hit) return { ...hit, cached: true };
  }

  // Check the monthly cap before spending anything.
  const budget = Number(process.env.APIFY_MONTHLY_BUDGET) || 3;
  const spentKey = `soldcomps:spend:${monthKey()}`;
  const spent = await spendGet(spentKey).catch(() => 0);
  const estimate = COST_PER_RUN + count * COST_PER_RESULT;
  if (spent + estimate > budget) {
    throw new Error(`Monthly sold-price budget reached ($${spent.toFixed(2)} of $${budget} used). Raise APIFY_MONTHLY_BUDGET to continue.`);
  }

  const res = await fetch(`https://api.apify.com/v2/acts/${ACTOR}/run-sync-get-dataset-items?timeout=50`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ keywords: [q], categoryId: WRISTWATCH_CATEGORY, ebaySite: "ebay.com", daysToScrape: days, count }),
    signal: AbortSignal.timeout(RUN_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Apify ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  const raw = (await res.json()) as Record<string, unknown>[];
  const items = Array.isArray(raw) ? raw : [];

  // Count the cost even when the run returned little: the run itself was billed.
  await spendAdd(spentKey, COST_PER_RUN + items.length * COST_PER_RESULT, 40 * 86400).catch(() => {});

  const result: SoldComps = { ...summarizeSold(q, items, days), fetchedAt: new Date().toISOString(), cached: false };
  // Don't cache thin runs for a week; a retry later may work (for example if eBay blocked the scrape).
  if (result.n >= 3) await cacheSetJson(key, result, CACHE_DAYS * 86400).catch(() => {});
  return result;
}
