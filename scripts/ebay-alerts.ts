// Phone alerts for eBay listings far under what they really sell for (lib/alerts.ts).
// Kept apart from the scan so neither can break the other, and light on every limit:
//  - eBay: one search every 2 minutes (720 of the 5,000 calls a day), plus two when something looks good;
//  - Upstash: one read of the saved sold prices every 2 hours, plus three or so per alert. Never per listing.
// Run: npx tsx scripts/ebay-alerts.ts   (EBAY_CLIENT_ID / _SECRET, UPSTASH_REDIS_REST_URL / _TOKEN)
// This repo's logs are public: print counts only.
import { Redis } from "@upstash/redis";
import { alertPass, type Alert } from "../lib/alerts";
import { upgradeComp } from "../lib/comps/stats";
import type { SavedComp } from "../lib/comps/types";
import { ebayItemAvailable, ebayItemDetails, newestEbay } from "../lib/ebay";
import { sendToAll } from "../lib/push";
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

async function main() {
  const started = Date.now();
  const seen = new Set<string>();
  let comps: Record<string, SavedComp> = {};
  let pricesAt = 0;
  let total = 0;
  let looks = 0;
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
      // The first few looks and then one an hour, so a quiet log still shows it works.
      if (r.sent || r.full || looks < 3 || looks % 30 === 0) console.log(new Date().toISOString(), JSON.stringify(r));
      looks++;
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
