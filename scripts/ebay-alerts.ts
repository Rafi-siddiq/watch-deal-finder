// Phone alerts for eBay and Reddit listings far under what they really sell for, and for Reddit sellers
// who repost a watch for much less (lib/alerts.ts, lib/pricedrop.ts), plus every post by the sellers in FOLLOWED.
// Kept apart from the scan so neither can break the other, and light on every limit:
//  - eBay: one search every 2 minutes (720 of the 5,000 calls a day), plus two when something looks good;
//  - Reddit: one WatchRecon front page every 5 minutes, which holds about 4 hours of posts. Posts are kept in a file
//    (POSTS_FILE, carried between runs by the workflow's cache) to compare prices with; until it covers two weeks,
//    one WatchRecon search per new post fills in;
//  - Upstash: one read of the saved sold prices every 2 hours, plus three or so per alert. Never per listing.
// Run: npx tsx scripts/ebay-alerts.ts   (EBAY_CLIENT_ID / _SECRET, UPSTASH_REDIS_REST_URL / _TOKEN)
// This repo's logs are public: print counts only.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Redis } from "@upstash/redis";
import { ebayLook, redditLook, type Alert, type Look } from "../lib/alerts";
import { upgradeComp } from "../lib/comps/stats";
import type { SavedComp } from "../lib/comps/types";
import { ebayItemAvailable, ebayItemDetails, newestEbay } from "../lib/ebay";
import { dropQuery, remember, toPast, type Past } from "../lib/pricedrop";
import { sendToAll } from "../lib/push";
import { compsLoadAll } from "../lib/redis";
import { newestReddit, type WrListing } from "../lib/watchrecon";

const MIN = 60_000;
const TICK_MS = MIN;
const PRICES_EVERY_MS = 120 * MIN;
/** After a site or Upstash says no, wait this long instead of asking again. */
const PAUSE_MS = 30 * MIN;
const REFUSED = /\b(?:401|403|429)\b|max requests/i;
const MAX_ALERTS = 15;
const LOOP_MS = (Number(process.env.LOOP_MINUTES) || 0) * MIN;
const [MIN_PRICE, MAX_PRICE] = [150, 2000];

/**
 * Sellers the user asked to hear about on every post. Scrambled ids only: this repo is public.
 * To add one: node -e 'console.log(require("crypto").createHash("sha256").update("username".toLowerCase()).digest("hex").slice(0, 16))'
 */
const FOLLOWED = new Set(["504836778e7ad79d"]);

const redis = Redis.fromEnv();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const send = async (a: Alert) => void (await sendToAll(a));

/** Claimed by this run, so one that failed to send can be tried again. */
const mine = new Set<string>();
async function claim(id: string): Promise<boolean> {
  if (mine.has(id)) return true;
  try {
    if ((await redis.set(`alert:${id}`, 1, { nx: true, ex: 2 * 24 * 3600 })) !== "OK") return false;
  } catch {
    // Better twice than never.
  }
  mine.add(id);
  return true;
}

let comps: Record<string, SavedComp> = {};
let pricesAt = 0;
async function loadPrices() {
  if (Date.now() - pricesAt < PRICES_EVERY_MS) return;
  const all = await compsLoadAll<SavedComp>();
  comps = Object.fromEntries(Object.entries(all).map(([k, c]) => [k, upgradeComp(c)]));
  pricesAt = Date.now();
  console.log(new Date().toISOString(), "sold prices loaded:", Object.keys(comps).length);
}

const POSTS_FILE = process.env.POSTS_FILE;
/** WatchRecon's search goes back this far. */
const SEARCH_MS = 14 * 24 * 60 * MIN;
const kept = new Map<string, Past>();
let searchAgainAt = 0;

function loadPosts() {
  if (!POSTS_FILE || !existsSync(POSTS_FILE)) return;
  try {
    for (const p of JSON.parse(readFileSync(POSTS_FILE, "utf8")) as Past[]) kept.set(p.id, p);
  } catch {
    console.log("kept posts couldn't be read; starting again");
  }
}

async function newestPosts(): Promise<WrListing[]> {
  const posts = await newestReddit();
  remember(kept, posts);
  if (POSTS_FILE) writeFileSync(POSTS_FILE, JSON.stringify([...kept.values()]));
  return posts;
}

/** The posts kept, plus a search while they cover less than one could. A failed search never holds up the rest. */
async function pastPosts(p: WrListing): Promise<Past[]> {
  const now = Date.now();
  const past = [...kept.values()];
  if (now < searchAgainAt || past.some((x) => now - x.at > SEARCH_MS)) return past;
  try {
    return [...(await newestReddit(dropQuery(p.title))).filter((x) => !kept.has(x.postId)).map((x) => toPast(x, now)), ...past];
  } catch {
    searchAgainAt = now + PAUSE_MS;
    return past;
  }
}

/** One site: how often to look, and what it has seen. A failure here never stops the other site. */
interface Site {
  name: string;
  everyMs: number;
  look: (seen: Set<string>) => Promise<Look>;
  seen: Set<string>;
  next: number;
  looks: number;
  sent: number;
}
const site = (name: string, minutes: number, look: Site["look"]): Site => ({ name, everyMs: minutes * MIN, look, seen: new Set(), next: 0, looks: 0, sent: 0 });
const SITES = [
  site("ebay", 2, (seen) => ebayLook(comps, seen, { newest: () => newestEbay(MIN_PRICE, MAX_PRICE), available: ebayItemAvailable, details: ebayItemDetails, claim, send })),
  site("reddit", 5, (seen) => redditLook(comps, seen, { newest: newestPosts, past: pastPosts, follow: FOLLOWED, claim, send })),
];

async function visit(s: Site) {
  s.next = Date.now() + s.everyMs;
  try {
    const r = await s.look(s.seen);
    s.sent += r.sent;
    // The first few looks and then one in 30, so a quiet log still shows it works.
    if (r.sent || r.full || s.looks < 3 || s.looks % 30 === 0) console.log(new Date().toISOString(), s.name, JSON.stringify(r));
    s.looks++;
    if (s.sent >= MAX_ALERTS) {
      s.next = Infinity;
      console.log(s.name, "stopped for this run: too many alerts, so a saved price is probably wrong");
    }
  } catch (e) {
    const why = (e as Error).message;
    if (REFUSED.test(why)) s.next = Date.now() + PAUSE_MS;
    console.log(new Date().toISOString(), s.name, "look failed:", why.slice(0, 120));
  }
}

async function main() {
  const started = Date.now();
  loadPosts();
  console.log("posts kept from earlier runs:", kept.size);
  for (;;) {
    let wait = TICK_MS;
    try {
      await loadPrices();
      await Promise.all(SITES.filter((s) => Date.now() >= s.next).map(visit));
    } catch (e) {
      const why = (e as Error).message;
      if (REFUSED.test(why)) wait = PAUSE_MS;
      console.log(new Date().toISOString(), "sold prices didn't load:", why.slice(0, 120));
    }
    if (Date.now() - started + wait > LOOP_MS) break;
    await sleep(wait);
  }
  console.log("done:", SITES.map((s) => `${s.name} ${s.seen.size} seen, ${s.sent} alerts`).join("; "));
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
