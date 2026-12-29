import { useMemo, useState } from "react";
import type { Deal } from "@/lib/types";
import type { Candidate, PriceStats, SavedComp, Venue } from "@/lib/comps/types";
import { chrono24Url, keyFromQuery, queryForDeal, refFromText, researchUrl, soldSearchUrl } from "@/lib/comps/key";
import { isForSalePaste, onlyNewWatches, parseSoldPaste } from "@/lib/comps/parse";
import { compFlags, MIN_SALES, summarize, typicalPrice, type Typical } from "@/lib/comps/stats";
import { SELL_ON, VENUES, venueLabel } from "@/lib/comps/venues";
import { maxPay, type ResaleCosts } from "@/lib/comps/maxPay";
import { fmtMoney } from "@/components/dealUtils";
import CopyBack from "@/components/CopyBack";
import ManyPrices, { ALL_NEW, FOR_SALE } from "@/components/ManyPrices";
import { btn, field, LinkOut, pill } from "@/components/ui";
import { useCopiedPage } from "@/components/useCopiedPage";

const fmtDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

async function post(body: unknown) {
  const res = await fetch("/api/comps", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({ ok: false, error: `Server error ${res.status}` }));
  if (!j.ok) throw new Error(j.error || "Something went wrong");
  return j;
}

/**
 * The Sold prices page: look a watch up, paste what it shows, untick the wrong ones, and save.
 * Each place it sold (eBay, Chrono24, your own sales) is kept apart and combined into one price.
 * Works for any watch, or for a deal when opened from one.
 */
export default function SoldPrices({
  deal,
  deals,
  comps,
  costs,
  onCosts,
  onSaved,
  onDeleted,
  onRefresh,
  onBack,
}: {
  /** The deal this was opened from, if any. */
  deal: Deal | null;
  /** The whole deal list, to suggest which brands to look up. */
  deals: Deal[];
  comps: Record<string, SavedComp>;
  costs: ResaleCosts;
  onCosts: (c: ResaleCosts) => void;
  onSaved: (c: SavedComp[]) => void;
  onDeleted: (key: string) => void;
  /** Starts waiting for a fresh eBay page for this saved watch. */
  onRefresh: (c: SavedComp) => void;
  onBack: () => void;
}) {
  const [query, setQuery] = useState(deal ? queryForDeal(deal) : "");
  const [many, setMany] = useState(false);
  const [text, setText] = useState("");
  const [venue, setVenue] = useState<Venue>("ebay");
  const [rows, setRows] = useState<Candidate[]>([]);
  const [showAll, setShowAll] = useState(false);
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
    // Only eBay's research table has this text, so the place is certain.
    if (/preview full size image/i.test(t)) setVenue("ebay");
    setError("");
    setSavedKey("");
  }

  const page = useCopiedPage((t) => {
    if (isForSalePaste(t)) return FOR_SALE;
    read(t);
  });

  function rename(q: string) {
    setQuery(q);
    // The reference decides which rows are a different model, so read the paste again when it changes.
    if (text && refFromText(q) !== refFromText(query)) read(text, q);
  }

  function open(c: SavedComp) {
    setMany(false);
    setQuery(c.label);
    read("");
    window.scrollTo({ top: 0 });
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      const j = await post({ action: "save", key, label: name, venue, samples: kept.map(({ price, qty, soldDate }) => ({ price, qty, soldDate })) });
      onSaved([j.comp as SavedComp]);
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
    <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-14">
      <section>
        {deal && (
          <div className="mb-6 flex items-center justify-between gap-3 rounded-xl bg-surface px-4 py-3">
            <p className="min-w-0 text-[14px]">
              <span className="block truncate font-medium">{deal.title}</span>
              <span className="text-muted">Asking {fmtMoney(deal.price)}</span>
            </p>
            <button onClick={onBack} className={`${btn.secondary} shrink-0`}>Back to deals</button>
          </div>
        )}

        <div>
          <h2 className="mb-5 text-[26px] font-semibold leading-tight tracking-tight">Sold prices</h2>
          <div role="group" aria-label="How many watches" className="mb-6 flex gap-2">
            <button type="button" onClick={() => setMany(false)} aria-pressed={!many} className={pill(!many)}>One watch</button>
            <button type="button" onClick={() => setMany(true)} aria-pressed={many} className={pill(many)}>Many at once</button>
          </div>
          {!many && (
            <>
          <label htmlFor="comp-watch" className="block text-[15px] font-semibold">Which watch?</label>
          <p className="mt-0.5 text-[14px] text-muted">Brand and reference number work best.</p>
          <input id="comp-watch" value={query} onChange={(e) => rename(e.target.value)} placeholder="Tudor 91450" className={`${field} mt-2.5 h-11`} />
          {name && (
            <div className="mt-3 flex flex-wrap gap-2">
              <LinkOut href={researchUrl(name)} kind="primary" onClick={() => page.start(name)}>eBay research</LinkOut>
              <LinkOut href={soldSearchUrl(name)}>eBay sold listings</LinkOut>
              <LinkOut href={chrono24Url(name)}>Chrono24</LinkOut>
            </div>
          )}
          <CopyBack page={page} className="mt-4" />
            </>
          )}

          <fieldset className="mt-6">
            <legend className="text-[15px] font-semibold">Where did they sell?</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {VENUES.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setVenue(v.id)}
                  aria-pressed={venue === v.id}
                  className={pill(venue === v.id)}
                >
                  {v.label}
                </button>
              ))}
            </div>
          </fieldset>

          {many ? (
            <ManyPrices
              venue={venue}
              deals={deals}
              comps={comps}
              onSave={async (watches) => {
                const saved = Object.values((await post({ action: "saveMany", venue, watches })).comps as Record<string, SavedComp>);
                onSaved(saved);
                return saved.length;
              }}
            />
          ) : (
            <>
          <label htmlFor="comp-paste" className="mt-6 block text-[15px] font-semibold">{venue === "mine" ? "What did you sell it for?" : "Paste the results"}</label>
          <p className="mt-0.5 text-[14px] text-muted">{HOW_TO[venue]}</p>
          <textarea
            id="comp-paste"
            value={text}
            onChange={(e) => read(e.target.value)}
            rows={rows.length ? 2 : 4}
            placeholder={venue === "mine" ? "1400, 1350" : "Paste here"}
            className={`${field} mt-2.5 py-2.5 text-[14px]`}
          />
          {text.trim() && rows.length === 0 && (
            <p className="mt-2 text-[14px] text-warning">{isForSalePaste(text) ? FOR_SALE : "No sold prices found in that. Make sure the sold results have loaded, then copy the page again, or type the prices."}</p>
          )}
          {rows.length > 0 && !stats && onlyNewWatches(rows) && <p role="status" className="mt-2 text-[14px] text-warning">{ALL_NEW}</p>}
            </>
          )}
          {error && <p role="alert" className="mt-2 text-[14px] text-danger">{error}</p>}
        </div>

        {!many && rows.length > 0 && stats && <Result price={{ ...stats, venue }} costs={costs} ask={deal?.price} />}
        {!many && rows.length === 0 && existing && (
          <Result
            price={typicalPrice(existing, costs.sellOn)}
            comp={existing}
            costs={costs}
            ask={deal?.price}
            heading={savedKey === existing.key ? `Saved for ${existing.label}` : `Saved ${new Date(existing.savedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`}
            flags={compFlags(existing)}
          />
        )}

        {!many && rows.length > 0 && (
          <div className="mt-8">
            <div className="pb-3">
              <h2 className="text-[15px] font-semibold">Check the matches</h2>
              <p className="mt-0.5 text-[14px] text-muted">Untick anything that isn&apos;t the same watch. Prices include shipping, since that&apos;s what the buyer paid.</p>
            </div>
            <ul className="divide-y divide-border border-t border-border">
              {rows.map((r, i) => (
                <li key={i}>
                  <label className="flex cursor-pointer items-start gap-3 py-3 hover:bg-surface">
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
            <div className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] flex items-center justify-between gap-3 border-t border-border bg-background py-3 sm:bottom-0">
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

      <aside className="flex flex-col gap-8 lg:pt-1">
        <Costs costs={costs} onChange={onCosts} />
        <div>
          <h2 className="text-[15px] font-semibold">Saved watches</h2>
          {saved.length === 0 ? (
            <p className="mt-1 text-[14px] text-muted">Watches you save show up here, and on any deal with the same reference.</p>
          ) : (
            <ul className="mt-2 divide-y divide-border border-y border-border">
              {(showAll ? saved : saved.slice(0, SAVED_SHOWN)).map((c) => (
                <li key={c.key} className="flex items-center gap-2 py-1">
                  <button onClick={() => open(c)} className="min-w-0 flex-1 py-2 text-left">
                    <span className="flex justify-between gap-3 text-[14px]">
                      <span className="truncate font-medium">{c.label}</span>
                      <span className="tabular-nums">{fmtMoney(typicalPrice(c, costs.sellOn).median)}</span>
                    </span>
                    <span className="flex justify-between gap-3 text-[13px] text-muted">
                      <span className={compFlags(c).length ? "text-warning" : ""}>{compFlags(c)[0] ?? `${c.n} sales`}</span>
                      <span className="shrink-0 tabular-nums">pay {fmtMoney(maxPay(typicalPrice(c, costs.sellOn).median, costs))}</span>
                    </span>
                  </button>
                  {c.key.startsWith("ref:") && (
                    <a href={researchUrl(c.label)} target="_blank" rel="noopener noreferrer" onClick={() => onRefresh(c)} aria-label={`Refresh ${c.label}`} title="Refresh from eBay" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-card-hover hover:text-foreground">
                      <RefreshIcon />
                    </a>
                  )}
                  <button onClick={() => remove(c)} aria-label={`Delete ${c.label}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-card-hover hover:text-danger">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {saved.length > SAVED_SHOWN && (
            <button onClick={() => setShowAll((v) => !v)} className={`${btn.quiet} mt-2`}>{showAll ? "Show fewer" : `Show all ${saved.length}`}</button>
          )}
        </div>
      </aside>
    </div>
  );
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M20 11a8 8 0 00-14.3-4L4 9M4 4v5h5M4 13a8 8 0 0014.3 4L20 15M20 20v-5h-5" />
    </svg>
  );
}

/** Saved watches listed before "Show all". */
const SAVED_SHOWN = 10;

const HOW_TO: Record<Venue, string> = {
  ebay: "On the eBay page, select everything (Ctrl+A), copy it (Ctrl+C), and paste it here. You can also type prices, like 1400, 1350, 1450.",
  chrono24: "Use sold prices from Chrono24 Premium, pasted or typed. Regular Chrono24 listings are asking prices, so leave those out.",
  reddit: "Type the last price on posts marked sold, like 1400, 1350.",
  mine: "Type each sale price, like 1400, 1350. These are added to the ones you saved before.",
  other: "Paste sold results or type prices, like 1400, 1350.",
};

/** The answer: what it sells for and the most to pay. */
function Result({ price, comp, costs, ask, heading, flags = [] }: { price: Typical; comp?: SavedComp; costs: ResaleCosts; ask?: number; heading?: string; flags?: string[] }) {
  const { median, low, high, n, venue } = price;
  const limit = maxPay(median, costs);
  const places = comp ? (Object.entries(comp.venues) as [Venue, { sales: { price: number }[] }][]).map(([v, s]) => [v, summarize(s.sales)] as [Venue, PriceStats | null]) : [];
  const notes = heading ? flags : n < MIN_SALES ? [`Only ${n} sale${n === 1 ? "" : "s"}, too few to rely on`] : [];
  return (
    <div className="mt-6 rounded-xl bg-brand-dim p-5" aria-live="polite">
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
        {n} {venue && venue !== "mine" && venue !== "other" ? `${venueLabel(venue)} ` : ""}sale{n === 1 ? "" : "s"} from {fmtMoney(low)} to {fmtMoney(high)}.
        {ask !== undefined && (ask > limit ? ` The asking price is ${fmtMoney(ask - limit)} over your limit.` : ` The asking price is ${fmtMoney(limit - ask)} under your limit.`)}
      </p>
      {notes.map((f) => <p key={f} className="mt-1 text-[14px] text-warning">{f}</p>)}
      {places.length > 1 && (
        <table className="mt-4 w-full border-t border-border text-[14px]">
          <caption className="sr-only">Typical price by place</caption>
          <tbody className="divide-y divide-border">
            {places.map(([v, s]) => s && (
              <tr key={v}>
                <th scope="row" className="py-2 text-left font-normal">{venueLabel(v)}</th>
                <td className="py-2 text-muted">{s.n} sale{s.n === 1 ? "" : "s"}</td>
                <td className="py-2 text-right font-medium tabular-nums">{fmtMoney(s.median)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Costs({ costs, onChange }: { costs: ResaleCosts; onChange: (c: ResaleCosts) => void }) {
  const fields: { key: "feePct" | "shipping" | "profit"; label: string; unit: string }[] = [
    { key: "feePct", label: "Selling fees", unit: "%" },
    { key: "shipping", label: "Shipping to your buyer", unit: "$" },
    { key: "profit", label: "Profit you want", unit: "$" },
  ];
  return (
    <div>
      <h2 className="text-[15px] font-semibold">Your costs</h2>
      <div className="mt-2 divide-y divide-border border-y border-border">
        <label className="flex items-center justify-between gap-3 py-2 text-[14px]">
          Where you sell
          <select
            value={costs.sellOn}
            onChange={(e) => {
              const s = SELL_ON.find((x) => x.id === e.target.value)!;
              onChange({ ...costs, sellOn: s.id, feePct: s.feePct });
            }}
            className="h-9 rounded-lg bg-surface px-2 text-foreground outline-none focus:border-brand"
          >
            {SELL_ON.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        {fields.map((f) => (
          <label key={f.key} className="flex items-center justify-between gap-3 py-2 text-[14px]">
            {f.label}
            <span className="flex items-center gap-1.5 text-muted">
              {f.unit === "$" && "$"}
              <input
                type="number"
                min={0}
                step="any"
                max={f.key === "feePct" ? 60 : undefined}
                value={costs[f.key]}
                onChange={(e) => onChange({ ...costs, [f.key]: Math.max(0, Number(e.target.value) || 0) })}
                className="h-9 w-20 rounded-lg bg-surface px-2 text-right tabular-nums text-foreground outline-none focus:border-brand"
              />
              {f.unit === "%" && "%"}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
