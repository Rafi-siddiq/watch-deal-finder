import type { NextApiRequest, NextApiResponse } from "next";
import { runReview } from "@/lib/scan";
import { underDailyLimit } from "@/lib/redis";

const REVIEWS_PER_DAY = 20;

export const config = { maxDuration: 60 };

/**
 * POST /api/review -> Claude reviews new/changed deals (dashboard calls this right
 * after "Check now"). Limited per day. No-op unless ANTHROPIC_API_KEY is set.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "method not allowed" });
  }
  try {
    if (!(await underDailyLimit("review", REVIEWS_PER_DAY))) return res.status(429).json({ ok: false, error: "daily review limit reached" });
    return res.status(200).json({ ok: true, ...(await runReview()) });
  } catch (e) {
    console.error("[api/review] failed:", (e as Error).message);
    return res.status(502).json({ ok: false, error: (e as Error).message });
  }
}
