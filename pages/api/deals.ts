import type { NextApiRequest, NextApiResponse } from "next";
import { getDeals } from "@/lib/redis";
import { recentDrops } from "@/lib/drops";
import type { Deal } from "@/lib/types";

/**
 * GET /api/deals -> { ok, deals, total } (newest-first as stored).
 * Optional ?limit=&offset= paginate the stored set (default: return all, capped
 * per source by getDeals). `total` is the full count before slicing.
 * Protected by middleware (requires the PIN cookie).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  // The browser may reuse this for a minute (private: never shared, since the PIN cookie gates it),
  // so reloads and tab switches do not each hit Redis.
  res.setHeader("Cache-Control", "private, max-age=60");
  try {
    const all: Deal[] = await getDeals();
    const total = all.length;

    const offset = clampInt(req.query.offset, 0, 0, total);
    const limit = clampInt(req.query.limit, total, 0, total);
    const deals = limit === total && offset === 0 ? all : all.slice(offset, offset + limit);

    // Drop alerts from the last 30 days ride along for the Drops tab and banner.
    const d = await recentDrops(30).catch(() => ({ checkedAt: null, brands: [] as string[], events: [], current: [] }));
    return res.status(200).json({ ok: true, total, deals, drops: d.events, dropsMeta: { checkedAt: d.checkedAt, brands: d.brands, current: d.current } });
  } catch (e) {
    console.error("[api/deals] failed:", (e as Error).message);
    return res.status(500).json({ ok: false, error: (e as Error).message, deals: [], total: 0 });
  }
}

function clampInt(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(Array.isArray(v) ? v[0] : v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}
