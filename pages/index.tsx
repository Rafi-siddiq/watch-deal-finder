import { useEffect, useMemo, useState } from "react";
import Head from "next/head";
import type { Deal } from "@/lib/types";
import type { CurrentDrop, DropEvent } from "@/lib/drops";
import DealRow from "@/components/DealRow";
import DropsPanel from "@/components/DropsPanel";
import type { SavedComp } from "@/lib/comps/types";
import { findComp } from "@/lib/comps/key";
import { DEFAULT_COSTS, type ResaleCosts } from "@/lib/comps/maxPay";
import SoldPrices from "@/components/SoldPrices";
import { fmtMoney, fmtWhen, maybeSold } from "@/components/dealUtils";
import { btn, field } from "@/components/ui";

/** The three pages of the site. */
type View = "deals" | "sold" | "drops";
const VIEWS: { key: View; label: string }[] = [
  { key: "deals", label: "Deals" },
  { key: "sold", label: "Sold prices" },
  { key: "drops", label: "Drops" },
];

/** Filters on the Deals page. */
type Tab = "all" | "flips" | "cheap" | "lowball" | "micro" | "collection";
const TABS: { key: Tab; label: string; blurb: string }[] = [
  { key: "all", label: "All", blurb: "Everything the scanner is tracking on Reddit and eBay." },
  { key: "flips", label: "Flips", blurb: "Priced well under what others ask. Check sold prices before you message." },
  { key: "cheap", label: "Under $1,500", blurb: "Cheaper watches priced under what others ask, or listed 2+ weeks and open to an offer." },
  { key: "lowball", label: "Lowball", blurb: "Listed 3+ weeks, so the seller may take less. Check sold prices to set your offer." },
  { key: "micro", label: "Microbrands", blurb: "Traska, Kuoe, Lorier, Baltic, Farer and others, 10% or more under similar listings or open to a low offer." },
  { key: "collection", label: "Collection", blurb: "Under 40mm, within your collection budget, and 10% or more below what others ask." },
];

function tabOf(d: Deal): Exclude<Tab, "all"> {
  if (d.kind === "lowball" || d.kind === "micro" || d.kind === "cheap" || d.kind === "collection") return d.kind;
  return "flips";
}

/**
 * Best-first: score already folds in profit / offer room / discount and caps flagged
 * (scam-pattern) deals; posts that have gone quiet (maybe sold) sink to the bottom.
 */
function rank(a: Deal, b: Deal): number {
  return Number(maybeSold(a)) - Number(maybeSold(b)) || b.score - a.score || b.estimatedNetProfit - a.estimatedNetProfit;
}

type Sort = "newest" | "best";

/** When the listing went up or was last bumped (Reddit), or was listed (eBay). */
function postedAt(d: Deal): number {
  return d.lastPostedAt ?? d.createdAt ?? d.foundAt;
}

/** Newest first: what just came in (or was just bumped) leads. */
function byNewest(a: Deal, b: Deal): number {
  return postedAt(b) - postedAt(a) || b.score - a.score;
}

/** Deals shown per filter before "Show more". */
const TOP_N = 20;

const HIDDEN_KEY = "wdf:hidden";
const TAB_KEY = "wdf:tab";
const SORT_KEY = "wdf:sort";
const VISIT_KEY = "wdf:lastVisit";
const COSTS_KEY = "wdf:costs2";

function readHidden(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) || "[]") as string[]);
  } catch {
    return new Set();
  }
}

export default function Dashboard() {
  const [deals, setDeals] = useState<Deal[]>([]);
  /** New releases to buy at retail (Kurono Tokyo, Studio Underd0g, Seiko LEs, microbrands), last 30 days. */
  const [drops, setDrops] = useState<DropEvent[]>([]);
  /** The last 7 days of drops, for the banner on the deal tabs. */
  const [bannerDrops, setBannerDrops] = useState<DropEvent[]>([]);
  const [dropsMeta, setDropsMeta] = useState<{ checkedAt: number | null; brands: string[]; current: CurrentDrop[] }>({ checkedAt: null, brands: [], current: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [showHidden, setShowHidden] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [sort, setSort] = useState<Sort>("newest");
  /** Previous visit time; deals the site found after it get a NEW badge (0 = first visit, no badges). */
  const [lastVisit, setLastVisit] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState("");
  const [view, setView] = useState<View>("deals");
  /** The deal the Sold prices page was opened from. */
  const [soldFor, setSoldFor] = useState<Deal | null>(null);
  const [costs, setCosts] = useState<ResaleCosts>(DEFAULT_COSTS);
  /** Saved sold-price comps, by reference/model key (see lib/comps). */
  const [comps, setComps] = useState<Record<string, SavedComp>>({});

  async function loadDeals(): Promise<Deal[] | null> {
    const res = await fetch("/api/deals");
    const j = await res.json();
    if (!j.ok) throw new Error(j.error || "Failed to load deals");
    const events = (j.drops as DropEvent[] | undefined) ?? [];
    setDrops(events);
    const weekAgo = Date.now() - 7 * 86_400_000;
    setBannerDrops(events.filter((e) => e.at > weekAgo));
    if (j.dropsMeta) setDropsMeta(j.dropsMeta);
    return j.deals as Deal[];
  }

  /** Runs a fresh Reddit scan on the server, then reloads the list. */
  async function checkNow() {
    if (scanning) return;
    setScanning(true);
    setScanNote("Checking Reddit… (can take up to a minute)");
    const before = new Set(deals.map((d) => `${d.source}:${d.id}`));
    try {
      const res = await fetch("/api/scan", { method: "POST" });
      const j = await res.json();
      if (!j.ok) throw new Error(j.error || j.reddit?.error || "Scan failed");
      let next = await loadDeals();
      if (next) {
        setDeals(next);
        const added = next.filter((d) => !before.has(`${d.source}:${d.id}`)).length;
        const removed = (j.removed?.sold ?? 0) + (j.removed?.ebayEnded ?? 0) + (j.removed?.redditGone ?? 0);
        const checked = `Checked ${j.reddit?.fetched ?? 0} Reddit posts${j.ebay?.fetched ? ` + ${j.ebay.fetched} eBay listings` : ""}.`;
        const summary = `${checked} ${added ? `${added} new deal${added === 1 ? "" : "s"}.` : "Nothing new since last check."}${
          removed ? ` Removed ${removed} sold/ended.` : ""
        }${j.reddit?.outOfTime || j.ebay?.outOfTime ? " More to check — tap again." : ""}`;
        setScanNote(summary);

        // Claude reviews whatever is new or re-priced (no-op when AI review isn't set up).
        if (next.some((d) => d.kind && (!d.ai || d.ai.price !== d.price))) {
          setScanNote(`${summary} Claude is reviewing…`);
          const rv = await fetch("/api/review", { method: "POST" }).then((r) => r.json()).catch(() => null);
          if (rv?.ok && rv.enabled) {
            next = (await loadDeals()) ?? next;
            setDeals(next);
            setScanNote(
              rv.overBudget
                ? `${summary} Claude reviewed ${rv.reviewed}; this month's $${rv.budget} AI budget is used up, so reviews resume next month.`
                : `${summary} Claude reviewed ${rv.reviewed}${rv.pending ? ` (${rv.pending} still waiting — tap again)` : ""}. AI spend this month: $${rv.spent.toFixed(2)} of $${rv.budget}.`
            );
          } else {
            setScanNote(summary);
          }
        }
      }
    } catch (e) {
      setScanNote(`Couldn't check: ${(e as Error).message}`);
    } finally {
      setScanning(false);
    }
  }

  useEffect(() => {
    let active = true;
    // Saved sold prices: one request per page load, separate from the deals so either can fail alone.
    fetch("/api/comps")
      .then((r) => r.json())
      .then((j) => active && j.ok && setComps(j.comps as Record<string, SavedComp>))
      .catch(() => {});
    (async () => {
      try {
        const next = await loadDeals();
        if (active && next) setDeals(next);
      } catch (e) {
        if (active) setError((e as Error).message || "Network error");
      } finally {
        if (active) {
          // Per-device conveniences: remembered tab + hidden deals (read client-side only).
          try {
            const saved = localStorage.getItem(TAB_KEY) as Tab | null;
            if (saved && TABS.some((t) => t.key === saved)) setTab(saved);
          } catch {
            /* storage blocked */
          }
          setHidden(readHidden());
          try {
            const savedSort = localStorage.getItem(SORT_KEY);
            if (savedSort === "best" || savedSort === "newest") setSort(savedSort);
            const savedCosts = JSON.parse(localStorage.getItem(COSTS_KEY) || "null") as Partial<ResaleCosts> | null;
            if (savedCosts) setCosts({ ...DEFAULT_COSTS, ...savedCosts });
            setLastVisit(Number(localStorage.getItem(VISIT_KEY)) || 0);
            localStorage.setItem(VISIT_KEY, String(Date.now()));
          } catch {
            /* storage blocked */
          }
          setLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  function pickSort(s: Sort) {
    setSort(s);
    setShowAll(false);
    try {
      localStorage.setItem(SORT_KEY, s);
    } catch {
      /* storage blocked */
    }
  }

  function changeCosts(c: ResaleCosts) {
    setCosts(c);
    try {
      localStorage.setItem(COSTS_KEY, JSON.stringify(c));
    } catch {
      /* storage blocked */
    }
  }

  function go(v: View, deal: Deal | null = null) {
    setView(v);
    setSoldFor(deal);
    window.scrollTo({ top: 0 });
  }

  const isNew = (d: Deal) => lastVisit > 0 && d.foundAt > lastVisit;

  function pickTab(t: Tab) {
    setTab(t);
    setShowAll(false);
    try {
      localStorage.setItem(TAB_KEY, t);
    } catch {
      /* storage blocked */
    }
  }

  /** Removes a deal you know sold, for every device; the scanner won't re-add it. */
  async function markSold(d: Deal) {
    const key = `${d.source}:${d.id}`;
    setDeals((prev) => prev.filter((x) => `${x.source}:${x.id}` !== key));
    try {
      const res = await fetch("/api/mark-sold", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: d.source, id: d.id }),
      });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      setDeals((prev) => (prev.some((x) => `${x.source}:${x.id}` === key) ? prev : [...prev, d]));
      setScanNote("Couldn't mark that as sold. Try again.");
    }
  }

  function toggleHide(d: Deal) {
    const key = `${d.source}:${d.id}`;
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next]));
      } catch {
        /* storage blocked */
      }
      return next;
    });
  }

  const q = search.trim().toLowerCase();
  const matches = useMemo(
    () => deals.filter((d) => q === "" || `${d.brand} ${d.model} ${d.title} ${d.seller ?? ""}`.toLowerCase().includes(q)),
    [deals, q]
  );

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: 0, flips: 0, cheap: 0, lowball: 0, micro: 0, collection: 0 };
    for (const d of matches) {
      if (hidden.has(`${d.source}:${d.id}`) || d.ai?.verdict === "skip") continue;
      c[tabOf(d)]++;
      c.all++;
    }
    return c;
  }, [matches, hidden]);

  const inTab = useMemo(() => (tab === "all" ? matches : matches.filter((d) => tabOf(d) === tab)), [matches, tab]);
  // Tucked away: deals you hid, and deals Claude reviewed as "skip".
  const isTucked = (d: Deal) => hidden.has(`${d.source}:${d.id}`) || d.ai?.verdict === "skip";
  const hiddenInTab = inTab.filter((d) => hidden.has(`${d.source}:${d.id}`)).length;
  const skippedInTab = inTab.filter((d) => d.ai?.verdict === "skip" && !hidden.has(`${d.source}:${d.id}`)).length;
  const rows = useMemo(
    () => inTab.filter((d) => showHidden || !isTucked(d)).sort(sort === "newest" ? byNewest : rank),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inTab, hidden, showHidden, sort]
  );
  const newInTab = rows.filter(isNew).length;
  const visibleRows = showAll || q ? rows : rows.slice(0, TOP_N);

  const lastScan = useMemo(() => {
    const t = deals.filter((d) => d.kind).map((d) => d.lastConfirmedActiveAt || d.foundAt);
    return t.length ? fmtWhen(Math.max(...t)) : null;
  }, [deals]);

  const activeTab = TABS.find((t) => t.key === tab) ?? TABS[0];

  return (
    <>
      <Head>
        <title>Watch Deals</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      </Head>
      <div className="min-h-screen bg-background pb-[calc(5.5rem+env(safe-area-inset-bottom))] text-foreground sm:pb-12">
        <header className="z-20 border-b border-border bg-chrome sm:sticky sm:top-0">
          <div className="mx-auto flex h-14 max-w-6xl items-center gap-8 px-4 sm:px-6">
            <h1 className="text-[17px] font-semibold tracking-tight">Watch Deals</h1>
            <nav aria-label="Pages" className="hidden h-full gap-6 sm:flex">
              {VIEWS.map((v) => (
                <button
                  key={v.key}
                  onClick={() => go(v.key)}
                  aria-current={view === v.key ? "page" : undefined}
                  className={`h-full border-b-2 pt-0.5 text-[14px] font-medium ${view === v.key ? "border-brand text-foreground" : "border-transparent text-muted hover:text-foreground"}`}
                >
                  {v.label}
                </button>
              ))}
            </nav>
            <button onClick={checkNow} disabled={scanning} className={`${btn.secondary} ml-auto`}>
              {scanning ? "Checking…" : "Check now"}
            </button>
          </div>
        </header>

        <main className="mx-auto max-w-6xl px-4 pt-5 sm:px-6 sm:pt-7">
          {scanNote && <p role="status" className="mb-4 rounded-xl bg-brand-dim px-4 py-3 text-[14px]">{scanNote}</p>}

          {view === "sold" && (
            <SoldPrices
              key={soldFor ? `${soldFor.source}:${soldFor.id}` : "any"}
              deal={soldFor}
              comps={comps}
              costs={costs}
              onCosts={changeCosts}
              onSaved={(c) => setComps((prev) => ({ ...prev, [c.key]: c }))}
              onDeleted={(k) => setComps((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== k)))}
              onBack={() => go("deals")}
            />
          )}

          {view === "drops" && <DropsPanel drops={drops} current={dropsMeta.current ?? []} checkedAt={dropsMeta.checkedAt} brands={dropsMeta.brands} />}

          {view === "deals" && (
            <>
              {bannerDrops.length > 0 && (
                <button onClick={() => go("drops")} className="mb-4 flex w-full items-center justify-between gap-3 rounded-xl bg-brand-dim px-4 py-3 text-left text-[14px]">
                  <span className="min-w-0 truncate">
                    <span className="font-medium">New to buy at retail:</span> {bannerDrops[0].brand} {bannerDrops[0].title}
                    {bannerDrops[0].price ? `, ${fmtMoney(bannerDrops[0].price)}` : ""}
                  </span>
                  <span className="shrink-0 font-medium text-brand">{bannerDrops.length > 1 ? `See all ${bannerDrops.length}` : "See drops"}</span>
                </button>
              )}

              <div className="flex gap-2">
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search watch, reference or seller"
                  aria-label="Search deals"
                  className={`${field} h-11`}
                />
                <select value={sort} onChange={(e) => pickSort(e.target.value as Sort)} aria-label="Sort deals" className="h-11 shrink-0 rounded-lg border border-border bg-card px-3 text-[14px] outline-none focus:border-brand">
                  <option value="newest">Newest</option>
                  <option value="best">Best first</option>
                </select>
              </div>

              <div role="group" aria-label="Filter deals" className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
                {TABS.map((t) => (
                  <button
                    key={t.key}
                    onClick={() => pickTab(t.key)}
                    aria-pressed={tab === t.key}
                    className={`h-9 shrink-0 rounded-lg border px-3 text-[14px] font-medium transition-colors duration-150 ${
                      tab === t.key ? "border-brand bg-brand-dim text-brand" : "border-border bg-card text-muted hover:text-foreground"
                    }`}
                  >
                    {t.label} <span className="font-normal tabular-nums">{loading ? "" : counts[t.key]}</span>
                  </button>
                ))}
              </div>
              <p className="mt-3 text-[14px] text-muted">
                {activeTab.blurb}
                {newInTab > 0 && <span className="text-brand"> {newInTab} new since your last visit.</span>}
                {lastScan && ` Updated ${lastScan}.`}
              </p>

              <div className="mt-4">
                {loading ? (
                  <div className="divide-y divide-border rounded-xl border border-border bg-card" aria-label="Loading deals">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <div key={i} className="flex gap-4 p-5" style={{ animation: "pulse-soft 1.6s ease-in-out infinite" }}>
                        <div className="h-28 w-28 rounded-lg bg-card-hover" />
                        <div className="flex-1 space-y-2.5 pt-1">
                          <div className="h-4 w-2/3 rounded bg-card-hover" />
                          <div className="h-3 w-1/3 rounded bg-card-hover" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : error ? (
                  <Empty title="Couldn't load deals" note={error} />
                ) : rows.length === 0 ? (
                  <Empty
                    title={q ? "Nothing matches that search" : "Nothing here right now"}
                    note={q ? "Try a brand, a reference number, or a seller's username." : "Use Check now to pull the latest posts, or look under All."}
                  />
                ) : (
                  <ul className="divide-y divide-border rounded-xl border border-border bg-card">
                    {visibleRows.map((d) => (
                      <DealRow
                        key={`${d.source}:${d.id}`}
                        deal={d}
                        hidden={hidden.has(`${d.source}:${d.id}`)}
                        onToggleHide={() => toggleHide(d)}
                        onMarkSold={() => markSold(d)}
                        comp={findComp(d, comps)}
                        costs={costs}
                        onSoldPrices={() => go("sold", d)}
                        isNew={isNew(d)}
                      />
                    ))}
                  </ul>
                )}
              </div>

              {!loading && !error && (
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {visibleRows.length < rows.length && (
                    <button onClick={() => setShowAll(true)} className={btn.secondary}>Show {rows.length - visibleRows.length} more</button>
                  )}
                  {hiddenInTab + skippedInTab > 0 && (
                    <button onClick={() => setShowHidden((v) => !v)} className={btn.quiet}>
                      {showHidden ? "Put them away again" : `Show ${[hiddenInTab && `${hiddenInTab} you hid`, skippedInTab && `${skippedInTab} Claude skipped`].filter(Boolean).join(" and ")}`}
                    </button>
                  )}
                </div>
              )}

              <p className="mt-8 max-w-2xl text-[13px] leading-relaxed text-muted">
                Asking prices usually run higher than sold prices. Profit only shows once you save sold prices for that watch. Open the post first too, since it may already be gone.
              </p>
            </>
          )}
        </main>

        <nav aria-label="Pages" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-3 border-t border-border bg-chrome pb-[env(safe-area-inset-bottom)] sm:hidden">
          {VIEWS.map((v) => (
            <button
              key={v.key}
              onClick={() => go(v.key)}
              aria-current={view === v.key ? "page" : undefined}
              className={`flex h-16 flex-col items-center justify-center gap-1 text-[12px] font-medium ${view === v.key ? "text-brand" : "text-muted"}`}
            >
              <ViewIcon view={v.key} />
              {v.label}
            </button>
          ))}
        </nav>
      </div>
    </>
  );
}

function ViewIcon({ view }: { view: View }) {
  const paths: Record<View, React.ReactNode> = {
    deals: <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />,
    sold: <path d="M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L3 13V3h10l7.6 7.6a2 2 0 010 2.8zM7.5 7.5h.01" />,
    drops: <path d="M6 8a6 6 0 0112 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 003.4 0" />,
  };
  return (
    <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[view]}
    </svg>
  );
}

function Empty({ title, note }: { title: string; note: string }) {
  return (
    <div className="rounded-xl border border-border bg-card px-6 py-14 text-center">
      <h2 className="text-[17px] font-semibold">{title}</h2>
      <p className="mx-auto mt-1 max-w-sm text-[14px] text-muted">{note}</p>
    </div>
  );
}
