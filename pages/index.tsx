import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Head from "next/head";
import { useRouter } from "next/router";
import type { Deal } from "@/lib/types";
import type { CurrentDrop, DropEvent } from "@/lib/drops";
import DealCard from "@/components/DealCard";
import DealPanel from "@/components/DealPanel";
import DropsPanel from "@/components/DropsPanel";
import JapanPanel from "@/components/JapanPanel";
import PhoneAlerts from "@/components/PhoneAlerts";
import type { SavedComp } from "@/lib/comps/types";
import { readChrono24, type Chrono24Check } from "@/lib/comps/chrono24";
import { findComp, matchedByName } from "@/lib/comps/key";
import { isProvenFlip, levelOf, resaleFor, tabForUnpriced, type Level, type Resale } from "@/lib/comps/resale";
import { isForSalePaste, onlyNewWatches, parseManyWatches } from "@/lib/comps/parse";
import { DEFAULT_COSTS, type ResaleCosts } from "@/lib/comps/maxPay";
import SoldPrices from "@/components/SoldPrices";
import CopyBack from "@/components/CopyBack";
import { ALL_NEW, FOR_SALE } from "@/components/ManyPrices";
import { useCopiedPage } from "@/components/useCopiedPage";
import { fmtMoney, fmtWhen, maybeSold } from "@/components/dealUtils";
import { btn, field, pill } from "@/components/ui";

/** The pages of the site. */
type View = "deals" | "japan" | "sold" | "drops";
const VIEWS: { key: View; label: string }[] = [
  { key: "deals", label: "Deals" },
  { key: "japan", label: "Japan" },
  { key: "sold", label: "Sold prices" },
  { key: "drops", label: "Drops" },
];

/** Filters on the Deals page. */
type Tab = "all" | "flips" | "cheap" | "lowball" | "micro" | "collection" | "unpriced";
const TABS: { key: Tab; label: string; blurb: string }[] = [
  { key: "all", label: "All", blurb: "Every deal the scanner is tracking on Reddit and eBay." },
  { key: "flips", label: "Flips", blurb: "Priced to sell for more than you pay, or well under what others ask. Check sold prices before you message." },
  { key: "cheap", label: "Under $1,500", blurb: "Cheaper watches priced under what others ask, or listed 2+ weeks and open to an offer." },
  { key: "lowball", label: "Lowball", blurb: "Listed 3+ weeks, so the seller may take less. Check sold prices to set your offer." },
  { key: "micro", label: "Microbrands", blurb: "Traska, Kuoe, Lorier, Baltic, Farer and others, 10% or more under similar listings or open to a low offer." },
  { key: "collection", label: "Collection", blurb: "Under 40mm, within your collection budget, and 10% or more below what others ask." },
  { key: "unpriced", label: "No price yet", blurb: "Reddit posts from the last 4 days under $2,000, from brands you know, with no sold price saved and too few listings to compare. Once you save a price, the ones that make money move to Flips." },
];

/** The filter a deal is under, or null when only a search shows it: your sold prices say it loses money. */
function tabOf(d: Deal, resale: Resale | null, costs: ResaleCosts): Exclude<Tab, "all"> | null {
  if (d.kind === "unpriced") return tabForUnpriced(d.price, resale, costs);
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

/** Highest asking price to show. 0 is any price. */
const PRICE_CAPS = [500, 1000, 1500, 2000, 3000, 0];
const DEFAULT_CAP = 2000;
const CAP_KEY = "wdf:maxPrice";

/** Deals shown per filter before "Show more". */
const TOP_N = 24;

const GRID = "grid grid-cols-2 gap-x-3 gap-y-7 sm:grid-cols-3 sm:gap-x-5 sm:gap-y-9 lg:grid-cols-4";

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
  const [cap, setCap] = useState(DEFAULT_CAP);
  /** Previous visit time; deals the site found after it get a NEW badge (0 = first visit, no badges). */
  const [lastVisit, setLastVisit] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState("");
  // The page and the open deal live in the address, so Back works and a refresh keeps your place.
  const router = useRouter();
  const view: View = router.query.p === "japan" || router.query.p === "sold" || router.query.p === "drops" ? router.query.p : "deals";
  const openKey = typeof router.query.deal === "string" ? router.query.deal : "";
  const openDeal = openKey ? deals.find((d) => `${d.source}:${d.id}` === openKey) ?? null : null;
  /** Set when a deal was opened from the grid, so closing it can go back instead of adding a step. */
  const pushed = useRef(false);
  const [costs, setCosts] = useState<ResaleCosts>(DEFAULT_COSTS);
  /** Saved sold-price comps, by reference/model key (see lib/comps). */
  const [comps, setComps] = useState<Record<string, SavedComp>>({});
  /** Chrono24 pages copied so far, by the same keys. */
  const [checks, setChecks] = useState<Record<string, Chrono24Check>>({});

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
        if (next.some((d) => d.kind && d.kind !== "unpriced" && (!d.ai || d.ai.price !== d.price))) {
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
      .then((j) => {
        if (!active || !j.ok) return;
        setComps(j.comps as Record<string, SavedComp>);
        setChecks((j.checks as Record<string, Chrono24Check>) ?? {});
      })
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
            const savedCap = localStorage.getItem(CAP_KEY);
            if (savedCap !== null && PRICE_CAPS.includes(Number(savedCap))) setCap(Number(savedCap));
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

  function pickCap(n: number) {
    setCap(n);
    setShowAll(false);
    try {
      localStorage.setItem(CAP_KEY, String(n));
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
    const q = new URLSearchParams();
    if (v !== "deals") q.set("p", v);
    if (deal) q.set("deal", `${deal.source}:${deal.id}`);
    router.push(q.size ? `/?${q}` : "/", undefined, { shallow: true });
  }

  function closeDeal() {
    if (pushed.current) router.back();
    else router.replace("/", undefined, { shallow: true, scroll: false });
    pushed.current = false;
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

  async function stillUp(d: Deal) {
    try {
      const res = await fetch("/api/mark-sold", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: d.source, id: d.id, still: true }) });
      const j = await res.json();
      if (j.ok) setDeals((ds) => ds.map((x) => (x.source === d.source && x.id === d.id ? { ...x, checkedUpAt: j.checkedUpAt } : x)));
    } catch {
      /* it only adds a label; asking again next time is fine */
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
  const found = useMemo(
    () => deals.filter((d) => q === "" || `${d.brand} ${d.model} ${d.title} ${d.seller ?? ""}`.toLowerCase().includes(q)),
    [deals, q]
  );
  const matches = useMemo(() => found.filter((d) => !cap || d.price <= cap), [found, cap]);

  /** What is known about each deal's price, worked out once per load or save. */
  const priced = useMemo(
    () =>
      new Map(
        deals.map((d): [string, { comp?: SavedComp; check?: Chrono24Check; resale: Resale | null; level: Level; top: boolean }] => {
          const comp = findComp(d, comps);
          const check = findComp(d, checks);
          const found = resaleFor(comp, check, costs);
          const resale = found && matchedByName(d, (comp ?? check)!) ? { ...found, byName: true } : found;
          return [`${d.source}:${d.id}`, { comp, check, resale, level: levelOf(d, resale, check), top: isProvenFlip(d.price, resale, costs) }];
        })
      ),
    [deals, comps, checks, costs]
  );
  const tabFor = useCallback((d: Deal) => tabOf(d, priced.get(`${d.source}:${d.id}`)?.resale ?? null, costs), [priced, costs]);

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: 0, flips: 0, cheap: 0, lowball: 0, micro: 0, collection: 0, unpriced: 0 };
    for (const d of matches) {
      if (hidden.has(`${d.source}:${d.id}`) || d.ai?.verdict === "skip") continue;
      const t = tabFor(d);
      if (!t) continue;
      c[t]++;
      if (t !== "unpriced") c.all++;
    }
    return c;
  }, [matches, hidden, tabFor]);

  const inTab = useMemo(() => {
    const listed = (d: Deal) => { const t = tabFor(d); return t !== null && t !== "unpriced"; };
    return matches.filter((d) => (tab === "all" ? q !== "" || listed(d) : tabFor(d) === tab));
  }, [matches, tab, q, tabFor]);
  // Tucked away: deals you hid, and deals Claude reviewed as "skip".
  const isTucked = (d: Deal) => hidden.has(`${d.source}:${d.id}`) || d.ai?.verdict === "skip";
  /** Deals this filter would show at any price. */
  const overCap = found.length === matches.length ? 0 : found.filter((d) => d.price > cap && !isTucked(d) && (tab === "all" ? ![null, "unpriced"].includes(tabFor(d)) : tabFor(d) === tab)).length;
  const hiddenInTab = inTab.filter((d) => hidden.has(`${d.source}:${d.id}`)).length;
  const skippedInTab = inTab.filter((d) => d.ai?.verdict === "skip" && !hidden.has(`${d.source}:${d.id}`)).length;
  const openPrice = priced.get(openKey);
  const rows = useMemo(
    () => {
      const top = (d: Deal) => Number(priced.get(`${d.source}:${d.id}`)?.top ?? false);
      const order = sort === "newest" ? byNewest : rank;
      return inTab.filter((d) => showHidden || !isTucked(d)).sort((a, b) => top(b) - top(a) || order(a, b));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inTab, hidden, showHidden, sort, priced]
  );
  /** The saved watch being refreshed, and what the last refresh did. */
  const [refreshing, setRefreshing] = useState({ label: "", key: "" });
  const [updated, setUpdated] = useState({ key: "", text: "" });
  const copied = useCopiedPage(async (text) => {
    if (isForSalePaste(text)) return FOR_SALE;
    const { groups } = parseManyWatches(text);
    const target = groups.find((g) => g.key === refreshing.key);
    if (!target?.rows.some((r) => r.include)) {
      return onlyNewWatches(target?.rows ?? []) ? ALL_NEW : `No used ${refreshing.label} sales on that page. If eBay shows none, there's no sold price to save.`;
    }
    // Every other watch on the page is worth keeping too.
    const watches = groups
      .map((g) => ({ key: g.key, label: g.label, samples: g.rows.filter((r) => r.include).map(({ price, qty, soldDate }) => ({ price, qty, soldDate })) }))
      .filter((g) => g.samples.length);
    try {
      const res = await fetch("/api/comps", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "saveMany", venue: "ebay", watches }) });
      const j = await res.json();
      if (!j.ok) throw new Error(j.error);
      const saved = j.comps as Record<string, SavedComp>;
      setComps((prev) => ({ ...prev, ...saved }));
      const n = target.rows.filter((r) => r.include).reduce((s, r) => s + (r.qty ?? 1), 0);
      const others = Object.keys(saved).length - 1;
      setUpdated({ key: target.key, text: `Updated ${refreshing.label} from ${n} sale${n === 1 ? "" : "s"}${others > 0 ? `, plus ${others} other watch${others === 1 ? "" : "es"} on the page` : ""}.` });
    } catch (e) {
      return `Not saved: ${(e as Error).message}. Try again.`;
    }
  });
  const chrono = useCopiedPage(async (text) => {
    const { label, key } = refreshing;
    const read = readChrono24(text, key, label);
    if ("problem" in read) return read.problem;
    try {
      const res = await fetch("/api/comps", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "chrono24", key, label, check: read.check }) });
      const j = await res.json();
      if (!j.ok) throw new Error(j.error);
      setChecks((prev) => ({ ...prev, [key]: j.check as Chrono24Check }));
      setUpdated({ key, text: `Read ${read.check.n} Chrono24 listing${read.check.n === 1 ? "" : "s"} for ${label}.` });
    } catch (e) {
      return `Not saved: ${(e as Error).message}. Try again.`;
    }
  }, "chrono24");
  function startCopy(page: typeof copied, label: string, key: string) {
    setRefreshing({ label, key });
    setUpdated({ key: "", text: "" });
    page.start(label);
  }
  const refresh = (label: string, key: string) => startCopy(copied, label, key);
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
          <div className="mx-auto flex h-14 max-w-7xl items-center gap-8 px-4 sm:px-6">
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

        <main className="mx-auto max-w-7xl px-4 pt-5 sm:px-6 sm:pt-8">
          {scanNote && <p role="status" className="mb-4 rounded-xl bg-brand-dim px-4 py-3 text-[14px]">{scanNote}</p>}

          {view === "sold" && (
            <>
            <CopyBack page={copied} className="mb-6" />
            {updated.text && !copied.waiting && <p role="status" className="mb-6 text-[14px] text-success">{updated.text}</p>}
            <SoldPrices
              onRefresh={(c) => refresh(c.label, c.key)}
              key={openDeal ? openKey : "any"}
              deal={openDeal}
              deals={deals}
              comps={comps}
              costs={costs}
              onCosts={changeCosts}
              onSaved={(cs) => setComps((prev) => ({ ...prev, ...Object.fromEntries(cs.map((c) => [c.key, c])) }))}
              onDeleted={(k) => setComps((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== k)))}
              onBack={() => go("deals")}
            />
            </>
          )}

          {view === "japan" && <JapanPanel comps={comps} costs={costs} />}

          {view === "drops" && <DropsPanel drops={drops} current={dropsMeta.current ?? []} checkedAt={dropsMeta.checkedAt} brands={dropsMeta.brands} />}

          {view === "deals" && (
            <>
              <PhoneAlerts />
              {bannerDrops.length > 0 && (
                <button onClick={() => go("drops")} className="mb-4 flex w-full items-center justify-between gap-3 rounded-xl bg-brand-dim px-4 py-3 text-left text-[14px]">
                  <span className="min-w-0 truncate">
                    <span className="font-medium">New to buy at retail:</span> {bannerDrops[0].brand} {bannerDrops[0].title}
                    {bannerDrops[0].price ? `, ${fmtMoney(bannerDrops[0].price)}` : ""}
                  </span>
                  <span className="shrink-0 font-medium text-brand">{bannerDrops.length > 1 ? `See all ${bannerDrops.length}` : "See drops"}</span>
                </button>
              )}

              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h2 className="text-[26px] font-semibold leading-tight tracking-tight">{loading ? "Deals" : `${rows.length} ${tab === "unpriced" ? "post" : "deal"}${rows.length === 1 ? "" : "s"}`}</h2>
                  <p className="mt-1 text-[14px] text-muted">
                    {lastScan ? `Updated ${lastScan}.` : ""}
                    {newInTab > 0 && <span className="text-brand"> {newInTab} new since your last visit.</span>}
                  </p>
                </div>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search watch or seller"
                  aria-label="Search deals"
                  className={`${field} h-11 sm:max-w-xs`}
                />
              </div>

              <div className="mt-5 flex items-center gap-4">
                <div role="group" aria-label="Filter deals" className="-ml-4 flex min-w-0 flex-1 gap-2 overflow-x-auto py-1 pl-4 [scrollbar-width:none] sm:ml-0 sm:flex-wrap sm:pl-0">
                  {TABS.map((t) => (
                    <button key={t.key} onClick={() => pickTab(t.key)} aria-pressed={tab === t.key} className={pill(tab === t.key)}>
                      {t.label} <span className="font-normal tabular-nums opacity-65">{loading ? "" : counts[t.key]}</span>
                    </button>
                  ))}
                </div>
                <select value={cap} onChange={(e) => pickCap(Number(e.target.value))} aria-label="Highest price" className="h-9 shrink-0 bg-background text-[14px] font-medium">
                  {PRICE_CAPS.map((n) => <option key={n} value={n}>{n ? `Under ${fmtMoney(n)}` : "Any price"}</option>)}
                </select>
                <select value={sort} onChange={(e) => pickSort(e.target.value as Sort)} aria-label="Sort deals" className="h-9 shrink-0 bg-background text-[14px] font-medium">
                  <option value="newest">Newest</option>
                  <option value="best">Best first</option>
                </select>
              </div>
              {tab !== "all" && <p className="mt-3 text-[14px] text-muted">{activeTab.blurb}</p>}
              {tab !== "unpriced" && <p className="mt-3 text-[13px] text-muted">
                <span className="font-medium text-success">Proven</span>: sales you saved from 3+ listings. <span className="font-medium text-foreground">Likely</span>: 8+ asking prices for that reference, your Chrono24 check, or sales matched by model name. <span className="font-medium text-foreground">Rough</span>: check before buying. Proven flips come first.
              </p>}

              <div className="mt-6">
                {loading ? (
                  <div className={GRID} aria-label="Loading deals">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <div key={i} style={{ animation: "pulse-soft 1.6s ease-in-out infinite" }}>
                        <div className="aspect-[4/3] rounded-xl bg-surface" />
                        <div className="mt-3 h-4 w-1/3 rounded bg-surface" />
                        <div className="mt-2 h-3 w-4/5 rounded bg-surface" />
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
                  <ul className={GRID} onClick={() => (pushed.current = true)}>
                    {visibleRows.map((d) => {
                      const key = `${d.source}:${d.id}`;
                      return (
                        <DealCard
                          key={key}
                          deal={d}
                          href={`/?deal=${encodeURIComponent(key)}`}
                          dim={isTucked(d) || (maybeSold(d) && !priced.get(key)?.top)}
                          resale={priced.get(key)?.resale ?? null}
                          level={priced.get(key)?.level ?? "rough"}
                          costs={costs}
                          isNew={isNew(d)}
                        />
                      );
                    })}
                  </ul>
                )}
              </div>

              {!loading && !error && (
                <div className="mt-10 flex flex-wrap justify-center gap-2">
                  {visibleRows.length < rows.length && (
                    <button onClick={() => setShowAll(true)} className={btn.secondary}>Show {rows.length - visibleRows.length} more</button>
                  )}
                  {overCap > 0 && <button onClick={() => pickCap(0)} className={btn.quiet}>Show {overCap} over {fmtMoney(cap)}</button>}
                  {hiddenInTab + skippedInTab > 0 && (
                    <button onClick={() => setShowHidden((v) => !v)} className={btn.quiet}>
                      {showHidden ? "Put them away again" : `Show ${[hiddenInTab && `${hiddenInTab} you hid`, skippedInTab && `${skippedInTab} Claude skipped`].filter(Boolean).join(" and ")}`}
                    </button>
                  )}
                </div>
              )}

              {openDeal && (
                <DealPanel
                  key={openKey}
                  deal={openDeal}
                  hidden={hidden.has(openKey)}
                  onToggleHide={() => {
                    toggleHide(openDeal);
                    closeDeal();
                  }}
                  onMarkSold={() => {
                    closeDeal();
                    markSold(openDeal);
                  }}
                  onStillUp={() => stillUp(openDeal)}
                  comp={openPrice?.comp}
                  check={openPrice?.check}
                  resale={openPrice?.resale ?? null}
                  level={openPrice?.level ?? "rough"}
                  costs={costs}
                  page={copied}
                  chrono={chrono}
                  updated={updated.key && (updated.key === openPrice?.comp?.key || updated.key === openPrice?.check?.key) ? updated.text : ""}
                  onChrono24={(label, key) => startCopy(chrono, label, key)}
                  onRefresh={refresh}
                  onSoldPrices={() => go("sold", openDeal)}
                  onClose={closeDeal}
                />
              )}
            </>
          )}
        </main>

        <nav aria-label="Pages" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-border bg-chrome pb-[env(safe-area-inset-bottom)] sm:hidden">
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
    japan: <path d="M3 6c6 2 12 2 18 0M5 11h14M7.5 7v14M16.5 7v14" />,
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
    <div className="rounded-xl bg-surface px-6 py-14 text-center">
      <h2 className="text-[17px] font-semibold">{title}</h2>
      <p className="mx-auto mt-1 max-w-sm text-[14px] text-muted">{note}</p>
    </div>
  );
}
