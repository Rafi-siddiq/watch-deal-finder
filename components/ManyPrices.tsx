import { useMemo, useState } from "react";
import type { Deal } from "@/lib/types";
import type { Candidate, SavedComp, Venue } from "@/lib/comps/types";
import { brandIn, researchUrl } from "@/lib/comps/key";
import { isForSalePaste, onlyNewWatches, parseManyWatches, type WatchGroup } from "@/lib/comps/parse";
import { summarize } from "@/lib/comps/stats";
import { fmtMoney } from "@/components/dealUtils";
import { hasSoldPrice, nextSearches, refreshSearches, type NextSearch } from "@/lib/comps/next";
import CheckNext from "@/components/CheckNext";
import CopyBack from "@/components/CopyBack";
import { btn, field, LinkOut } from "@/components/ui";
import { useCopiedPage } from "@/components/useCopiedPage";

const TOP_BRANDS = 8;
const HOW_TO: Record<Venue, string> = {
  ebay: "Open a search above, copy the whole results page (Ctrl+A, Ctrl+C), and come back. You can also paste several pages here, one after another.",
  chrono24: "Paste sold results from Chrono24 Premium. Regular Chrono24 listings are asking prices, so leave those out.",
  reddit: "One sold watch per line, like Tudor 91450 $1,400.",
  mine: "One watch per line, like Tudor 91450 $1,400.",
  other: "One sold watch per line, like Tudor 91450 $1,400.",
};

/** Watches just looked up, so ones with few or no sales aren't suggested again for two weeks. */
const LOOKED_UP = "wdf:looked-up";
const LOOKED_UP_MS = 14 * 86_400_000;
function lookedUp(): Record<string, number> {
  try {
    const all = JSON.parse(localStorage.getItem(LOOKED_UP) ?? "{}") as Record<string, number>;
    return Object.fromEntries(Object.entries(all).filter(([, at]) => Date.now() - at < LOOKED_UP_MS));
  } catch {
    return {};
  }
}

/**
 * Save sold prices for many watches from one paste, sorted by the reference number in each title.
 * `guided` is the "What to search" view: it lists the eBay searches worth doing instead of brands to browse.
 */
export default function ManyPrices({ guided, venue, deals, comps, onSave }: { guided: boolean; venue: Venue; deals: Deal[]; comps: Record<string, SavedComp>; onSave: (watches: { key: string; label: string; samples: unknown[] }[]) => Promise<number> }) {
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [groups, setGroups] = useState<WatchGroup[]>([]);
  const [unplaced, setUnplaced] = useState<Candidate[]>([]);
  /** Sales the last save left out because their titles have no reference number. */
  const [leftOut, setLeftOut] = useState<Candidate[]>([]);
  const [open, setOpen] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);

  const [skipped, setSkipped] = useState(lookedUp);
  /** The suggested search that was opened, so its watches can be ticked off. */
  const [opened, setOpened] = useState<NextSearch | null>(null);
  const missing = useMemo(() => nextSearches(deals, comps, new Set(Object.keys(skipped))), [deals, comps, skipped]);
  // Watches in the first list aren't repeated in the second.
  const refresh = useMemo(() => refreshSearches(deals, comps, new Set([...Object.keys(skipped), ...missing.flatMap((s) => s.watches.map((w) => w.key))])), [deals, comps, skipped, missing]);
  const openSearch = (s: NextSearch) => {
    setOpened(s);
    page.start(s.watches.length === 1 ? s.watches[0].label : `${s.watches.length} watches`);
  };

  function done(s: NextSearch) {
    const next = { ...skipped, ...Object.fromEntries(s.watches.map((w) => [w.key, Date.now()])) };
    setSkipped(next);
    setOpened(null);
    page.cancel();
    try {
      localStorage.setItem(LOOKED_UP, JSON.stringify(next));
    } catch {
      /* private window: they come back next visit */
    }
  }

  /** Brands on the deal list with the most deals still missing sold prices. */
  const brands = useMemo(() => {
    const n = new Map<string, number>();
    for (const d of deals) {
      const b = brandIn(`${d.title} ${d.brand}`) ?? d.brand;
      if (b && !hasSoldPrice(d, comps)) n.set(b, (n.get(b) ?? 0) + 1);
    }
    return [...n].sort((a, b) => b[1] - a[1]).slice(0, TOP_BRANDS).map(([b]) => b);
  }, [deals, comps]);

  function read(t: string) {
    setText(t);
    const r = parseManyWatches(t);
    setGroups(r.groups);
    setUnplaced(r.unplaced);
    setOpen("");
    setNote(null);
    setLeftOut([]);
  }

  const page = useCopiedPage((t) => {
    if (isForSalePaste(t)) return FOR_SALE;
    read(t);
  });

  const rows = groups.map((g) => ({ ...g, stats: summarize(g.rows.filter((r) => r.include)) }));
  const ready = rows.filter((g) => g.stats);
  const sales = ready.reduce((n, g) => n + (g.stats?.n ?? 0), 0);

  const toggle = (key: string, i?: number) =>
    setGroups((gs) =>
      gs.map((g) => {
        if (g.key !== key) return g;
        const on = !g.rows.some((r) => r.include);
        // Ticking a watch whose every sale was left out means "use them anyway".
        const clean = g.rows.some((r) => !r.reason);
        return { ...g, rows: g.rows.map((r, j) => (i === undefined ? { ...r, include: on && (!clean || !r.reason) } : j === i ? { ...r, include: !r.include } : r)) };
      })
    );

  async function save() {
    setBusy(true);
    try {
      const n = await onSave(ready.map((g) => ({ key: g.key, label: g.label, samples: g.rows.filter((r) => r.include).map(({ price, qty, soldDate }) => ({ price, qty, soldDate })) })));
      const rest = unplaced;
      // Only when this paste came from that search, not from some other page.
      if (opened?.watches.some((w) => rows.some((g) => g.key === w.key))) done(opened);
      read("");
      setLeftOut(rest);
      setNote({ text: `Saved ${n} watch${n === 1 ? "" : "es"}. Deals with those references now show your profit.` });
    } catch (e) {
      setNote({ text: `Not saved: ${(e as Error).message}. Your paste is still here, so you can try again.`, bad: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {guided && (
        <>
          <CopyBack page={page} className="mb-6" />
          {missing.length + refresh.length > 0 ? (
            <div>
              <CheckNext id="search-missing" title="No sold price yet" note="On your deal list under $2,000. Save these and their profit shows up." searches={missing} opened={opened?.query ?? ""} onOpen={openSearch} onSkip={done} />
              <CheckNext id="search-refresh" title="Prices to check again" note="On your deal list, but the saved price is thin, old, or missing cheap sales." searches={refresh} opened={opened?.query ?? ""} onOpen={openSearch} onSkip={done} />
            </div>
          ) : (
            <p className="text-[14px] text-muted">{deals.length ? "Nothing to search right now. Every watch on your deal list has a good sold price, or you looked it up in the last two weeks." : "Loading your deals…"}</p>
          )}
        </>
      )}
      {!guided && venue === "ebay" && (
        <div className="mt-6">
          <h3 className="text-[15px] font-semibold">Open eBay research</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {brands.map((b) => <LinkOut key={b} href={researchUrl(b, 180)} onClick={() => { setOpened(null); page.start(b); }}>{b}</LinkOut>)}
          </div>
          <div className="mt-2 flex gap-2">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Or a line, like Grand Seiko SBGX" aria-label="Brand or line to look up" className={`${field} h-10 max-w-xs`} />
            {search.trim() && <LinkOut href={researchUrl(search, 180)} onClick={() => { setOpened(null); page.start(search.trim()); }}>Open</LinkOut>}
          </div>
          <CopyBack page={page} className="mt-4" />
        </div>
      )}

      <label htmlFor="many-paste" className="mt-6 block text-[15px] font-semibold">Paste the results</label>
      <p className="mt-0.5 text-[14px] text-muted">{HOW_TO[venue]}</p>
      <textarea id="many-paste" value={text} onChange={(e) => read(e.target.value)} rows={groups.length ? 2 : 6} placeholder="Paste here" className={`${field} mt-2.5 py-2.5 text-[14px]`} />
      {text.trim() && rows.length === 0 && (
        <p className="mt-2 text-[14px] text-warning">
          {isForSalePaste(text) ? FOR_SALE : unplaced.length ? `Found ${unplaced.length} sales, but none has a reference number in the title.` : "No sold prices found in that. Make sure the sold results have loaded, then copy the page again."}
        </p>
      )}
      {note && <p role="status" className={`mt-3 text-[14px] ${note.bad ? "text-danger" : "text-success"}`}>{note.text}</p>}
      <NoReference sales={leftOut} />

      {rows.length > 0 && !ready.length && onlyNewWatches(groups.flatMap((g) => g.rows)) && (
        <p role="status" className="mt-3 text-[14px] text-warning">{ALL_NEW}</p>
      )}

      {rows.length > 0 && (
        <div className="mt-8">
          <h3 className="text-[17px] font-semibold">{ready.length ? `${ready.length} watch${ready.length === 1 ? "" : "es"}, ${sales} sale${sales === 1 ? "" : "s"}` : `${rows.length} watch${rows.length === 1 ? "" : "es"} found, none ticked`}</h3>
          <p className="mt-0.5 text-[14px] text-muted">
            Tap a watch to see its sales. Parts, new watches and odd prices are already left out.
          </p>
          <NoReference sales={unplaced} />
          <ul className="mt-3 divide-y divide-border border-y border-border">
            {rows.map((g) => (
              <li key={g.key}>
                <div className="flex items-center gap-3">
                  <input type="checkbox" checked={Boolean(g.stats)} onChange={() => toggle(g.key)} aria-label={`Save ${g.label}`} className="h-[18px] w-[18px] shrink-0 accent-brand" />
                  <button onClick={() => setOpen(open === g.key ? "" : g.key)} aria-expanded={open === g.key} className="flex min-w-0 flex-1 items-baseline justify-between gap-3 py-3 text-left">
                    <span className="min-w-0">
                      <span className={`block truncate text-[15px] font-medium ${g.stats ? "" : "text-muted"}`}>{g.label}</span>
                      <span className="block text-[13px] text-muted">
                        {g.stats ? `${g.stats.n} sale${g.stats.n === 1 ? "" : "s"}${g.stats.n > 1 ? `, ${fmtMoney(g.stats.low)} to ${fmtMoney(g.stats.high)}` : ""}` : g.rows[0].reason ?? "Left out"}
                      </span>
                    </span>
                    {g.stats && <span className="text-[15px] font-semibold tabular-nums">{fmtMoney(g.stats.median)}</span>}
                  </button>
                </div>
                {open === g.key && (
                  <ul className="mb-3 ml-[30px] rounded-lg bg-surface px-3 py-1">
                    {g.rows.map((r, i) => (
                      <li key={i}>
                        <label className="flex cursor-pointer items-start gap-3 py-2 text-[14px]">
                          <input type="checkbox" checked={r.include} onChange={() => toggle(g.key, i)} className="mt-0.5 h-4 w-4 shrink-0 accent-brand" />
                          <span className={`min-w-0 flex-1 ${r.include ? "" : "text-muted"}`}>
                            {r.title}
                            {r.reason && <span className="block text-[13px] text-warning">{r.reason}</span>}
                          </span>
                          <span className="tabular-nums">{fmtMoney(r.price)}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          {ready.length > 0 && <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] flex justify-end border-t border-border bg-background py-3 sm:bottom-0">
            <button onClick={save} disabled={busy || !ready.length} className={btn.primary}>{busy ? "Saving…" : `Save ${ready.length} watch${ready.length === 1 ? "" : "es"}`}</button>
          </div>}
        </div>
      )}
    </>
  );
}

/** Sales that can't be matched to a watch, so it's clear what was left out and why. */
function NoReference({ sales }: { sales: Candidate[] }) {
  if (!sales.length) return null;
  return (
    <details className="mt-2 text-[14px]">
      <summary className="cursor-pointer text-muted">{sales.length} left out: no reference number in the title</summary>
      <ul className="mt-2 rounded-lg bg-surface px-3 py-1">
        {sales.map((s, i) => (
          <li key={i} className="flex justify-between gap-3 py-1.5">
            <span className="min-w-0">{s.title}</span>
            <span className="tabular-nums text-muted">{fmtMoney(s.price)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export const ALL_NEW = "These are new watches from dealers, and a used one sells for less. On eBay, set Condition to Pre-owned, then copy the page again.";
export const FOR_SALE = "Those watches are still for sale, so these are asking prices. On eBay, click the Sold tab next to Active and copy that page.";
