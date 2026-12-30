// Which new eBay and Reddit listings send a phone alert. Run: npm run test:alert   (exits non-zero on failure)
import { crazyDeal, ebayLook, redditDeal, redditLook, type Alert, type EbayDeps } from "../lib/alerts";
import { addSales } from "../lib/comps/stats";
import type { SavedComp } from "../lib/comps/types";
import type { EbayItemDetails } from "../lib/ebay";
import { readSubscription } from "../lib/push";
import type { RawListing } from "../lib/types";
import type { WrListing } from "../lib/watchrecon";

const fails: string[] = [];
let ran = 0;
const eq = (what: string, got: unknown, want: unknown) => {
  ran++;
  if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

const NOW = Date.UTC(2026, 11, 30, 5, 21);
const comp = (label: string, prices: number[]): [string, SavedComp] => {
  const key = `ref:${label.split(" ").at(-1)!.toLowerCase()}`;
  return [key, addSales(undefined, key, label, "ebay", prices.map((price) => ({ price })), NOW)!];
};
const comps = Object.fromEntries([
  comp("Seiko SPB519", [750, 900, 925, 1000, 1026, 1056, 1099, 1105, 1300, 1325, 1330, 1349, 1350]),
  comp("Omega 2511.81", [800, 890, 935, 1150, 1200, 1350, 1499]),
  comp("Seiko SPB451", [900, 950, 1000]),
  comp("Seiko SPB143", [700, 760, 800, 850, 875, 880, 900, 950, 1000]),
]);
const listing = (over: Partial<RawListing> = {}): RawListing => ({
  source: "ebay", id: "v1|1|0", title: "Seiko Prospex Diver's 1968 Heritage GMT Diver 300m White Dial Blue Bezel SPB519", body: "", url: "https://www.ebay.com/itm/1?x=2",
  createdAt: NOW - 6 * 60_000, condition: "Pre-owned - Excellent", price: 500, shippingCost: 0, sellerFeedback: 706, sellerPositivePct: 100, country: "US", ...over,
});
const hit = (over: Partial<RawListing>) => Boolean(crazyDeal(listing(over), comps));

const a = crazyDeal(listing(), comps);
eq("the $500 SPB519 that sold in minutes", [a?.title, a?.message.split("\n")[0], a?.url], ["Seiko SPB519: $500, sells for about $1,099", "Profit $400 to $493 (13 sales).", "https://www.ebay.com/itm/1"]);
eq("an ordinary discount isn't one", hit({ price: 800 }), false);
eq("shipping counts", hit({ shippingCost: 300 }), false);
eq("the $1,400 Omega 2511.81", hit({ title: "Omega Seamaster 2511.81 Blue Wave", price: 1400 }), false);
eq("no saved price", hit({ title: "Seiko SPB999" }), false);
eq("too few sales", hit({ title: "Seiko SPB451", price: 400 }), false);
eq("seller with no history", hit({ sellerFeedback: 0, sellerPositivePct: 0 }), false);
eq("seller with bad feedback", hit({ sellerPositivePct: 94 }), false);
eq("a typo or a part price", hit({ price: 160 }), false);
for (const title of ["Seiko SPB519 bracelet only", "Bezel for Seiko SPB519", "Seiko SPB519 for parts or repair", "Seiko SPB519 untested", "SPB519 homage GMT"]) eq(`not a whole working watch: ${title}`, hit({ title }), false);
eq("for parts by its condition", hit({ condition: "For parts or not working" }), false);
eq("unknown shipping is said", crazyDeal(listing({ shippingCost: undefined }), comps)?.message.includes("Shipping isn't shown"), true);

const post = (over: Partial<WrListing> = {}): WrListing => ({
  postId: "abc123", title: "Seiko SPB143 with box and papers", price: 600, url: "https://www.reddit.com/r/Watchexchange/comments/abc123/x/", user: "Some_Seller", when: "18 mins ago", sold: false, sub: "Watchexchange", brand: "Seiko", ...over,
});
const r = redditDeal(post(), comps);
eq("the $600 SPB143 that sold", [r?.title, r?.message.split("\n")[0], r?.check], ["Reddit, Seiko SPB143: $600, sells for about $875", "Profit $113 to $183 (9 sales).", "https://www.reddit.com/r/UniversalScammerList/wiki/database/some_seller"]);
eq("reddit: an ordinary price", redditDeal(post({ price: 700 }), comps), null);
eq("reddit: sold", redditDeal(post({ sold: true }), comps), null);
eq("reddit: blocked seller", redditDeal(post({ user: "Rosspring" }), comps), null);
eq("reddit: scam-cheap is said", redditDeal(post({ price: 450 }), comps)?.message.includes("how scams look"), true);
eq("reddit: a part or a typo", redditDeal(post({ price: 200 }), comps), null);
eq("reddit: a repost at the same price is the same alert, a cheaper one isn't", [redditDeal(post({ postId: "zzz" }), comps)?.id === r?.id, redditDeal(post({ price: 580 }), comps)?.id === r?.id], [true, false]);

const keys = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };
const fcm = "https://fcm.googleapis.com/fcm/send/abc:123";
eq("a Pixel's Chrome", readSubscription({ endpoint: fcm, expirationTime: null, keys, extra: 1 }), { endpoint: fcm, keys });
for (const endpoint of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.com/x", "https://evil.com/?fcm.googleapis.com", "https://fcm.googleapis.com:8443/x", "https://169.254.169.254/x", "https://fcm.googleapis.com@evil.com/x", "nonsense", 5]) eq(`not a push service: ${endpoint}`, readSubscription({ endpoint, keys }), null);
eq("no keys", readSubscription({ endpoint: fcm }), null);

async function passes() {
  const details = (description: string): EbayItemDetails => ({ aspects: [], authenticityGuarantee: false, description });
  const run = async (looks: RawListing[][], over: Partial<EbayDeps> = {}) => {
    const sent: Alert[] = [];
    const seen = new Set<string>();
    let calls = 0;
    let look = 0;
    const deps: EbayDeps = {
      newest: async () => looks[look++], available: async () => (calls++, true), details: async () => (calls++, details("Great watch, no scratches")),
      claim: async () => true, send: async (x) => void sent.push(x), now: () => NOW, ...over,
    };
    const results = [];
    for (let i = 0; i < looks.length; i++) results.push(await ebayLook(comps, seen, deps).catch((e) => (e as Error).message));
    return { sent: sent.length, calls, results };
  };
  const good = listing();
  const dull = listing({ id: "v1|2|0", title: "Invicta Pro Diver" });
  eq("sent once, though it shows on every look", (await run([[good, dull], [good, dull], [good, dull]])).sent, 1);
  eq("ordinary listings cost no extra eBay calls", (await run([[dull], [dull]])).calls, 0);
  eq("already sold", (await run([[good]], { available: async () => false })).sent, 0);
  eq("sold check failed: send anyway", (await run([[good]], { available: async () => null })).sent, 1);
  eq("description says it's broken", (await run([[good]], { details: async () => details("Watch is not running") })).sent, 0);
  eq("sent by the job before this one", (await run([[good]], { claim: async () => false })).sent, 0);
  eq("listed an hour ago", (await run([[listing({ createdAt: NOW - 3_600_000 })]])).sent, 0);
  eq("more listed than one page holds", (await run([[dull], [listing({ id: "v1|3|0", title: "Invicta" })]])).results.map((r) => (typeof r === "string" ? r : r.full)), [false, true]);
  const sent: string[] = [];
  const seen = new Set<string>();
  const reddit = (posts: WrListing[]) => redditLook(comps, seen, { newest: async () => posts, claim: async () => true, send: async (x) => void sent.push(x.id), now: () => NOW });
  await reddit([post(), post({ postId: "old", user: "b", when: "3 hours ago" })]);
  await reddit([post()]);
  eq("reddit: sent once, and not for old posts", sent.length, 1);
  let tries = 0;
  eq("a failed send is tried again", [(await run([[good], [good]], { send: async () => { if (!tries++) throw new Error("down"); } })).results.map((r) => (typeof r === "string" ? r : r.sent)), tries], [["down", 1], 2]);
}

passes().then(() => {
  if (fails.length) {
    console.error(fails.join("\n"));
    process.exit(1);
  }
  console.log(`alerts: ${ran} checks passed`);
});
