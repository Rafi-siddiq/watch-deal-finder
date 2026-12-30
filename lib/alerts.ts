import { findComp, matchedByName } from "./comps/key";
import { DEFAULT_COSTS, profitAt } from "./comps/maxPay";
import { notAWatch } from "./comps/parse";
import { MIN_SALES, missingCheapSales, provenPrice } from "./comps/stats";
import type { SavedComp } from "./comps/types";
import type { EbayItemDetails } from "./ebay";
import { mayHaveDropped, priceDrop, sellerId, type Past } from "./pricedrop";
import type { RawListing } from "./types";
import { ACCOUNT_BLOCKLIST, ebayDefect, excludedListing, parseWhen, type WrListing } from "./watchrecon";

/**
 * How good a price has to be. `low` is the profit if it only sells for what the cheapest quarter sold
 * for, `typical` the profit at the usual price, `share` the most it can cost against that usual price.
 * Reddit sellers know what they have, so steals are smaller there: tested on 38 days of posts.
 */
const RULES = {
  ebay: { low: 200, typical: 200, share: 0.7, floor: 0.2, freshMs: 30 * 60_000 },
  // WatchRecon can take half an hour or more to pick a post up.
  reddit: { low: 50, typical: 150, share: 1, floor: 0.3, freshMs: 2 * 3_600_000 },
};
/** A Reddit price this far under is also how scams look. */
const SCAM_SHARE = 0.6;
const REDDIT_MAX_PRICE = 2500;
const MIN_FEEDBACK = 10;
const MIN_POSITIVE_PCT = 97;

export interface Alert {
  id: string;
  title: string;
  message: string;
  url: string;
  /** Reddit only: the seller's page on the scammer list. */
  check?: string;
}

const uslPage = (user: string) => `https://www.reddit.com/r/UniversalScammerList/wiki/database/${encodeURIComponent(user.toLowerCase())}`;
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** What a listing at this price would make against that exact reference's real sales, when it is good enough to interrupt for. */
function steal(title: string, total: number, comps: Record<string, SavedComp>, rule: (typeof RULES)["ebay"]) {
  if (notAWatch(title) || excludedListing("reddit", title)) return null;
  const info = { brand: "", model: "", title, price: total };
  const comp = findComp(info, comps);
  const sold = comp && provenPrice(comp, DEFAULT_COSTS.sellOn);
  if (!comp || !sold || sold.n < MIN_SALES || missingCheapSales(comp)) return null;
  const share = total / sold.median;
  if (share > rule.share || share < rule.floor) return null;
  const prices = (sold.venue ? comp.venues[sold.venue]?.sales ?? [] : Object.values(comp.venues).flatMap((v) => v.sales)).map((s) => s.price).sort((a, b) => a - b);
  const low = profitAt(prices[Math.floor((prices.length - 1) / 4)], total, DEFAULT_COSTS);
  const typical = profitAt(sold.median, total, DEFAULT_COSTS);
  if (low < rule.low || typical < rule.typical) return null;
  return {
    key: comp.key,
    share,
    title: `${comp.label}: ${usd(total)}, sells for about ${usd(sold.median)}`,
    lines: [`Profit ${usd(low)} to ${usd(typical)} (${sold.n} sales).`, title, matchedByName(info, comp) && "Matched by name, so check the model number."],
  };
}

/** An alert when an eBay listing is far under what that exact reference really sells for, else null. */
export function crazyDeal(l: RawListing, comps: Record<string, SavedComp>): Alert | null {
  if (!l.price || (l.sellerFeedback ?? 0) < MIN_FEEDBACK || (l.sellerPositivePct ?? 0) < MIN_POSITIVE_PCT || /parts|not working/i.test(l.condition ?? "")) return null;
  const s = steal(l.title, l.price + (l.shippingCost ?? 0), comps, RULES.ebay);
  return s && {
    id: l.id,
    title: s.title,
    message: [...s.lines, l.shippingCost === undefined && "Shipping isn't shown, so add it.", "Check the photos and description before you buy."].filter(Boolean).join("\n"),
    url: l.url.replace(/\?.*$/, ""),
  };
}

/** The same for a Reddit post. The id is the seller, watch and price, so a repost only alerts again when it gets cheaper. */
export function redditDeal(p: WrListing, comps: Record<string, SavedComp>): Alert | null {
  if (!p.price || p.price > REDDIT_MAX_PRICE || p.sold || ACCOUNT_BLOCKLIST.test(p.user)) return null;
  const s = steal(p.title, p.price, comps, RULES.reddit);
  return s && {
    id: `reddit:${p.user.toLowerCase()}:${s.key}:${p.price}`,
    title: `Reddit, ${s.title}`,
    message: [...s.lines, s.share < SCAM_SHARE && "This cheap is also how scams look, so check the seller hard.", PAY_SAFELY].filter(Boolean).join("\n"),
    url: p.url,
    check: uslPage(p.user),
  };
}

const PAY_SAFELY = "Check the seller on the scam list, and pay with PayPal Goods & Services.";

/** What the saved sold prices say about a post: profit at the usual price, and the words for it when they are solid enough to promise one. */
function resale(p: WrListing, comps: Record<string, SavedComp>): { profit: number | null; lines: string[] } {
  const info = { brand: "", model: "", title: p.title, price: p.price };
  const comp = p.price && !notAWatch(p.title) ? findComp(info, comps) : null;
  const sold = comp && provenPrice(comp, DEFAULT_COSTS.sellOn);
  if (!comp || !sold) return { profit: null, lines: [] };
  const profit = profitAt(sold.median, p.price, DEFAULT_COSTS);
  if (sold.n < MIN_SALES || missingCheapSales(comp)) return { profit, lines: [] };
  const result = profit < 0 ? `a loss of about ${usd(-profit)} at this price` : `profit about ${usd(profit)}`;
  return { profit, lines: [`${comp.label} sells for about ${usd(sold.median)} (${sold.n} sales), ${result}.`, ...(matchedByName(info, comp) ? ["Matched by name, so check the model number."] : [])] };
}
const RESALE_UNKNOWN = "Resale price unknown, so check sold prices before you buy.";

/** Any post by a seller the user follows, whatever the watch or price. */
export function followedAlert(p: WrListing, comps: Record<string, SavedComp>): Alert | null {
  if (p.sold) return null;
  const { lines } = resale(p, comps);
  return {
    id: `post:${p.postId}`,
    title: `u/${p.user} posted${p.price ? `: ${usd(p.price)}` : ""}`,
    message: [p.title, ...(lines.length ? lines : [RESALE_UNKNOWN]), PAY_SAFELY].join("\n"),
    url: p.url,
    check: uslPage(p.user),
  };
}

/** Under this much profit at the usual sold price, a drop still isn't worth interrupting for. */
const DROP_MIN_PROFIT = 50;

/** A Reddit seller reposting the same watch for much less, even when no sold price is saved for it. */
export function dropAlert(p: WrListing, past: Iterable<Past>, comps: Record<string, SavedComp>): Alert | null {
  const before = priceDrop(p, past);
  if (!before) return null;
  const { profit, lines } = resale(p, comps);
  // Even a few sales, or ones with the cheap end missing, are enough to rule a watch out, but not to promise a profit.
  if (profit !== null && profit < DROP_MIN_PROFIT) return null;
  const last = before[before.length - 1];
  return {
    id: `drop:${p.postId}`,
    title: `Reddit price drop: ${usd(last)} to ${usd(p.price)}`,
    message: [
      p.title,
      before.length > 1 && `Asked before: ${before.map(usd).join(", ")}.`,
      ...(lines.length ? lines : [RESALE_UNKNOWN]),
      PAY_SAFELY,
    ].filter(Boolean).join("\n"),
    url: p.url,
    check: uslPage(p.user),
  };
}

export interface Look {
  fresh: number;
  priced: number;
  sent: number;
  full: boolean;
}

/** One listing from either site, ready to judge. */
interface Item {
  id: string;
  title: string;
  price?: number;
  at: number;
  alert: () => Alert | null | Promise<Alert | null>;
  /** Last check before sending: is it still for sale, and does it work? */
  ok?: () => Promise<boolean>;
}

export interface SendDeps {
  /** true the first time an alert is claimed, so a restarted job doesn't send it twice. */
  claim: (id: string) => Promise<boolean>;
  send: (a: Alert) => Promise<void>;
  now?: () => number;
}
export interface EbayDeps extends SendDeps {
  newest: () => Promise<RawListing[]>;
  /** false = already sold; null = couldn't tell. */
  available: (id: string) => Promise<boolean | null>;
  details: (id: string) => Promise<EbayItemDetails | null>;
}
export interface RedditDeps extends SendDeps {
  newest: () => Promise<WrListing[]>;
  /** Earlier posts to compare a post's price with. It may hold anyone's. */
  past: (p: WrListing) => Promise<Iterable<Past>>;
  /** Scrambled ids (sellerId) of sellers whose every post is worth an alert. */
  follow?: ReadonlySet<string>;
}

/** One look at the newest listings. `seen` lives in memory for the whole job, so repeats cost nothing. */
async function look(items: Item[], freshMs: number, comps: Record<string, SavedComp>, seen: Set<string>, deps: SendDeps): Promise<Look> {
  const now = (deps.now ?? Date.now)();
  const fresh = items.filter((i) => !seen.has(i.id));
  // Nothing overlaps the last look: more was listed than one page holds, so some were missed.
  const full = seen.size > 0 && fresh.length > 0 && fresh.length === items.length;
  let sent = 0;
  let priced = 0;
  for (const i of fresh) {
    if (findComp({ brand: "", model: "", title: i.title, price: i.price }, comps)) priced++;
    const alert = now - i.at <= freshMs ? await i.alert() : null;
    if (alert && (!i.ok || (await i.ok())) && (await deps.claim(alert.id))) {
      await deps.send(alert);
      sent++;
    }
    // Only now: if sending failed, the next look tries this one again.
    seen.add(i.id);
  }
  return { fresh: fresh.length, priced, sent, full };
}

export async function ebayLook(comps: Record<string, SavedComp>, seen: Set<string>, deps: EbayDeps): Promise<Look> {
  const items = (await deps.newest()).map((l) => ({
    id: l.id, title: l.title, price: l.price, at: l.createdAt, alert: () => crazyDeal(l, comps),
    ok: async () => {
      const [live, det] = await Promise.all([deps.available(l.id), deps.details(l.id)]);
      return live !== false && !(det && ebayDefect(det));
    },
  }));
  return look(items, RULES.ebay.freshMs, comps, seen, deps);
}

export async function redditLook(comps: Record<string, SavedComp>, seen: Set<string>, deps: RedditDeps): Promise<Look> {
  const now = (deps.now ?? Date.now)();
  const items = (await deps.newest()).map((p) => ({ id: p.postId, title: p.title, price: p.price, at: parseWhen(p.when, now), alert: async () => {
    if (deps.follow?.has(sellerId(p.user))) return followedAlert(p, comps);
    return redditDeal(p, comps) ?? (mayHaveDropped(p) ? dropAlert(p, await deps.past(p), comps) : null);
  } }));
  return look(items, RULES.reddit.freshMs, comps, seen, deps);
}
