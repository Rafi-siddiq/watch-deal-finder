// Phone alerts for eBay listings far under what they really sell for (lib/alerts.ts).
// Kept apart from the scan so neither can break the other, and light on every limit:
//  - eBay: one search every 2 minutes (720 of the 5,000 calls a day), plus two when something looks good;
//  - Upstash: one read of the saved sold prices every 2 hours, plus one command per alert. Never per listing.
// Run: npx tsx scripts/ebay-alerts.ts   (EBAY_CLIENT_ID / _SECRET, UPSTASH_REDIS_REST_URL / _TOKEN, NTFY_TOPIC)
// This repo's logs are public: print counts only, never the topic.
import { Redis } from "@upstash/redis";
import { alertPass, type Alert } from "../lib/alerts";
import { upgradeComp } from "../lib/comps/stats";
import type { SavedComp } from "../lib/comps/types";
import { ebayItemAvailable, ebayItemDetails, newestEbay } from "../lib/ebay";
import { compsLoadAll } from "../lib/redis";

const MIN = 60_000;
const EVERY_MS = 2 * MIN;
const PRICES_EVERY_MS = 120 * MIN;
/** After eBay or Upstash says no, wait this long instead of asking again. */
const PAUSE_MS = 30 * MIN;
const MAX_ALERTS = 15;
const LOOP_MS = (Number(process.env.LOOP_MINUTES) || 0) * MIN;
const [MIN_PRICE, MAX_PRICE] = [150, 2000];

const redis = Redis.fromEnv();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function send(a: Omit<Alert, "id">): Promise<void> {
  const res = await fetch("https://ntfy.sh", {
    method: "POST",
    body: JSON.stringify({ topic: process.env.NTFY_TOPIC, title: a.title, message: a.message, click: a.url, priority: 5 }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`notification not sent (${res.status})`);
}

async function claim(id: string): Promise<boolean> {
  try {
    return (await redis.set(`alert:${id}`, 1, { nx: true, ex: 2 * 24 * 3600 })) === "OK";
  } catch {
    return true; // better twice than never
  }
}

async function main() {
  if (!process.env.NTFY_TOPIC) return console.log("NTFY_TOPIC not set; nothing to do.");
  if (process.env.SEND_TEST) {
    await send({ title: "Watch alerts are on", message: "You'll get one of these when a watch is listed far under what it sells for.", url: "https://watch-deal-finder.vercel.app" });
    console.log("test notification sent");
  }
  const started = Date.now();
  const seen = new Set<string>();
  let comps: Record<string, SavedComp> = {};
  let pricesAt = 0;
  let total = 0;
  for (;;) {
    let wait = EVERY_MS;
    try {
      if (Date.now() - pricesAt > PRICES_EVERY_MS) {
        const all = await compsLoadAll<SavedComp>();
        comps = Object.fromEntries(Object.entries(all).map(([k, c]) => [k, upgradeComp(c)]));
        pricesAt = Date.now();
        console.log(new Date().toISOString(), "sold prices loaded:", Object.keys(comps).length);
      }
      const r = await alertPass(comps, seen, { newest: () => newestEbay(MIN_PRICE, MAX_PRICE), available: ebayItemAvailable, details: ebayItemDetails, claim, send });
      total += r.sent;
      if (r.sent || r.full) console.log(new Date().toISOString(), JSON.stringify(r));
      if (total >= MAX_ALERTS) {
        console.log("too many alerts for one run, stopping: a saved price is probably wrong");
        break;
      }
    } catch (e) {
      const why = (e as Error).message;
      if (/\b(?:401|403|429)\b|max requests/i.test(why)) wait = PAUSE_MS;
      console.log(new Date().toISOString(), "look failed:", why.slice(0, 120));
    }
    if (Date.now() - started + wait > LOOP_MS) break;
    await sleep(wait);
  }
  console.log("done:", seen.size, "listings looked at,", total, "alerts");
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
