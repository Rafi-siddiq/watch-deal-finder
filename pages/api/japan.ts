import type { NextApiRequest, NextApiResponse } from "next";
import { loadJapan } from "@/lib/japanScan";

/** GET /api/japan -> { ok, list }: Yahoo Japan auctions from the last scan, or null before the first one. */
export default async function handler(_req: NextApiRequest, res: NextApiResponse) {
  // Only fetched when the Japan page opens, and reused for a minute, so it stays cheap on Redis.
  res.setHeader("Cache-Control", "private, max-age=60");
  try {
    return res.status(200).json({ ok: true, list: await loadJapan() });
  } catch (e) {
    console.error("[api/japan] failed:", (e as Error).message);
    res.setHeader("Cache-Control", "no-store");
    return res.status(500).json({ ok: false, error: "Couldn't read the saved auctions" });
  }
}
