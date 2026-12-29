import type { NextApiRequest, NextApiResponse } from "next";
import { chrono24LoadAll, chrono24Save, compsDelete, compsGet, compsLoadAll, compsSave, compsSaveMany } from "@/lib/redis";
import { addSales, condense, mergeSales, upgradeComp } from "@/lib/comps/stats";
import type { Chrono24Check } from "@/lib/comps/chrono24";
import { VENUES } from "@/lib/comps/venues";
import type { SavedComp, VenueSales } from "@/lib/comps/types";

/**
 * Sold-price comps, entered by hand (pasted from eBay, Chrono24 or anywhere else).
 *   GET                                   -> { comps: Record<key, SavedComp>, checks: Record<key, Chrono24Check> }
 *   POST { action:"save", key, label, venue, samples:[{price,qty?,soldDate?}] } -> { comp }
 *   POST { action:"saveMany", venue, watches:[{key,label,samples}] } -> { comps }   (adds to what is saved)
 *   POST { action:"chrono24", key, label, check:{usLow?,usMedian?,usN,low,n,unread} } -> { check }
 *   POST { action:"delete", key }
 * Only numbers and dates are stored: no seller names, item links or photos.
 */
export const config = { api: { bodyParser: { sizeLimit: "1mb" } } };

const MAX_WATCHES = 400;

/** Keep only price, count and date from what was sent. */
function cleanSales(samples: unknown): VenueSales["sales"] {
  return (Array.isArray(samples) ? samples : [])
    .slice(0, 500)
    .map((s: { price?: unknown; qty?: unknown; soldDate?: unknown }) => ({
      price: Number(s?.price),
      qty: Math.max(1, Math.floor(Number(s?.qty)) || 1),
      soldDate: typeof s?.soldDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.soldDate) ? s.soldDate : undefined,
    }))
    .filter((s) => Number.isFinite(s.price) && s.price > 0);
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    if (req.method === "GET") {
      // The Chrono24 checks are an extra: sold prices still load without them.
      const [all, checks] = await Promise.all([compsLoadAll<SavedComp>(), chrono24LoadAll<Chrono24Check>().catch(() => ({}))]);
      const { comps, removed } = condense(Object.fromEntries(Object.entries(all).map(([k, c]) => [k, upgradeComp(c)])));
      // Only when a watch was saved under two spellings: keep the joined entry, then drop the old ones.
      if (removed.length) {
        const joined = Object.fromEntries(Object.entries(comps).filter(([k, c]) => JSON.stringify(all[k]) !== JSON.stringify(c)));
        if (Object.keys(joined).length) await compsSaveMany(joined);
        await compsDelete(...removed);
      }
      return res.status(200).json({ ok: true, comps, checks });
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ ok: false, error: "method not allowed" });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;

    const venue = VENUES.find((v) => v.id === body.venue)?.id;

    if (body.action === "saveMany") {
      if (!venue) return res.status(400).json({ ok: false, error: "venue required" });
      const watches = Array.isArray(body.watches) ? (body.watches as { key?: unknown; label?: unknown; samples?: unknown }[]) : [];
      if (!watches.length) return res.status(400).json({ ok: false, error: "nothing to save" });
      if (watches.length > MAX_WATCHES) return res.status(400).json({ ok: false, error: `save up to ${MAX_WATCHES} watches at a time` });
      const saved = await compsLoadAll<SavedComp>();
      const comps: Record<string, SavedComp> = {};
      for (const w of watches) {
        const sales = cleanSales(w?.samples);
        if (typeof w?.key !== "string" || !/^ref:[a-z0-9.-]{3,40}$/.test(w.key) || !sales.length) continue;
        const label = typeof w.label === "string" ? w.label.slice(0, 120) : w.key;
        const comp = addSales(saved[w.key] && upgradeComp(saved[w.key]), w.key, label, venue, sales);
        if (comp) comps[w.key] = comp;
      }
      if (!Object.keys(comps).length) return res.status(400).json({ ok: false, error: "no valid prices to save" });
      await compsSaveMany(comps);
      return res.status(200).json({ ok: true, comps });
    }

    const key = typeof body.key === "string" ? body.key.slice(0, 120) : "";
    if (!key) return res.status(400).json({ ok: false, error: "key required" });

    if (body.action === "chrono24") {
      const c = (body.check ?? {}) as Record<string, unknown>;
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 10_000_000 ? Math.round(v) : undefined);
      const [low, n, usN] = [num(c.low), num(c.n), num(c.usN)];
      if (!/^ref:[a-z0-9.-]{3,40}$/.test(key) || !low || !n || usN === undefined) return res.status(400).json({ ok: false, error: "no valid prices to save" });
      const label = typeof body.label === "string" ? body.label.slice(0, 120) : key;
      const check: Chrono24Check = { key, label, at: Date.now(), usLow: usN ? num(c.usLow) || undefined : undefined, usMedian: usN ? num(c.usMedian) || undefined : undefined, usN, low, n, unread: num(c.unread) ?? 0 };
      await chrono24Save(key, check);
      return res.status(200).json({ ok: true, check });
    }

    if (body.action === "delete") {
      await compsDelete(key);
      return res.status(200).json({ ok: true });
    }

    if (body.action === "save") {
      const label = typeof body.label === "string" ? body.label.slice(0, 120) : key;
      if (!venue) return res.status(400).json({ ok: false, error: "venue required" });
      const sales = cleanSales(body.samples);
      if (!sales.length) return res.status(400).json({ ok: false, error: "no valid prices to save" });
      const prev = await compsGet<SavedComp>(key);
      const comp = mergeSales(prev ? upgradeComp(prev) : undefined, key, label, venue, sales);
      await compsSave(key, comp);
      return res.status(200).json({ ok: true, comp });
    }

    return res.status(400).json({ ok: false, error: "unknown action" });
  } catch (e) {
    return res.status(500).json({ ok: false, error: (e as Error).message });
  }
}
