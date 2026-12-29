import type { NextApiRequest, NextApiResponse } from "next";
import { compsDelete, compsLoadAll, compsSave } from "@/lib/redis";
import { summarize } from "@/lib/comps/stats";
import type { CompSample, SavedComp } from "@/lib/comps/types";

/**
 * Sold-price comps, entered by hand (paste from eBay's sold results). PIN-gated by proxy.ts.
 *   GET                                   -> { comps: Record<key, SavedComp> }
 *   POST { action:"save", key, label, samples:[{price,qty?,soldDate?}] } -> { comp }
 *   POST { action:"delete", key }
 * Only numbers and dates are stored: no seller names, item links or photos.
 */
export const config = { api: { bodyParser: { sizeLimit: "1mb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    if (req.method === "GET") {
      return res.status(200).json({ ok: true, comps: await compsLoadAll<SavedComp>() });
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ ok: false, error: "method not allowed" });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;

    const key = typeof body.key === "string" ? body.key.slice(0, 120) : "";
    if (!key) return res.status(400).json({ ok: false, error: "key required" });

    if (body.action === "delete") {
      await compsDelete(key);
      return res.status(200).json({ ok: true });
    }

    if (body.action === "save") {
      const label = typeof body.label === "string" ? body.label.slice(0, 120) : key;
      const samples: CompSample[] = (Array.isArray(body.samples) ? body.samples : [])
        .slice(0, 500)
        .map((s: { price?: unknown; qty?: unknown; soldDate?: unknown }) => ({
          title: "",
          price: Number(s?.price),
          qty: Math.max(1, Math.floor(Number(s?.qty)) || 1),
          soldDate: typeof s?.soldDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.soldDate) ? s.soldDate : undefined,
        }))
        .filter((s) => Number.isFinite(s.price) && s.price > 0);
      const stats = summarize(samples);
      if (!stats) return res.status(400).json({ ok: false, error: "no valid prices to save" });
      const comp: SavedComp = { key, label, ...stats, savedAt: Date.now(), source: "paste" };
      await compsSave(key, comp);
      return res.status(200).json({ ok: true, comp });
    }

    return res.status(400).json({ ok: false, error: "unknown action" });
  } catch (e) {
    return res.status(500).json({ ok: false, error: (e as Error).message });
  }
}
