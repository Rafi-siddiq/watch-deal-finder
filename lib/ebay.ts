import type { RawListing } from "./types";

const OAUTH_URL = "https://api.ebay.com/identity/v1/oauth2/token";
const BROWSE_SEARCH = "https://api.ebay.com/buy/browse/v1/item_summary/search";
const INSIGHTS_SEARCH =
  "https://api.ebay.com/buy/marketplace_insights/v1_beta/item_sales/search";

const WRISTWATCH_CATEGORY = "31387"; // eBay "Wristwatches" leaf category
const MARKETPLACE = "EBAY_US";

const BASE_SCOPE = "https://api.ebay.com/oauth/api_scope";
const INSIGHTS_SCOPE = "https://api.ebay.com/oauth/api_scope/buy.marketplace.insights";

/** Brand keywords to search. Kept broad; the watchlist scorer does the real filtering.
 *  Must include every brand present in config/watchlist.json — the scanner only
 *  fetches listings for terms in THIS list, not for whatever the watchlist scores. */
const SEARCH_TERMS = [
  "Omega", "Hamilton", "Frederique Constant", "Seiko", "Tudor",
  "Rolex", "Cartier", "IWC", "Longines", "Breitling", "Grand Seiko",
  "Zenith", "Panerai", "Oris", "TAG Heuer", "Rado", "Nomos", "Sinn", "Credor",
  // Popular microbrands
  "MAEN", "Traska", "Kuoe", "Lorier", "Baltic watch", "Farer", "Furlan Marri",
  "Serica", "Halios", "Nivada Grenchen", "Monta watch", "Kurono", "Studio Underd0g",
  "Formex", "Christopher Ward", "Zodiac Sea Wolf", "Doxa", "Yema", "Beaubleu",
  "Brew watch", "Nodus", "Unimatic",
  // Other brands with a real resale market under ~$2,500
  "Tissot", "Mido", "Certina", "Ball watch", "Bell & Ross", "Montblanc", "Glashutte Original",
  "Junghans", "Stowa", "Damasko", "Squale", "Vulcain", "Universal Geneve", "Heuer",
  "Jaeger-LeCoultre", "Baume Mercier", "Raymond Weil", "Maurice Lacroix", "Chopard",
  "Ulysse Nardin", "Girard-Perregaux", "Eterna", "Fortis", "Alpina", "Citizen",
  "Orient Star", "Bulova Accutron", "Carl F. Bucherer", "Glycine", "Tutima",
];

let cachedToken: { token: string; expiresAt: number } | null = null;

async function getToken(scope = BASE_SCOPE, forceRefresh = false): Promise<string> {
  // Only cache the base-scope token; the insights probe requests its own.
  if (!forceRefresh && scope === BASE_SCOPE && cachedToken && Date.now() < cachedToken.expiresAt - 60_000) {
    return cachedToken.token;
  }
  if (forceRefresh) cachedToken = null;
  const clientId = required("EBAY_CLIENT_ID");
  const clientSecret = required("EBAY_CLIENT_SECRET");
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");

  const res = await fetchWithBackoff(OAUTH_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ grant_type: "client_credentials", scope }),
  });
  if (!res.ok) {
    throw new Error(`eBay token request failed: ${res.status} ${await safeText(res)}`);
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) throw new Error("eBay token response had no access_token");

  if (scope === BASE_SCOPE) {
    cachedToken = {
      token: json.access_token,
      expiresAt: Date.now() + (json.expires_in ?? 7200) * 1000,
    };
  }
  return json.access_token;
}

interface BrowseItem {
  itemId: string;
  title: string;
  price?: { value?: string; currency?: string };
  /** Auctions only: the current high bid (price can be the start price). */
  currentBidPrice?: { value?: string; currency?: string };
  bidCount?: number;
  itemEndDate?: string;
  buyingOptions?: string[];
  itemWebUrl: string;
  itemCreationDate?: string;
  leafCategoryIds?: string[];
  image?: { imageUrl?: string };
  additionalImages?: { imageUrl?: string }[];
  condition?: string;
  shippingOptions?: { shippingCost?: { value?: string } }[];
  seller?: { username?: string; feedbackPercentage?: string; feedbackScore?: number };
  itemLocation?: { country?: string };
}

export interface EbayFetchResult {
  listings: RawListing[];
  /** Brand terms whose search failed (the other terms' results are still returned). */
  failed: string[];
  /** How many brand terms were attempted (SEARCH_TERMS.length). */
  attempted: number;
}

/** One Browse search for a brand term. Returns the raw Response (may be !ok). */
async function ebaySearch(
  term: string,
  token: string,
  limitPerTerm: number,
  mode: "fixed" | "auction" = "fixed",
): Promise<Response> {
  const params = new URLSearchParams({
    q: term,
    category_ids: WRISTWATCH_CATEGORY,
    filter: mode === "auction" ? "buyingOptions:{AUCTION}" : "buyingOptions:{FIXED_PRICE}",
    // Auctions: soonest to end first (that is where the cheap closes are).
    sort: mode === "auction" ? "endingSoonest" : "newlyListed",
    limit: String(limitPerTerm),
  });
  return fetchWithBackoff(`${BROWSE_SEARCH}?${params}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "X-EBAY-C-MARKETPLACE-ID": MARKETPLACE,
      "Content-Type": "application/json",
    },
  });
}

/**
 * Search the Browse API (Wristwatches category 31387) once per brand term.
 * Resilient by design:
 *  - each brand search is isolated — one failure never discards the others;
 *  - on a 401 (expired token mid-run), refresh the token ONCE and retry that
 *    search (fetchWithBackoff only handles 429/5xx, not 401).
 * Returns whatever succeeded plus the list of failed brand terms.
 */
export async function fetchEbayListings(limitPerTerm = 75): Promise<EbayFetchResult> {
  let token = await getToken(); // throws only if creds are missing/invalid
  const out: RawListing[] = [];
  const seen = new Set<string>();
  const failed: string[] = [];

  // Searches run 8 at a time so ~40 brand terms fit inside a serverless time budget.
  const searchOne = async (term: string): Promise<BrowseItem[]> => {
    let res = await ebaySearch(term, token, limitPerTerm);
    if (res.status === 401) {
      // Token likely expired mid-run — refresh once and retry this search.
      token = await getToken(BASE_SCOPE, true);
      res = await ebaySearch(term, token, limitPerTerm);
    }
    if (!res.ok) {
      throw new Error(`${res.status} ${await safeText(res)}`);
    }
    const json = (await res.json()) as { itemSummaries?: BrowseItem[] };
    return json.itemSummaries ?? [];
  };
  const results: { term: string; items?: BrowseItem[]; error?: string }[] = [];
  for (let i = 0; i < SEARCH_TERMS.length; i += 8) {
    const chunk = SEARCH_TERMS.slice(i, i + 8);
    const settled = await Promise.allSettled(chunk.map(searchOne));
    settled.forEach((s, j) =>
      results.push(s.status === "fulfilled" ? { term: chunk[j], items: s.value } : { term: chunk[j], error: String(s.reason?.message ?? s.reason) })
    );
  }

  for (const { term, items, error } of results) {
    try {
      if (error !== undefined) throw new Error(error);
      for (const it of items ?? []) {
        if (!it.itemId || seen.has(it.itemId)) continue;
        seen.add(it.itemId);
        out.push(toListing(it));
      }
    } catch (e) {
      console.error(`[ebay] search "${term}" failed:`, (e as Error).message);
      failed.push(term);
    }
  }
  return { listings: out, failed, attempted: SEARCH_TERMS.length };
}

function toListing(it: BrowseItem): RawListing {
  const priceVal = it.price?.value ? Number(it.price.value) : NaN;
  return {
    source: "ebay",
    id: it.itemId,
    title: it.title,
    // Embed the structured price into the body so the shared price parser
    // (lib/scoring) picks it up uniformly with Reddit listings.
    body: Number.isFinite(priceVal) ? `Price: $${priceVal}` : "",
    url: it.itemWebUrl,
    createdAt: it.itemCreationDate ? Date.parse(it.itemCreationDate) : Date.now(),
    // Leaf category lets the scorer drop accessory listings (straps/belts/
    // parts) that keyword-match a brand but aren't wristwatches.
    leafCategoryIds: it.leafCategoryIds,
    // Images already present in the search response — no extra API calls.
    imageUrl: it.image?.imageUrl,
    additionalImageUrls: (it.additionalImages ?? [])
      .map((img) => img?.imageUrl)
      .filter((u): u is string => Boolean(u))
      .slice(0, 3),
    // Structured condition from the Browse API (e.g. "Pre-owned", "New").
    condition: it.condition,
    price: Number.isFinite(priceVal) ? priceVal : undefined,
    shippingCost: shippingOf(it),
    sellerName: it.seller?.username,
    sellerFeedback: it.seller?.feedbackScore,
    sellerPositivePct: it.seller?.feedbackPercentage ? Number(it.seller.feedbackPercentage) : undefined,
    country: it.itemLocation?.country,
  };
}

/** The newest Buy It Now wristwatches from US sellers in a price range, every brand, in one API call. */
export async function newestEbay(min: number, max: number): Promise<RawListing[]> {
  const search = (token: string) =>
    fetchWithBackoff(`${BROWSE_SEARCH}?${new URLSearchParams({
      category_ids: WRISTWATCH_CATEGORY,
      filter: `buyingOptions:{FIXED_PRICE},itemLocationCountry:US,price:[${min}..${max}],priceCurrency:USD`,
      sort: "newlyListed",
      limit: "200",
    })}`, { headers: { Authorization: `Bearer ${token}`, "X-EBAY-C-MARKETPLACE-ID": MARKETPLACE } });
  let res = await search(await getToken());
  if (res.status === 401) res = await search(await getToken(BASE_SCOPE, true));
  if (!res.ok) throw new Error(`eBay search ${res.status}`);
  return (((await res.json()) as { itemSummaries?: BrowseItem[] }).itemSummaries ?? []).filter((it) => it.itemId).map(toListing);
}

/** Cheapest listed shipping (0 = free); undefined when the summary doesn't say. */
function shippingOf(it: BrowseItem): number | undefined {
  const costs = (it.shippingOptions ?? [])
    .map((o) => Number(o.shippingCost?.value))
    .filter((n) => Number.isFinite(n));
  return costs.length ? Math.min(...costs) : undefined;
}

export interface EbayLiveItem {
  title: string;
  price: number;
  shipping?: number;
  total: number;
  condition?: string;
  listedHoursAgo?: number;
  seller?: string;
  sellerFeedback?: number;
  sellerPositivePct?: number;
  country?: string;
  url: string;
}

/** Live Buy It Now search in Wristwatches, newest first; price filtering happens on the total with shipping. */
export async function searchEbayLive(query: string, opts: { minPrice?: number; maxPrice?: number; limit?: number }): Promise<EbayLiveItem[]> {
  const token = await getToken();
  const res = await ebaySearch(query, token, 100);
  if (!res.ok) throw new Error(`eBay search ${res.status} ${await safeText(res)}`);
  const json = (await res.json()) as { itemSummaries?: BrowseItem[] };
  const now = Date.now();
  return (json.itemSummaries ?? [])
    .map((it) => {
      const price = Number(it.price?.value);
      const shipping = shippingOf(it);
      const created = it.itemCreationDate ? Date.parse(it.itemCreationDate) : NaN;
      return {
        title: it.title,
        price,
        shipping,
        total: price + (shipping ?? 0),
        condition: it.condition,
        listedHoursAgo: Number.isFinite(created) ? Math.round((now - created) / 360_000) / 10 : undefined,
        seller: it.seller?.username,
        sellerFeedback: it.seller?.feedbackScore,
        sellerPositivePct: it.seller?.feedbackPercentage ? Number(it.seller.feedbackPercentage) : undefined,
        country: it.itemLocation?.country,
        url: it.itemWebUrl.replace(/\?.*$/, ""),
      };
    })
    .filter((i) => Number.isFinite(i.price) && i.total >= (opts.minPrice ?? 0) && i.total <= (opts.maxPrice ?? Infinity))
    .slice(0, opts.limit ?? 20);
}

export interface EbayAuctionItem {
  title: string;
  /** Current high bid (or the start price while there are no bids). */
  currentBid: number;
  shipping?: number;
  /** currentBid + shipping. */
  total: number;
  bids: number;
  endsInHours?: number;
  endsAt?: string;
  condition?: string;
  seller?: string;
  sellerFeedback?: number;
  sellerPositivePct?: number;
  country?: string;
  url: string;
}

/**
 * Live eBay auctions in Wristwatches, ending soonest first. Browse returns only
 * the current bid, not a final price, so treat the bid as a floor: the close is
 * usually higher, mostly in the last minutes. maxEndHours keeps it to auctions
 * ending soon (default 48h).
 */
export async function searchEbayAuctions(
  query: string,
  opts: { minPrice?: number; maxPrice?: number; limit?: number; maxEndHours?: number; noBidsOnly?: boolean },
): Promise<EbayAuctionItem[]> {
  const token = await getToken();
  const res = await ebaySearch(query, token, 100, "auction");
  if (!res.ok) throw new Error(`eBay auction search ${res.status} ${await safeText(res)}`);
  const json = (await res.json()) as { itemSummaries?: BrowseItem[] };
  const now = Date.now();
  const maxEnd = opts.maxEndHours ?? 48;
  return (json.itemSummaries ?? [])
    .map((it): EbayAuctionItem => {
      const currentBid = Number(it.currentBidPrice?.value ?? it.price?.value);
      const shipping = shippingOf(it);
      const end = it.itemEndDate ? Date.parse(it.itemEndDate) : NaN;
      return {
        title: it.title,
        currentBid,
        shipping,
        total: currentBid + (shipping ?? 0),
        bids: it.bidCount ?? 0,
        endsInHours: Number.isFinite(end) ? Math.round(((end - now) / 3_600_000) * 10) / 10 : undefined,
        endsAt: it.itemEndDate,
        condition: it.condition,
        seller: it.seller?.username,
        sellerFeedback: it.seller?.feedbackScore,
        sellerPositivePct: it.seller?.feedbackPercentage ? Number(it.seller.feedbackPercentage) : undefined,
        country: it.itemLocation?.country,
        url: it.itemWebUrl.replace(/\?.*$/, ""),
      };
    })
    .filter(
      (i) =>
        Number.isFinite(i.currentBid) &&
        i.total >= (opts.minPrice ?? 0) &&
        i.total <= (opts.maxPrice ?? Infinity) &&
        (i.endsInHours === undefined || (i.endsInHours >= 0 && i.endsInHours <= maxEnd)) &&
        (!opts.noBidsOnly || i.bids === 0),
    )
    .slice(0, opts.limit ?? 20);
}

/**
 * Is this eBay item still for sale? Browse getItem 404s once a listing ends or
 * sells. Returns null when the check itself failed (keep the deal, retry later).
 */
export async function ebayItemAvailable(itemId: string): Promise<boolean | null> {
  try {
    let token = await getToken();
    const url = `https://api.ebay.com/buy/browse/v1/item/${encodeURIComponent(itemId)}?fieldgroups=COMPACT`;
    const headers = (t: string) => ({ Authorization: `Bearer ${t}`, "X-EBAY-C-MARKETPLACE-ID": MARKETPLACE });
    let res = await fetchWithBackoff(url, { headers: headers(token) });
    if (res.status === 401) {
      token = await getToken(BASE_SCOPE, true);
      res = await fetchWithBackoff(url, { headers: headers(token) });
    }
    if (res.status === 404 || res.status === 410) return false;
    if (!res.ok) return null;
    const j = (await res.json()) as { estimatedAvailabilities?: { estimatedAvailabilityStatus?: string }[]; itemEndDate?: string };
    const status = j.estimatedAvailabilities?.[0]?.estimatedAvailabilityStatus;
    if (status === "OUT_OF_STOCK") return false;
    if (j.itemEndDate && Date.parse(j.itemEndDate) < Date.now()) return false;
    return true;
  } catch {
    return null;
  }
}

export interface EbayItemDetails {
  /** Item specifics, e.g. "Type: Wristwatch", "Case Size: 38 mm", "Movement: Automatic". */
  aspects: string[];
  condition?: string;
  conditionDescription?: string;
  returnTerms?: string;
  authenticityGuarantee: boolean;
  /** Seller description as plain text (HTML stripped). */
  description: string;
}

/** Full listing details for AI review. Returns null when the item is gone or the call fails. */
export async function ebayItemDetails(itemId: string): Promise<EbayItemDetails | null> {
  try {
    const token = await getToken();
    const res = await fetchWithBackoff(`https://api.ebay.com/buy/browse/v1/item/${encodeURIComponent(itemId)}`, {
      headers: { Authorization: `Bearer ${token}`, "X-EBAY-C-MARKETPLACE-ID": MARKETPLACE },
    });
    if (!res.ok) return null;
    const j = (await res.json()) as {
      localizedAspects?: { name?: string; value?: string }[];
      condition?: string;
      conditionDescription?: string;
      description?: string;
      shortDescription?: string;
      returnTerms?: { returnsAccepted?: boolean; returnPeriod?: { value?: number; unit?: string } };
      authenticityGuarantee?: unknown;
    };
    const text = (j.description || j.shortDescription || "")
      .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ")
      .trim();
    const rt = j.returnTerms;
    return {
      aspects: (j.localizedAspects ?? []).filter((a) => a.name && a.value).map((a) => `${a.name}: ${a.value}`),
      condition: j.condition,
      conditionDescription: j.conditionDescription,
      returnTerms: rt ? (rt.returnsAccepted ? `${rt.returnPeriod?.value ?? "?"} ${rt.returnPeriod?.unit ?? ""} returns`.trim() : "no returns") : undefined,
      authenticityGuarantee: Boolean(j.authenticityGuarantee),
      description: text,
    };
  } catch {
    return null;
  }
}

/**
 * Probe whether this dev account has Marketplace Insights (sold comps) access.
 * That API is gated behind a separate application approval + OAuth scope.
 * Returns {enabled, detail} — the cron logs this so you know if it's live.
 */
export async function checkMarketplaceInsights(): Promise<{ enabled: boolean; detail: string }> {
  let token: string;
  try {
    token = await getToken(INSIGHTS_SCOPE);
  } catch (e) {
    return {
      enabled: false,
      detail: `Insights scope not granted (token request rejected): ${(e as Error).message}`,
    };
  }
  const params = new URLSearchParams({ q: "Omega", category_ids: WRISTWATCH_CATEGORY, limit: "1" });
  const res = await fetch(`${INSIGHTS_SEARCH}?${params}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "X-EBAY-C-MARKETPLACE-ID": MARKETPLACE,
      "Content-Type": "application/json",
    },
  });
  if (res.ok) return { enabled: true, detail: "Marketplace Insights reachable." };
  if (res.status === 401 || res.status === 403) {
    return { enabled: false, detail: `Access denied (${res.status}) — application not approved for Marketplace Insights.` };
  }
  return { enabled: false, detail: `Unexpected status ${res.status}: ${await safeText(res)}` };
}

/**
 * FRAGILE FALLBACK — NEEDS REVIEW.
 * Scrapes eBay's public "sold listings" search HTML for comp prices when the
 * Marketplace Insights API isn't approved. This parses undocumented markup and
 * WILL break when eBay changes their page or serves a bot-check. It is not used
 * by the scorer yet (scoring uses config/watchlist.json medians); it exists so a
 * future comps engine has a starting point. Do not rely on it in production
 * without hardening (proper headers, HTML parser, CAPTCHA detection, caching).
 */
export async function scrapeSoldComps(query: string): Promise<number[]> {
  const url =
    `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(query)}` +
    `&_sacat=${WRISTWATCH_CATEGORY}&LH_Sold=1&LH_Complete=1`;
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
    },
  });
  if (!res.ok) return [];
  const html = await res.text();
  // Naive: grab "$1,234.56" occurrences inside sold-price spans. Brittle by design.
  const prices: number[] = [];
  for (const m of html.matchAll(/s-item__price[^$]*\$([\d,]+(?:\.\d{2})?)/g)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(n)) prices.push(n);
  }
  return prices;
}

async function fetchWithBackoff(url: string, init: RequestInit, maxRetries = 4): Promise<Response> {
  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const res = await fetch(url, init);
    // eBay signals rate limiting with 429; also retry transient 5xx.
    if (res.status !== 429 && res.status < 500) return res;
    if (attempt >= maxRetries) return res;
    const retryAfter = Number(res.headers.get("retry-after"));
    const backoff = Number.isFinite(retryAfter) && retryAfter > 0
      ? retryAfter * 1000
      : Math.min(30_000, 1000 * 2 ** attempt) + Math.random() * 500;
    await sleep(backoff);
    attempt++;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing ${name} env var`);
  return v;
}

async function safeText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 200);
  } catch {
    return "";
  }
}
