import { useEffect, useRef, useState } from "react";
import type { AiReview, Deal } from "@/lib/types";
import type { SavedComp } from "@/lib/comps/types";
import { CHECK_GOOD_FOR_DAYS, checkIsFresh, type Chrono24Check } from "@/lib/comps/chrono24";
import { LEVEL, type Level, type Resale } from "@/lib/comps/resale";
import { compFlags, typicalPrice } from "@/lib/comps/stats";
import { venueLabel } from "@/lib/comps/venues";
import { maxPay, profitAt, type ResaleCosts } from "@/lib/comps/maxPay";
import { fmtMoney, fmtWhen, offerFor, draftOfferMessage, maybeSold, medianAsk, postedAgo, sellsFast, recentlyVerified } from "@/components/dealUtils";
import CopyBack from "@/components/CopyBack";
import { btn, LinkOut } from "@/components/ui";
import type { CopiedPage } from "@/components/useCopiedPage";
import { chrono24CheapestUrl, keyFromQuery, lookbackDays, queryForDeal, researchUrl } from "@/lib/comps/key";

/** Bigger copy of an eBay photo (search results carry a 225px one). */
const bigPhoto = (url: string) => url.replace(/(i\.ebayimg\.com\/.*\/s-l)\d+\./, "$1500.");

/** Listing photo with a plain fallback (missing / broken image). */
export function Photo({ url, className = "" }: { url?: string; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (!url || broken) {
    return (
      <span className={`flex aspect-[4/3] w-full items-center justify-center bg-surface text-muted ${className}`}>
        <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <circle cx="12" cy="12" r="6" />
          <path d="M12 9v3l2 1.5M9.5 6.5L10 3h4l.5 3.5M9.5 17.5L10 21h4l.5-3.5" />
        </svg>
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={bigPhoto(url)} alt="" loading="lazy" onError={() => setBroken(true)} className={`aspect-[4/3] w-full bg-surface object-cover ${className}`} />;
}

type Figure = { label: string; value: string; tone?: string };

/** Profit from sold prices or the cheapest Chrono24 rival; otherwise only what other sellers ask. */
function figures(d: Deal, resale: Resale | null, costs: ResaleCosts): Figure[] {
  const ask = { label: "Asking", value: fmtMoney(d.price) };
  if (resale) {
    const profit = profitAt(resale.price, d.price, costs);
    return [ask, { label: resale.capped ? "Chrono24 low" : "Sold for", value: fmtMoney(resale.price) }, { label: resale.capped ? "Profit at most" : "Your profit", value: fmtMoney(profit), tone: profit >= costs.profit ? "text-success" : profit > 0 ? "text-warning" : "text-danger" }];
  }
  if (d.kind === "unpriced") return [ask, { label: "Others ask", value: "Unknown" }];
  const others = medianAsk(d);
  const under = Math.round((1 - d.price / others) * 100);
  return [ask, { label: "Others ask", value: fmtMoney(others) }, { label: under >= 0 ? "Below others" : "Above others", value: `${Math.abs(under)}%` }];
}

/** "listed 42 days, reposted 14×, first asked $4,500" — the repost-proof age story. */
function ageLine(d: Deal): string {
  const parts: string[] = [];
  if (d.daysListed > 0) parts.push(`listed ${d.daysListed} day${d.daysListed === 1 ? "" : "s"}`);
  if (d.reposts) parts.push(`reposted ${d.reposts}×`);
  if (d.firstPrice && d.firstPrice > d.price) parts.push(`first asked ${fmtMoney(d.firstPrice)}`);
  if (d.caseMm) parts.push(`${d.caseMm}mm`);
  if (d.source === "ebay") {
    if (d.shippingIncluded) parts.push(`incl. ${fmtMoney(d.shippingIncluded)} shipping`);
    else if (d.shippingIncluded === 0) parts.push("free shipping");
    if (d.country && d.country !== "US") parts.push(`ships from ${d.country}`);
  }
  return parts.join(", ");
}

/** When it went up: "posted 3h ago", "reposted 3h ago" (an old listing bumped), "listed 2h ago" (eBay). */
export function whenLabel(d: Deal): string {
  const ago = postedAgo(d);
  if (ago) return `${d.reposts ? "reposted" : "posted"} ${ago}`;
  if (d.source === "ebay" && d.createdAt) return `listed ${fmtWhen(d.createdAt)}`;
  return `found ${fmtWhen(d.foundAt)}`;
}

const VERDICT: Record<AiReview["verdict"], { label: string; tone: string }> = {
  keep: { label: "Worth a look", tone: "text-success" },
  caution: { label: "Check first", tone: "text-warning" },
  skip: { label: "Skip", tone: "text-danger" },
};

function Seller({ d }: { d: Deal }) {
  if (!d.seller) return null;
  if (d.source === "ebay") {
    return (
      <span>
        {d.seller}{" "}
        <span className="text-muted">
          with {(d.sellerFeedback ?? 0).toLocaleString("en-US")} feedback{d.sellerPositivePct ? ` (${d.sellerPositivePct}%)` : ""}
        </span>
      </span>
    );
  }
  return (
    <span>
      u/{d.seller}{" "}
      {d.trades !== undefined ? (
        <span className={d.trades < 3 ? "text-warning" : "text-muted"}>
          with {d.trades} trade{d.trades === 1 ? "" : "s"}
        </span>
      ) : d.sellerPosts !== undefined ? (
        <span className="text-muted">with {d.sellerPosts >= 200 ? "200+" : d.sellerPosts} posts</span>
      ) : null}
    </span>
  );
}

/** Everything about one deal, over the grid. The address holds which deal is open, so Back closes it. */
export default function DealPanel({
  deal: d,
  hidden,
  onToggleHide,
  onMarkSold,
  onStillUp,
  comp,
  check,
  resale,
  level,
  costs,
  page,
  chrono,
  updated,
  onRefresh,
  onChrono24,
  onSoldPrices,
  onClose,
}: {
  deal: Deal;
  hidden: boolean;
  onToggleHide: () => void;
  onMarkSold: () => void;
  /** You opened the post and it is still for sale. */
  onStillUp: () => void;
  /** Saved sold prices for this reference, if any. */
  comp?: SavedComp;
  /** The last Chrono24 page copied for this reference, if any. */
  check?: Chrono24Check;
  resale: Resale | null;
  level: Level;
  costs: ResaleCosts;
  /** The eBay page being waited for, if any. */
  page: CopiedPage;
  /** The Chrono24 page being waited for, if any. */
  chrono: CopiedPage;
  /** What the last refresh did. */
  updated: string;
  /** Starts waiting for a fresh eBay page for this watch. */
  onRefresh: (label: string, key: string) => void;
  /** Starts waiting for a Chrono24 page for this watch. */
  onChrono24: (label: string, key: string) => void;
  /** Opens the Sold prices page for this deal. */
  onSoldPrices: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);
  /** Set once the Reddit post is opened: Reddit lets no app check posts, so ask the person who just did. */
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);

  const query = comp?.key.startsWith("ref:") ? comp.label : queryForDeal(d);
  // Without a reference number the sales need checking by hand, on the Sold prices page.
  const key = comp?.key.startsWith("ref:") ? comp.key : keyFromQuery(query);
  const canRefresh = key.startsWith("ref:");
  const typical = comp ? typicalPrice(comp, costs.sellOn) : null;
  const proven = resale?.sold;
  const limit = resale ? maxPay(resale.price, costs) : undefined;
  const checkFresh = check && checkIsFresh(check);
  const { offer, basis } = offerFor(d, limit);
  const message = draftOfferMessage(d, offer);
  const compWarnings = comp ? compFlags(comp) : [];
  const verdict = d.ai ? VERDICT[d.ai.verdict] : null;
  const source = d.source === "ebay" ? "eBay" : d.sub === "watch_swap" ? "r/watch_swap" : "r/Watchexchange";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked */
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="deal-title"
      className="panel"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex h-full flex-col">
        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <Photo url={d.imageUrl} />
          <button onClick={onClose} aria-label="Close" className="absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-full bg-background text-foreground shadow-md hover:bg-card-hover">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>

          <div className="px-5 pb-8 pt-5 sm:px-6">
            <h2 id="deal-title" className="text-[20px] font-semibold leading-snug tracking-tight">{d.title}</h2>
            <p className="mt-1.5 text-[14px] text-muted">
              {source}, {whenLabel(d)}
              {recentlyVerified(d) && <span className="text-success">, still for sale</span>}
              {ageLine(d) && `, ${ageLine(d)}`}
              {!d.withinBudget && <span className="text-warning">, over budget</span>}
            </p>

            <Figures items={figures(d, resale, costs)} />

            <p className="mt-3 text-[14px] text-muted">
              {(d.kind !== "unpriced" || level !== "rough") && <span className="font-medium text-foreground">{LEVEL[level]} price. </span>}
              {resale?.capped ? (
                <>
                  <span className="font-medium text-foreground">Pay at most {fmtMoney(limit ?? 0)}. </span>
                  The cheapest US seller on Chrono24 asks {fmtMoney(resale.price)}, so yours has to match that.
                  {typical && ` Your ${typical.n} saved sale${typical.n === 1 ? "" : "s"} had a middle price of ${fmtMoney(typical.median)}.`}
                </>
              ) : comp && typical && !proven ? (
                <>
                  <span className="font-medium text-foreground">Not enough sales to show a profit. </span>
                  You saved {typical.n} sale{typical.n === 1 ? "" : "s"} at {typical.low === typical.high ? fmtMoney(typical.low) : `${fmtMoney(typical.low)} to ${fmtMoney(typical.high)}`} for {comp.label}. It takes 3 or more separate listings to prove a price.
                </>
              ) : comp && typical ? (
                <>
                  <span className="font-medium text-foreground">Pay at most {fmtMoney(limit ?? 0)}. </span>
                  From {typical.n} {typical.venue ? `${venueLabel(typical.venue)} ` : ""}sale{typical.n === 1 ? "" : "s"} you saved for {comp.label}, {fmtMoney(typical.low)} to {fmtMoney(typical.high)}.
                  {compWarnings.length > 0 && <span className="text-warning"> {compWarnings.join(". ")}.</span>}
                </>
              ) : d.kind === "unpriced" ? (
                "Too few listings of this exact watch to compare with. Check sold prices or Chrono24 before you offer."
              ) : (
                <>
                  {d.compCount ? `Compared with ${d.compCount} asking price${d.compCount === 1 ? "" : "s"}` : "Compared with a typical asking price"}
                  {d.compBasis?.startsWith("same model") && " for this model, matched by name"}. Check sold prices or Chrono24 to see your profit.
                </>
              )}
            </p>
            {resale?.byName && (
              <p className="mt-2 text-[14px] text-warning">The post gives no model number, so this was matched by name. Ask the seller to confirm it&apos;s a {(comp ?? check)?.label}.</p>
            )}
            {check && (
              <p className="mt-2 text-[14px] text-muted">
                {!checkFresh ? (
                  <span className="text-warning">Your Chrono24 check is over {CHECK_GOOD_FOR_DAYS} days old, so it isn&apos;t used. Check it again.</span>
                ) : (
                  <>
                    Chrono24: {check.usLow ? `${check.usN} in the US from ${fmtMoney(check.usLow)}${check.usN > 2 && check.usMedian ? `, middle ${fmtMoney(check.usMedian)}` : ""}` : "none in the US"}
                    {check.low < (check.usLow ?? Infinity) && `, cheapest overseas ${fmtMoney(check.low)}`}.
                    {check.unread > 0 && ` ${check.unread} more weren't on the page you copied, so there may be a cheaper one.`}
                  </>
                )}
              </p>
            )}

            {canRefresh && !page.waiting && !chrono.waiting && (
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                <LinkOut href={researchUrl(query, lookbackDays(comp))} onClick={() => onRefresh(query, key)}>{comp ? "Refresh sold prices" : "Get sold prices"}</LinkOut>
                <LinkOut href={chrono24CheapestUrl(query)} onClick={() => onChrono24(query, key)}>{check ? "Check Chrono24 again" : "Check Chrono24"}</LinkOut>
                {comp && <span className="text-[13px] text-muted">Updated {new Date(comp.savedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>}
              </div>
            )}
            <CopyBack page={page} className="mt-4" />
            <CopyBack page={chrono} className="mt-4" />
            {updated && !page.waiting && !chrono.waiting && <p role="status" className="mt-3 text-[14px] text-success">{updated}</p>}

            {maybeSold(d) && (
              <p className="mt-4 text-[14px] text-warning">
                {sellsFast(d)
                  ? `Posted ${postedAgo(d)}. Underpriced watches sell fast, so it may be gone. Ask before you plan on it.`
                  : `Not bumped since ${postedAgo(d)}. It may have sold or been deleted.`}
              </p>
            )}
            {(d.flags ?? []).map((f) => <p key={f} className="mt-4 text-[14px] text-warning">{f}</p>)}

            {/* The note was written from asking prices, so sold prices or a Chrono24 check replace it. */}
            {!resale && d.ai?.note && (
              <Section title="Claude's note">
                <p>{verdict && <span className={`font-medium ${verdict.tone}`}>{verdict.label}. </span>}{d.ai.note}</p>
              </Section>
            )}

            <Section title="Seller">
              <Seller d={d} />
              {d.sellerSinceDays !== undefined && <span className="text-muted">, posting for {d.sellerSinceDays} days</span>}
              <p className="mt-1.5 text-muted">
                {d.source === "ebay"
                  ? "Check the photos, the return policy and eBay's Authenticity Guarantee before buying."
                  : "Check the scam list, ask for a timestamp photo, and pay with PayPal Goods & Services only."}
              </p>
            </Section>

            <Section title={`Offer ${fmtMoney(offer)}`}>
              <p className="text-muted">{basis[0].toUpperCase() + basis.slice(1)}.</p>
              <p className="mt-2 rounded-lg bg-surface p-3">{message}</p>
              <button onClick={copy} className={`${btn.secondary} mt-2`}>{copied ? "Copied" : "Copy message"}</button>
            </Section>

            <div className="mt-6 flex gap-2 border-t border-border pt-4">
              <button onClick={onToggleHide} className={btn.quiet}>{hidden ? "Unhide" : "Hide this deal"}</button>
              <button onClick={onMarkSold} className={btn.quiet}>Mark as sold</button>
            </div>
          </div>
        </div>

        {asking && (
          <div role="group" aria-label="Is it still for sale?" className="flex items-center justify-between gap-2 border-t border-border bg-brand-dim px-5 py-2.5 text-[14px] sm:px-6">
            <span className="font-medium">Still for sale?</span>
            <span className="flex gap-2">
              <button onClick={() => { setAsking(false); onStillUp(); }} className={btn.secondary}>Yes</button>
              <button onClick={onMarkSold} className={btn.secondary}>No, remove it</button>
            </span>
          </div>
        )}
        <div className="flex gap-2 border-t border-border px-5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 sm:px-6">
          <LinkOut href={d.url} kind="primary" className="flex-1" onClick={() => d.source === "reddit" && setAsking(true)}>{d.source === "ebay" ? "Listing" : "Post"}</LinkOut>
          <button onClick={onSoldPrices} className={`${btn.secondary} flex-1`}>{comp ? "See sales" : "Sold prices"}</button>
          {d.uslUrl && <LinkOut href={d.uslUrl}>Scam list</LinkOut>}
        </div>
      </div>
    </dialog>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6 text-[14px] leading-relaxed">
      <h3 className="mb-1 text-[15px] font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Figures({ items }: { items: Figure[] }) {
  return (
    <dl className="mt-5 grid grid-cols-3 gap-3 rounded-xl bg-surface px-4 py-3.5">
      {items.map((f) => (
        <div key={f.label} className="flex flex-col-reverse justify-end">
          <dt className="text-[13px] text-muted">{f.label}</dt>
          <dd className={`text-[21px] font-semibold leading-tight tabular-nums tracking-tight ${f.tone ?? ""}`}>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
