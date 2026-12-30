import type { NextApiRequest, NextApiResponse } from "next";
import { addPhone, publicKey, readSubscription, removePhone, sendTo } from "@/lib/push";
import { underDailyLimit } from "@/lib/redis";

/**
 * Phone alerts for this browser.
 *   GET                              -> { key }: the public key a browser needs to turn alerts on
 *   POST { action:"on", phone }      -> save it and send it a first notification
 *   POST { action:"off", endpoint }  -> forget it
 */
const MAX_A_DAY = 30;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    if (req.method === "GET") return res.status(200).json({ ok: true, key: await publicKey() });
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ ok: false, error: "method not allowed" });
    }
    const body = (req.body ?? {}) as { action?: unknown; phone?: unknown; endpoint?: unknown };
    if (body.action === "off" && typeof body.endpoint === "string") {
      await removePhone(body.endpoint);
      return res.status(200).json({ ok: true });
    }
    const phone = body.action === "on" ? readSubscription(body.phone) : null;
    if (!phone) return res.status(400).json({ ok: false, error: "this browser can't get alerts" });
    if (!(await underDailyLimit("alerts", MAX_A_DAY))) return res.status(429).json({ ok: false, error: "too many tries today, try again tomorrow" });
    if (!(await addPhone(phone))) return res.status(409).json({ ok: false, error: "ten devices already get alerts" });
    const result = await sendTo(phone, { title: "Watch alerts are on", message: "You'll get one like this when a watch is listed far under what it sells for.", url: "/" });
    if (result === "sent") return res.status(200).json({ ok: true });
    await removePhone(phone.endpoint);
    return res.status(502).json({ ok: false, error: "the test notification didn't go through" });
  } catch {
    return res.status(500).json({ ok: false, error: "something went wrong" });
  }
}
