import { useEffect, useMemo, useState } from "react";
import type { SavedComp } from "@/lib/comps/types";
import type { ResaleCosts } from "@/lib/comps/maxPay";
import { beforeTax, bidToEnter, buyeeUrl, cautious, DUTY_PCT, landed, maxBid, SHIP_AND_FEES, TAG_LABEL, yahooUrl, type JapanList, type JapanLot } from "@/lib/japan";
import { fmtMoney, fmtWhen } from "@/components/dealUtils";
import { btn, LinkOut, pill } from "@/components/ui";

type Filter = "bid" | "today" | "buy" | "broken";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "bid", label: "Worth a bid" },
  { key: "today", label: "Ends in 24 hours" },
  { key: "buy", label: "Buy now" },
  { key: "broken", label: "Needs repair" },
];
const DAY = 86_400_000;
const TOP_N = 30;
/** Below this a watch makes too little to be worth importing. */
const SMALLEST_BID = 10_000;

const yen = (n: number) => `¥${n.toLocaleString("en-US")}`;
/** In the viewer's own time zone: "Mon, Jan 4, 9:01 AM EST". */
const when = (ms: number) => new Date(ms).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
function timeLeft(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60_000));
  if (mins < 60) return `${mins}m left`;
  const hours = Math.floor(mins / 60);
  return hours < 48 ? `${hours}h left` : `${Math.floor(hours / 24)}d left`;
}

interface Row {
  lot: JapanLot;
  sells: NonNullable<ReturnType<typeof cautious>>;
  limit: number;
}

/** Yahoo Japan auctions for watches with saved sold prices, and the most to bid on each. */
export default function JapanPanel({ comps, costs }: { comps: Record<string, SavedComp>; costs: ResaleCosts }) {
  const [list, setList] = useState<JapanList | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [filter, setFilter] = useState<Filter>("bid");
  const [showAll, setShowAll] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    fetch("/api/japan")
      .then((r) => r.json())
      .then((j) => {
        if (!active) return;
        if (!j.ok) throw new Error(j.error);
        setList(j.list as JapanList | null);
        setState("ready");
      })
      .catch(() => active && setState("failed"));
    const tick = setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      active = false;
      clearInterval(tick);
    };
  }, []);

  const groups = useMemo(() => {
    const out: Record<Filter, Row[]> = { bid: [], today: [], buy: [], broken: [] };
    for (const lot of list?.lots ?? []) {
      const comp = comps[lot.key];
      const sells = comp && lot.endsAt > now ? cautious(comp, now) : null;
      if (!sells) continue;
      const row = { lot, sells, limit: maxBid(sells.price, list!.rate, costs) };
      if (lot.yen > row.limit || row.limit < SMALLEST_BID) continue;
      if (lot.tags.includes("broken")) out.broken.push(row);
      else if (lot.fixed) out.buy.push(row);
      else {
        out.bid.push(row);
        if (lot.endsAt - now < DAY) out.today.push(row);
      }
    }
    return out;
  }, [list, comps, costs, now]);

  const rows = groups[filter];
  const shown = showAll ? rows : rows.slice(0, TOP_N);

  return (
    <div className="max-w-3xl">
      <h2 className="text-[26px] font-semibold leading-tight tracking-tight">Japan auctions</h2>
      <p className="mt-1 text-[14px] text-muted">
        Yahoo Japan auctions still priced under your max bid. {list ? `Checked ${fmtWhen(list.checkedAt)}, so look at the live price before you bid.` : ""}
      </p>

      <div role="group" aria-label="Filter auctions" className="-mx-4 mt-5 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => {
              setFilter(f.key);
              setShowAll(false);
            }}
            aria-pressed={filter === f.key}
            className={pill(filter === f.key)}
          >
            {f.label} <span className="font-normal tabular-nums opacity-65">{state === "ready" ? groups[f.key].length : ""}</span>
          </button>
        ))}
      </div>

      <p className="mt-4 text-[13px] text-muted">
        {filter === "broken"
          ? "These have a fault or weren't tested, so there's no max bid. The sold price is for a working one: take off the repair first."
          : `Max bid leaves you ${fmtMoney(costs.profit)} at the low end of recent sales, after ${costs.feePct}% selling fees, ${DUTY_PCT}% estimated US duty, and ${fmtMoney(SHIP_AND_FEES)} for Buyee and shipping. Some shops add 10% tax to your bid. For those, it's the amount to enter before tax. Most bids come in the last few minutes.`}{" "}
        <span className="font-medium text-foreground">Only titles are read, so check the description and photos for faults before you bid.</span>
      </p>

      {state === "loading" ? (
        <p role="status" className="mt-6 text-[14px] text-muted">Loading auctions…</p>
      ) : state === "failed" ? (
        <p role="status" className="mt-6 text-[14px] text-danger">Couldn&apos;t load the auctions. Refresh the page to try again.</p>
      ) : !list ? (
        <p className="mt-6 text-[14px] text-muted">Not checked yet. Auctions show up after the next scan, which runs every 2 hours.</p>
      ) : rows.length === 0 ? (
        <p className="mt-6 text-[14px] text-muted">Nothing here right now. The list refreshes every 2 hours.</p>
      ) : (
        <ul className="mt-4 divide-y divide-border border-y border-border">
          {shown.map((r) => <Lot key={r.lot.id} row={r} rate={list.rate} now={now} />)}
        </ul>
      )}

      {shown.length < rows.length && (
        <div className="mt-6 flex justify-center">
          <button onClick={() => setShowAll(true)} className={btn.secondary}>Show {rows.length - shown.length} more</button>
        </div>
      )}
    </div>
  );
}

function Lot({ row: { lot, sells, limit }, rate, now }: { row: Row; rate: number; now: number }) {
  const broken = lot.tags.includes("broken");
  const buyee = buyeeUrl(lot.id);
  const soon = lot.endsAt - now < DAY;
  const taxed = lot.tax && !lot.fixed;
  const enter = bidToEnter(limit, taxed);
  const tags = lot.tags.filter((t) => t !== "broken").map((t) => TAG_LABEL[t]);
  if (lot.sellerPct !== undefined) tags.push(`Seller ${lot.sellerPct}% good`);
  return (
    <li className="py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-[15px] font-medium leading-snug">{lot.label}</h3>
          <p className="mt-0.5 text-[14px] text-muted">
            {lot.fixed ? "Buy now" : `${lot.bids} bid${lot.bids === 1 ? "" : "s"}`}, <span className={soon ? "font-medium text-warning" : ""}>{timeLeft(lot.endsAt - now)}</span>, ends {when(lot.endsAt)}
          </p>
        </div>
        <p className="shrink-0 text-right">
          <span className="block text-[15px] font-semibold tabular-nums">{yen(taxed ? beforeTax(lot.yen) : lot.yen)}{taxed && <span className="font-normal text-muted"> + tax</span>}</span>
          <span className="block text-[13px] tabular-nums text-muted">{fmtMoney(landed(lot.yen, rate))} delivered</span>
        </p>
      </div>
      <p className="mt-2 text-[14px]">
        {!broken && <><span className="font-semibold text-success">{lot.fixed ? "Pay up to" : "Max bid"} {yen(enter)}{taxed && " before tax"}</span> <span className="text-muted">({taxed && `${yen(Math.round(enter * 1.1))} with tax, `}{fmtMoney(landed(taxed ? Math.round(enter * 1.1) : limit, rate))} delivered).</span>{" "}</>}
        Sells for {fmtMoney(sells.price)}{sells.typical > sells.price && ` to ${fmtMoney(sells.typical)}`}, from {sells.n} {sells.recent ? "sales in the last 60 days" : "saved sales"}.
      </p>
      {(tags.length > 0 || lot.buyNowYen) && (
        <p className="mt-1 text-[13px] text-muted">{[lot.buyNowYen && `Buy now ${yen(lot.buyNowYen)}${taxed ? " with tax" : ""}`, ...tags].filter(Boolean).join(" · ")}</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {buyee && <LinkOut href={buyee} kind="secondary">{lot.fixed ? "Buy on Buyee" : "Bid on Buyee"}</LinkOut>}
        <LinkOut href={yahooUrl(lot.id)} kind={buyee ? "quiet" : "secondary"}>See photos on Yahoo</LinkOut>
      </div>
    </li>
  );
}
