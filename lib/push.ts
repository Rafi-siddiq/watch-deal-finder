import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";
import * as webpush from "web-push";
import type { PushSubscription } from "web-push";

/**
 * Notifications sent straight to a phone's browser (web push): no app, no account.
 * The site saves each phone that turned alerts on; the alert job (scripts/ebay-alerts.ts) sends to them.
 * Upstash is only touched when a phone is turned on or off, or an alert goes out.
 */
const KEYS = "push:keys"; // our signing keys, made once by the site. Never print or return the private one.
const PHONES = "push:phones"; // hash: id -> PushSubscription JSON
const SITE = "https://watch-deal-finder.vercel.app";
const MAX_PHONES = 10;
/** An alert that can't be delivered within this is too old to act on. */
const TTL_SECONDS = 60 * 60;

/** The browsers' own push services. Anything else would let a visitor make the server call any address. */
const PUSH_HOSTS = /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[\w-]+\.notify\.windows\.com)$/;

export interface Notice {
  title: string;
  message: string;
  url: string;
  /** Adds a "Check seller" button that opens this. */
  check?: string;
}
interface Keys {
  publicKey: string;
  privateKey: string;
}

let client: Redis | null = null;
const redis = () => (client ??= Redis.fromEnv());
const idOf = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex").slice(0, 32);

async function keys(): Promise<Keys> {
  const saved = await redis().get<Keys>(KEYS);
  if (saved) return saved;
  await redis().set(KEYS, webpush.generateVAPIDKeys(), { nx: true });
  // Read back: another request may have made them first.
  return (await redis().get<Keys>(KEYS))!;
}

export const publicKey = async (): Promise<string> => (await keys()).publicKey;

/** A browser's subscription, checked and cut down to what sending needs. */
export function readSubscription(v: unknown): PushSubscription | null {
  const s = v as Partial<PushSubscription> | null;
  const [endpoint, p256dh, auth] = [s?.endpoint, s?.keys?.p256dh, s?.keys?.auth];
  if (typeof endpoint !== "string" || endpoint.length > 1000 || !URL.canParse(endpoint)) return null;
  const u = new URL(endpoint);
  if (u.protocol !== "https:" || u.port || !PUSH_HOSTS.test(u.hostname)) return null;
  const key = /^[\w-]{16,200}={0,2}$/;
  return typeof p256dh === "string" && typeof auth === "string" && key.test(p256dh) && key.test(auth) ? { endpoint, keys: { p256dh, auth } } : null;
}

/** Save a phone. False when the list is full. */
export async function addPhone(sub: PushSubscription): Promise<boolean> {
  const ids = await redis().hkeys(PHONES);
  const id = idOf(sub.endpoint);
  if (!ids.includes(id) && ids.length >= MAX_PHONES) return false;
  await redis().hset(PHONES, { [id]: JSON.stringify(sub) });
  return true;
}

export async function removePhone(endpoint: string): Promise<void> {
  await redis().hdel(PHONES, idOf(endpoint));
}

async function deliver(sub: PushSubscription, notice: Notice, k: Keys): Promise<"sent" | "gone" | "failed"> {
  try {
    await webpush.sendNotification(sub, JSON.stringify(notice), { vapidDetails: { subject: SITE, ...k }, TTL: TTL_SECONDS, urgency: "high", timeout: 15_000 });
    return "sent";
  } catch (e) {
    return e instanceof webpush.WebPushError && (e.statusCode === 404 || e.statusCode === 410) ? "gone" : "failed";
  }
}

export const sendTo = async (sub: PushSubscription, notice: Notice) => deliver(sub, notice, await keys());

/** Send to every phone with alerts on. Phones that turned them off in the browser are forgotten. */
export async function sendToAll(notice: Notice): Promise<number> {
  const phones = Object.entries((await redis().hgetall<Record<string, PushSubscription | string>>(PHONES)) ?? {});
  if (!phones.length) return 0;
  const k = await keys();
  const results = await Promise.all(phones.map(async ([id, s]) => ({ id, result: await deliver(typeof s === "string" ? JSON.parse(s) : s, notice, k) })));
  const gone = results.filter((r) => r.result === "gone").map((r) => r.id);
  if (gone.length) await redis().hdel(PHONES, ...gone);
  const sent = results.filter((r) => r.result === "sent").length;
  if (!sent && gone.length < phones.length) throw new Error("no phone could be reached");
  return sent;
}
