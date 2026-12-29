import type { NextApiRequest, NextApiResponse } from "next";
import { runScan } from "@/lib/scan";
import { underDailyLimit } from "@/lib/redis";

/** Scans use the most Redis commands of anything on the site; the scheduled ones are not counted here. */
const SCANS_PER_DAY = 20;

export const config = { maxDuration: 60 };

/**
 * POST /api/scan -> run one scan now (Reddit via WatchRecon, then eBay, then
 * sold/ended cleanup), for the dashboard's "Check now" button. Limited per day.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "method not allowed" });
  }
  try {
    if (!(await underDailyLimit("scan", SCANS_PER_DAY))) {
      return res.status(429).json({ ok: false, error: `that's ${SCANS_PER_DAY} checks today, the daily limit. The scheduled checks keep running` });
    }
    // 3 days: catches new posts plus recently bumped older listings (lowball targets).
    const s = await runScan(3);
    return res.status(s.reddit.ok || s.ebay.ok ? 200 : 502).json({ ok: s.reddit.ok || s.ebay.ok, ...s });
  } catch (e) {
    console.error("[api/scan] failed:", (e as Error).message);
    return res.status(502).json({ ok: false, error: (e as Error).message });
  }
}
