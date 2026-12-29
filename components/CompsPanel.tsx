import { useMemo, useState } from "react";
import type { Deal } from "@/lib/types";
import type { Candidate, SavedComp } from "@/lib/comps/types";
import { compFlags } from "@/lib/comps/stats";
import { compKey, compLabel, soldSearchUrl } from "@/lib/comps/key";
import { DEFAULT_MAXPAY, maxPay } from "@/lib/comps/maxPay";
import { fmtMoney } from "@/components/dealUtils";

/** Highest price to pay for this deal given its saved comp, with the numbers behind it. */
export function maxPayFor(comp: SavedComp | undefined) {
  if (!comp) return null;
  return maxPay({ resale: comp.median, ...DEFAULT_MAXPAY });
}

/** One-line summary of a saved comp: median, range, count, age, warnings. */
export function CompSummary({ deal, comp }: { deal: Deal; comp?: SavedComp }) {
  if (!comp) return null;
  const flags = compFlags(comp);
  const limit = maxPayFor(comp)!;
  const over = deal.price > limit;
  return (
    <div className="rounded-xl bg-background p-3 text-[12.5px] leading-snug">
      <p>
        <span className="text-muted">Sold comps:</span>{" "}
        <span className="font-mono font-semibold tabular-nums">{fmtMoney(comp.median)}</span> median
        <span className="text-muted">
          {" "}· {fmtMoney(comp.low)}–{fmtMoney(comp.high)} · {comp.n} sales · saved {new Date(comp.savedAt).toLocaleDateString("en-US")}
        </span>
      </p>
      <p className="mt-1">
        <span className="text-muted">Pay at most</span>{" "}
        <span className={`font-mono font-semibold tabular-nums ${over ? "text-warning" : "text-success"}`}>{fmtMoney(limit)}</span>
        <span className="text-muted">
          {" "}after {Math.round(DEFAULT_MAXPAY.feePct * 100)}% fees, {fmtMoney(DEFAULT_MAXPAY.shipping)} shipping and {fmtMoney(DEFAULT_MAXPAY.targetProfit)} profit
        </span>
        {over && <span className="text-warning"> · asking is {fmtMoney(deal.price - limit)} over</span>}
      </p>
      {flags.map((f) => (
        <p key={f} className="mt-1 text-warning">⚠ {f}</p>
      ))}
    </div>
  );
}

/** Paste box: parse, review, save. Nothing is saved until you press Save. */
export default function CompsPanel({ deal, comp, onSaved }: { deal: Deal; comp?: SavedComp; onSaved: (c: SavedComp) => void }) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Candidate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const key = compKey(deal);
  const label = compLabel(deal);

  const kept = useMemo(() => (rows ?? []).filter((r) => r.include), [rows]);

  async function parse() {
    setBusy(true);
    setNote("");
    try {
      const res = await fetch("/api/comps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "parse", text, ref: deal.refNumber }),
      }).then((r) => r.json());
      if (!res.ok) throw new Error(res.error);
      setRows(res.candidates as Candidate[]);
      if (!res.candidates.length) setNote("Found no prices in that. Paste the results page text, or type prices separated by commas.");
    } catch (e) {
      setNote((e as Error).message || "Couldn't read that.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setNote("");
    try {
      const res = await fetch("/api/comps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save", key, label, samples: kept.map((r) => ({ price: r.price, soldDate: r.soldDate })) }),
      }).then((r) => r.json());
      if (!res.ok) throw new Error(res.error);
      onSaved(res.comp as SavedComp);
      setRows(null);
      setText("");
      setNote("Saved.");
    } catch (e) {
      setNote((e as Error).message || "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  const toggle = (i: number) => setRows((rs) => rs && rs.map((r, j) => (j === i ? { ...r, include: !r.include } : r)));
  const setPrice = (i: number, v: string) =>
    setRows((rs) => rs && rs.map((r, j) => (j === i ? { ...r, price: Number(v.replace(/[^0-9.]/g, "")) || 0 } : r)));

  return (
    <div className="flex flex-col gap-3">
      <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted">Sold prices · {label}</p>
      <CompSummary deal={deal} comp={comp} />
      <a
        href={soldSearchUrl(deal)}
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-2xl border border-border px-4 py-2.5 text-center text-[13px] text-foreground transition-colors duration-150 hover:bg-brand-dim"
      >
        Open eBay sold results ↗
      </a>
      <p className="text-[12px] leading-relaxed text-muted">
        Signed in to eBay, select the whole results page (Ctrl+A, Ctrl+C) and paste below. Terapeak tables work too, or just type prices like 1400, 1350, 1450.
      </p>
      {!rows && (
        <>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            placeholder="Paste sold results here"
            className="w-full rounded-xl border border-border bg-background p-3 text-[13px] outline-none focus:border-brand"
          />
          <button
            onClick={parse}
            disabled={busy || !text.trim()}
            className="rounded-2xl border border-brand/40 px-4 py-2.5 text-[13px] font-medium text-brand transition-colors duration-150 hover:bg-brand-dim disabled:opacity-40"
          >
            {busy ? "Reading…" : "Find the sales"}
          </button>
        </>
      )}
      {rows && rows.length > 0 && (
        <>
          <p className="text-[12.5px] text-muted">Untick anything that isn&apos;t the right watch, fix a price if it was misread, then save.</p>
          <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
            {rows.map((r, i) => (
              <li key={i} className={`flex items-start gap-2 rounded-xl border border-border p-2 ${r.include ? "" : "opacity-50"}`}>
                <input type="checkbox" checked={r.include} onChange={() => toggle(i)} className="mt-1" aria-label="Include this sale" />
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-[12.5px] leading-snug">{r.title}</p>
                  <p className="text-[11px] text-muted">
                    {r.soldDate ?? "no date"}
                    {r.reason ? ` · ${r.reason}` : ""}
                  </p>
                </div>
                <input
                  value={r.price}
                  onChange={(e) => setPrice(i, e.target.value)}
                  inputMode="decimal"
                  className="w-20 rounded-lg border border-border bg-background px-2 py-1 text-right font-mono text-[12.5px]"
                  aria-label="Sale price"
                />
              </li>
            ))}
          </ul>
          <p className="text-[12.5px]">
            Saving <span className="font-semibold">{kept.length}</span> of {rows.length} sales
            {kept.length > 0 && kept.length < 5 && <span className="text-warning"> · fewer than 5 will be flagged as thin</span>}
          </p>
          <div className="flex gap-2">
            <button
              onClick={save}
              disabled={busy || kept.length === 0}
              className="flex-1 rounded-2xl bg-brand px-4 py-2.5 text-[13px] font-medium text-on-brand transition-colors duration-150 hover:bg-brand-hover disabled:opacity-40"
            >
              {busy ? "Saving…" : `Save for ${label}`}
            </button>
            <button onClick={() => setRows(null)} className="rounded-2xl border border-border px-3.5 py-2.5 text-[13px] text-muted hover:bg-brand-dim">
              Back
            </button>
          </div>
        </>
      )}
      {note && <p className="text-[12.5px] text-muted">{note}</p>}
    </div>
  );
}
