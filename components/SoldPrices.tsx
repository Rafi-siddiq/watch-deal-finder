import { useMemo, useState } from "react";
import type { Deal } from "@/lib/types";
import type { Candidate, SavedComp } from "@/lib/comps/types";
import { keyFromQuery, queryForDeal, refFromText, researchUrl, soldSearchUrl } from "@/lib/comps/key";
import { parseSoldPaste } from "@/lib/comps/parse";
import { compFlags, MIN_SALES, summarize } from "@/lib/comps/stats";
import { maxPay, type ResaleCosts } from "@/lib/comps/maxPay";
import { fmtMoney } from "@/components/dealUtils";
import { btn, field, LinkOut } from "@/components/ui";

const fmtDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

async function post(body: unknown) {
  const res = await fetch("/api/comps", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({ ok: false, error: `Server error ${res.status}` }));
  if (!j.ok) throw new Error(j.error || "Something went wrong");
  return j;
}

/**
 * The Sold prices page: look a watch up on eBay, paste what it shows, untick the wrong ones,
 * and save. Works for any watch, or for a deal when opened from one.
 */
export default function SoldPrices({
  deal,
  comps,
  costs,
  onCosts,
  onSaved,
  onDeleted,
  onBack,
}: {
  /** The deal this was opened from, if any. */
  deal: Deal | null;
  comps: Record<string, SavedComp>;
  costs: ResaleCosts;
  onCosts: (c: ResaleCosts) => void;
  onSaved: (c: SavedComp) => void;
  onDeleted: (key: string) => void;
  onBack: () => void;
}) {
  const [query, setQuery] = useState(deal ? queryForDeal(deal) : "");
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Candidate[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedKey, setSavedKey] = useState("");

  const name = query.trim();
  const key = name ? keyFromQuery(name) : "";
  const existing = key ? comps[key] : undefined;
  const kept = rows.filter((r) => r.include);
  const stats = useMemo(() => summarize(rows.filter((r) => r.include)), [rows]);
  const saved = useMemo(() => Object.values(comps).sort((a, b) => b.savedAt - a.savedAt), [comps]);

  function read(t: string, q = query) {
    setText(t);
    setRows(t.trim() ? parseSoldPaste(t, { ref: refFromText(q) }) : []);
    setError("");
    setSavedKey("");
  }

  function rename(q: string) {
    setQuery(q);
    // The reference decides which rows are a different model, so read the paste again when it changes.
    if (text && refFromText(q) !== refFromText(query)) read(text, q);
  }

  function open(c: SavedComp) {
    setQuery(c.label);
    read("");
    window.scrollTo({ top: 0 });
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      const j = await post({ action: "save", key, label: name, samples: kept.map(({ price, qty, soldDate }) => ({ price, qty, soldDate })) });
      onSaved(j.comp as SavedComp);
      setText("");
      setRows([]);
      setSavedKey(key);
    } catch (e) {
      setError(`Not saved: ${(e as Error).message}. Your paste is still here, so you can try again.`);
    } finally {
      setBusy(false);
    }
  }

  async function remove(c: SavedComp) {
    if (!window.confirm(`Delete the saved sold prices for ${c.label}?`)) return;
    try {
      await post({ action: "delete", key: c.key });
      onDeleted(c.key);
    } catch (e) {
      setError(`Not deleted: ${(e as Error).message}`);
    }
  }

  const toggle = (i: number) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, include: !r.include } : r)));

  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <section>
        {deal && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-brand-dim px-4 py-3">
            <p className="min-w-0 text-[14px]">
              <span className="block truncate font-medium">{deal.title}</span>
              <span className="text-muted">Asking {fmtMoney(deal.price)}</span>
            </p>
            <button onClick={onBack} className={`${btn.secondary} shrink-0`}>Back to deals</button>
          </div>
        )}

        <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
          <label htmlFor="comp-watch" className="block text-[15px] font-semibold">Which watch?</label>
          <p className="mt-0.5 text-[14px] text-muted">Brand and reference number work best.</p>
          <input id="comp-watch" value={query} onChange={(e) => rename(e.target.value)} placeholder="Tudor 91450" className={`${field} mt-2.5 h-11`} />
          {name && (
            <div className="mt-3 flex flex-wrap gap-2">
              <LinkOut href={researchUrl(name)} kind="primary">Open eBay research</LinkOut>
              <LinkOut href={soldSearchUrl(name)}>eBay sold listings</LinkOut>
            </div>
          )}

          <label htmlFor="comp-paste" className="mt-6 block text-[15px] font-semibold">Paste the results</label>
          <p className="mt-0.5 text-[14px] text-muted">
            On the eBay page, select everything (Ctrl+A), copy it (Ctrl+C), and paste it here. You can also type prices, like 1400, 1350, 1450.
          </p>
          <textarea
            id="comp-paste"
            value={text}
            onChange={(e) => read(e.target.value)}
            rows={rows.length ? 3 : 7}
            placeholder="Paste here"
            className={`${field} mt-2.5 py-2.5 text-[14px]`}
          />
          {text.trim() && rows.length === 0 && (
            <p className="mt-2 text-[14px] text-warning">No sold prices found in that. Make sure the Sold tab is selected on eBay and the results have loaded, then copy the page again.</p>
          )}
          {error && <p role="alert" className="mt-2 text-[14px] text-danger">{error}</p>}
        </div>

        {rows.length > 0 && stats && <Result median={stats.median} low={stats.low} high={stats.high} n={stats.n} costs={costs} ask={deal?.price} />}
        {rows.length === 0 && existing && (
          <Result
            median={existing.median}
            low={existing.low}
            high={existing.high}
            n={existing.n}
            costs={costs}
            ask={deal?.price}
            heading={savedKey === existing.key ? `Saved for ${existing.label}` : `Saved ${new Date(existing.savedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`}
            flags={compFlags(existing)}
          />
        )}

        {rows.length > 0 && (
          <div className="mt-4 rounded-xl border border-border bg-card">
            <div className="px-4 pb-3 pt-4 sm:px-5">
              <h2 className="text-[15px] font-semibold">Check the matches</h2>
              <p className="mt-0.5 text-[14px] text-muted">Untick anything that isn&apos;t the same watch. Prices include shipping, since that&apos;s what the buyer paid.</p>
            </div>
            <ul className="divide-y divide-border border-t border-border">
              {rows.map((r, i) => (
                <li key={i}>
                  <label className="flex cursor-pointer items-start gap-3 px-4 py-3 hover:bg-card-hover sm:px-5">
                    <input type="checkbox" checked={r.include} onChange={() => toggle(i)} className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-brand" />
                    <span className={`min-w-0 flex-1 ${r.include ? "" : "text-muted"}`}>
                      <span className="block text-[14px] leading-snug">{r.title}</span>
                      <span className="mt-0.5 block text-[13px] text-muted">
                        {[r.soldDate && fmtDate(r.soldDate), (r.qty ?? 1) > 1 && `${r.qty} sold`, r.shipping && `includes ${fmtMoney(r.shipping)} shipping`].filter(Boolean).join(", ")}
                        {r.reason && <span className="block text-warning">{r.reason}</span>}
                      </span>
                    </span>
                    <span className={`text-[15px] font-medium tabular-nums ${r.include ? "" : "text-muted line-through"}`}>{fmtMoney(r.price)}</span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] flex items-center justify-between gap-3 rounded-b-xl border-t border-border bg-card px-4 py-3 sm:bottom-0 sm:px-5">
              <p className="text-[14px] text-muted">
                {kept.length} of {rows.length} ticked
              </p>
              <button onClick={save} disabled={busy || !kept.length || !name} className={btn.primary}>
                {busy ? "Saving…" : name ? "Save sold prices" : "Name the watch to save"}
              </button>
            </div>
          </div>
        )}
      </section>

      <aside className="flex flex-col gap-6">
        <Costs costs={costs} onChange={onCosts} />
        <div>
          <h2 className="text-[15px] font-semibold">Saved watches</h2>
          {saved.length === 0 ? (
            <p className="mt-1 text-[14px] text-muted">Watches you save show up here, and on any deal with the same reference.</p>
          ) : (
            <ul className="mt-2 divide-y divide-border rounded-xl border border-border bg-card">
              {saved.map((c) => (
                <li key={c.key} className="flex items-center gap-2 py-1 pl-4 pr-1.5">
                  <button onClick={() => open(c)} className="min-w-0 flex-1 py-2 text-left">
                    <span className="flex justify-between gap-3 text-[14px]">
                      <span className="truncate font-medium">{c.label}</span>
                      <span className="tabular-nums">{fmtMoney(c.median)}</span>
                    </span>
                    <span className="flex justify-between gap-3 text-[13px] text-muted">
                      <span className={compFlags(c).length ? "text-warning" : ""}>{compFlags(c)[0] ?? `${c.n} sales`}</span>
                      <span className="shrink-0 tabular-nums">pay {fmtMoney(maxPay(c.median, costs))}</span>
                    </span>
                  </button>
                  <button onClick={() => remove(c)} aria-label={`Delete ${c.label}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-card-hover hover:text-danger">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}

/** The answer: what it sells for and the most to pay. */
function Result({ median, low, high, n, costs, ask, heading, flags = [] }: { median: number; low: number; high: number; n: number; costs: ResaleCosts; ask?: number; heading?: string; flags?: string[] }) {
  const limit = maxPay(median, costs);
  const notes = heading ? flags : n < MIN_SALES ? [`Only ${n} sale${n === 1 ? "" : "s"}, too few to rely on`] : [];
  return (
    <div className="mt-4 rounded-xl border border-border bg-card p-4 sm:p-5" aria-live="polite">
      {heading && <h2 className="mb-3 text-[15px] font-semibold">{heading}</h2>}
      <dl className="grid grid-cols-2 gap-4">
        <div>
          <dt className="text-[14px] text-muted">Pay at most</dt>
          <dd className="text-[30px] font-semibold leading-tight tabular-nums tracking-tight text-success">{fmtMoney(limit)}</dd>
        </div>
        <div>
          <dt className="text-[14px] text-muted">Typical sold price</dt>
          <dd className="text-[30px] font-semibold leading-tight tabular-nums tracking-tight">{fmtMoney(median)}</dd>
        </div>
      </dl>
      <p className="mt-2 text-[14px] text-muted">
        {n} sale{n === 1 ? "" : "s"} from {fmtMoney(low)} to {fmtMoney(high)}.
        {ask !== undefined && (ask > limit ? ` The asking price is ${fmtMoney(ask - limit)} over your limit.` : ` The asking price is ${fmtMoney(limit - ask)} under your limit.`)}
      </p>
      {notes.map((f) => <p key={f} className="mt-1 text-[14px] text-warning">{f}</p>)}
    </div>
  );
}

function Costs({ costs, onChange }: { costs: ResaleCosts; onChange: (c: ResaleCosts) => void }) {
  const fields: { key: keyof ResaleCosts; label: string; unit: string }[] = [
    { key: "feePct", label: "Selling fees", unit: "%" },
    { key: "shipping", label: "Shipping to your buyer", unit: "$" },
    { key: "profit", label: "Profit you want", unit: "$" },
  ];
  return (
    <div>
      <h2 className="text-[15px] font-semibold">Your costs</h2>
      <div className="mt-2 divide-y divide-border rounded-xl border border-border bg-card">
        {fields.map((f) => (
          <label key={f.key} className="flex items-center justify-between gap-3 px-4 py-2 text-[14px]">
            {f.label}
            <span className="flex items-center gap-1.5 text-muted">
              {f.unit === "$" && "$"}
              <input
                type="number"
                min={0}
                max={f.key === "feePct" ? 60 : undefined}
                value={costs[f.key]}
                onChange={(e) => onChange({ ...costs, [f.key]: Math.max(0, Number(e.target.value) || 0) })}
                className="h-9 w-20 rounded-lg border border-border bg-background px-2 text-right tabular-nums text-foreground outline-none focus:border-brand"
              />
              {f.unit === "%" && "%"}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
