import { useState } from "react";
import type { AiReview, Deal } from "@/lib/types";
import type { SavedComp } from "@/lib/comps/types";
import { compFlags, typicalPrice } from "@/lib/comps/stats";
import { venueLabel } from "@/lib/comps/venues";
import { maxPay, profitAt, type ResaleCosts } from "@/lib/comps/maxPay";
import { fmtMoney, fmtWhen, offerFor, draftOfferMessage, maybeSold, medianAsk, postedAgo, sellsFast, recentlyVerified } from "@/components/dealUtils";
import { btn, LinkOut } from "@/components/ui";

/** Listing photo with a plain fallback (missing / broken image). */
function Photo({ url }: { url?: string }) {
  const [broken, setBroken] = useState(false);
  const size = "h-24 w-24 rounded-lg bg-card-hover sm:h-28 sm:w-28";
  if (!url || broken) {
    return (
      <div className={`${size} flex items-center justify-center text-muted`}>
        <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <circle cx="12" cy="12" r="6" />
          <path d="M12 9v3l2 1.5M9.5 6.5L10 3h4l.5 3.5M9.5 17.5L10 21h4l.5-3.5" />
        </svg>
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" loading="lazy" onError={() => setBroken(true)} className={`${size} object-cover`} />;
}

type Figure = { label: string; value: string; tone?: string };

/** Sold prices when saved; otherwise only what other sellers ask, never a profit. */
function figures(d: Deal, comp: SavedComp | undefined, costs: ResaleCosts): Figure[] {
  const ask = { label: "Asking", value: fmtMoney(d.price) };
  if (comp) {
    const sold = typicalPrice(comp, costs.sellOn).median;
    const profit = profitAt(sold, d.price, costs);
    return [ask, { label: "Sold for", value: fmtMoney(sold) }, { label: "Your profit", value: fmtMoney(profit), tone: profit >= costs.profit ? "text-success" : profit > 0 ? "text-warning" : "text-danger" }];
  }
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
function whenLabel(d: Deal): string {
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
          · {(d.sellerFeedback ?? 0).toLocaleString("en-US")} feedback{d.sellerPositivePct ? ` (${d.sellerPositivePct}%)` : ""}
        </span>
      </span>
    );
  }
  return (
    <span>
      u/{d.seller}{" "}
      {d.trades !== undefined ? (
        <span className={d.trades < 3 ? "text-warning" : "text-muted"}>
          · {d.trades} trade{d.trades === 1 ? "" : "s"}
        </span>
      ) : (
        <span className="text-muted">· {(d.sellerPosts ?? 0) >= 200 ? "200+" : d.sellerPosts} posts</span>
      )}
    </span>
  );
}

export default function DealRow({
  deal: d,
  hidden,
  onToggleHide,
  onMarkSold,
  comp,
  costs,
  onSoldPrices,
  isNew = false,
}: {
  deal: Deal;
  hidden: boolean;
  onToggleHide: () => void;
  onMarkSold: () => void;
  /** Saved sold prices for this reference, if any. */
  comp?: SavedComp;
  costs: ResaleCosts;
  /** Opens the Sold prices page for this deal. */
  onSoldPrices: () => void;
  /** Found since your last visit. */
  isNew?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const flags = d.flags ?? [];
  const quiet = maybeSold(d);
  const source = d.source === "ebay" ? "eBay" : d.sub === "watch_swap" ? "r/watch_swap" : "r/Watchexchange";
  const verdict = d.ai ? VERDICT[d.ai.verdict] : null;
  const typical = comp ? typicalPrice(comp, costs.sellOn) : null;
  const limit = typical ? maxPay(typical.median, costs) : undefined;
  const { offer, basis } = offerFor(d, limit);
  const message = draftOfferMessage(d, offer);
  const compWarnings = comp ? compFlags(comp) : [];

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
    <li className={`grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 p-4 sm:grid-rows-[auto_1fr] sm:gap-x-5 sm:p-5 ${hidden || quiet ? "opacity-65" : ""}`}>
        <a href={d.url} target="_blank" rel="noopener noreferrer" className="sm:row-span-2" tabIndex={-1} aria-hidden>
          <Photo url={d.imageUrl} />
        </a>
        <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:justify-between lg:gap-6">
          <div className="min-w-0">
            <h3 className="line-clamp-3 text-[15px] font-medium leading-snug sm:line-clamp-2">
              {isNew && <span className="mr-1.5 rounded bg-brand px-1.5 py-0.5 align-[1px] text-[12px] text-on-brand">New</span>}
              <a href={d.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{d.title}</a>
            </h3>
            <p className="mt-1 text-[13px] leading-relaxed text-muted">
              {source}, {whenLabel(d)}
              {recentlyVerified(d) && <span className="text-success">, still up</span>}
              {!d.withinBudget && <span className="text-warning">, over budget</span>}
              {ageLine(d) && <span className="hidden sm:inline">, {ageLine(d)}</span>}
            </p>
          </div>
          <Figures items={figures(d, comp, costs)} className="hidden sm:grid" />
        </div>
      <div className="col-span-2 sm:col-span-1 sm:col-start-2">
      <Figures items={figures(d, comp, costs)} className="mt-3 sm:hidden" />

      {comp && typical && (
        <p className="mt-3 text-[13px] text-muted">
          {limit !== undefined && <span className="text-foreground">Pay at most {fmtMoney(limit)}. </span>}
          From {typical.n} {typical.venue ? `${venueLabel(typical.venue)} ` : ""}sale{typical.n === 1 ? "" : "s"} you saved for {comp.label}, {fmtMoney(typical.low)} to {fmtMoney(typical.high)}.
          {compWarnings.length > 0 && <span className="text-warning"> {compWarnings.join(". ")}.</span>}
        </p>
      )}
      {!comp && d.compBasis && (
        <p className="mt-3 text-[13px] text-muted">
          {d.compCount ? `Compared with ${d.compCount} asking price${d.compCount === 1 ? "" : "s"}` : "Compared with a typical asking price"}
          {d.compBasis.startsWith("similar listings") && " for similar watches, not this exact one"}. No sold prices saved yet.
        </p>
      )}
      {/* The note was written from asking prices, so real sold prices replace it. */}
      {!comp && d.ai?.note && (
        <p className="mt-3 max-w-3xl text-[14px] leading-snug">
          {verdict && <span className={`font-medium ${verdict.tone}`}>{verdict.label}: </span>}
          {d.ai.note}
        </p>
      )}
      {flags.map((f) => (
        <p key={f} className="mt-2 text-[14px] leading-snug text-warning">{f}</p>
      ))}
      {quiet && (
        <p className="mt-2 text-[14px] leading-snug text-muted">
          {sellsFast(d)
            ? `Posted ${postedAgo(d)}. Underpriced flips usually sell within hours, so it may be gone.`
            : `Not bumped since ${postedAgo(d)}. It may have sold or been deleted.`}
        </p>
      )}

      <div className="mt-3.5 flex flex-wrap gap-2">
        <LinkOut href={d.url} kind="primary">{d.source === "ebay" ? "Listing" : "Post"}</LinkOut>
        <button onClick={onSoldPrices} className={btn.secondary}>{comp ? "Update sold prices" : "Check sold prices"}</button>
        {d.uslUrl && <LinkOut href={d.uslUrl}>Scam check</LinkOut>}
        <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className={btn.quiet}>{open ? "Less" : "More"}</button>
      </div>

      {open && (
        <div className="mt-4 grid gap-5 border-t border-border pt-4 text-[14px] lg:grid-cols-2">
          <div>
            <p>
              Suggested offer <span className="font-semibold tabular-nums">{fmtMoney(offer)}</span> <span className="text-muted">({basis})</span>
            </p>
            <p className="mt-2 rounded-lg bg-background p-3 leading-relaxed">{message}</p>
            <button onClick={copy} className={`${btn.secondary} mt-2`}>{copied ? "Copied" : "Copy message"}</button>
          </div>
          <div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
              {d.seller && (
                <>
                  <dt className="text-muted">Seller</dt>
                  <dd>
                    <Seller d={d} />
                    {d.sellerSinceDays !== undefined && <span className="text-muted">, posting for {d.sellerSinceDays} days</span>}
                  </dd>
                </>
              )}
              {ageLine(d) && (
                <>
                  <dt className="text-muted sm:hidden">Listing</dt>
                  <dd className="sm:hidden">{ageLine(d)}</dd>
                </>
              )}
              {d.refNumber && (
                <>
                  <dt className="text-muted">Reference</dt>
                  <dd>{d.refNumber}</dd>
                </>
              )}
              {d.compBasis && (
                <>
                  <dt className="text-muted">Estimate from</dt>
                  <dd>{d.compBasis.replace("sells ~", "guess ~")}</dd>
                </>
              )}
              {d.ai && d.ai.issues.length > 0 && (
                <>
                  <dt className="text-muted">Watch for</dt>
                  <dd>{d.ai.issues.join("; ")}</dd>
                </>
              )}
            </dl>
            <p className="mt-3 text-[13px] leading-relaxed text-muted">
              {d.source === "ebay"
                ? "Before buying, check the photos and item specifics, the return policy, and eBay's Authenticity Guarantee."
                : "Before paying, check the scam list, confirm the post is still open, ask for a timestamp photo, and pay with PayPal Goods & Services only."}
            </p>
            <div className="mt-3 flex gap-2">
              <button onClick={onToggleHide} className={btn.secondary}>{hidden ? "Unhide" : "Hide"}</button>
              <button onClick={onMarkSold} className={btn.secondary}>Mark sold</button>
            </div>
          </div>
        </div>
      )}
      </div>
    </li>
  );
}

function Figures({ items, className }: { items: Figure[]; className: string }) {
  return (
    <dl className={`grid shrink-0 grid-cols-3 gap-3 sm:w-[330px] ${className}`}>
      {items.map((f) => (
        <div key={f.label} className="flex flex-col-reverse justify-end lg:text-right">
          <dt className="text-[13px] text-muted">{f.label}</dt>
          <dd className={`text-[19px] font-semibold leading-tight tabular-nums tracking-tight ${f.tone ?? ""}`}>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
