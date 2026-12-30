import Link from "next/link";
import type { Deal } from "@/lib/types";
import { LEVEL, type Level, type Resale } from "@/lib/comps/resale";
import { profitAt, type ResaleCosts } from "@/lib/comps/maxPay";
import { fmtMoney, maybeSold, medianAsk } from "@/components/dealUtils";
import { Photo, whenLabel } from "@/components/DealPanel";

/** The one thing to know: the profit when sold prices or a Chrono24 check give one, else how it compares with other asks. */
function signal(d: Deal, resale: Resale | null, costs: ResaleCosts): { text: string; tone: string } {
  if (resale) {
    const profit = profitAt(resale.price, d.price, costs);
    return profit > 0
      ? { text: `Make ${resale.capped ? "up to " : ""}${fmtMoney(profit)}`, tone: profit >= costs.profit ? "text-success" : "text-warning" }
      : { text: `Lose ${fmtMoney(-profit)}`, tone: "text-danger" };
  }
  if (d.kind === "unpriced") return { text: "No price yet", tone: "text-muted" };
  const under = Math.round((1 - d.price / medianAsk(d)) * 100);
  return { text: under > 0 ? `${under}% below others` : "Same as others", tone: "text-muted" };
}

/** One deal in the grid: photo, price, name. Everything else is in the panel it opens. */
export default function DealCard({ deal: d, href, dim, resale, level, costs, isNew }: { deal: Deal; href: string; dim: boolean; resale: Resale | null; level: Level; costs: ResaleCosts; isNew: boolean }) {
  const s = signal(d, resale, costs);
  const warn = Boolean(d.flags?.length) || d.ai?.verdict === "caution";
  return (
    <li className={dim ? "opacity-55" : ""}>
      <Link href={href} shallow scroll={false} prefetch={false} className="group block">
        <span className="relative block overflow-hidden rounded-xl">
          <Photo url={d.imageUrl} className="transition-transform duration-300 group-hover:scale-[1.03]" />
          {isNew && <span className="absolute left-2 top-2 rounded-full bg-brand px-2 py-0.5 text-[12px] font-medium text-on-brand">New</span>}
          {(d.kind !== "unpriced" || level !== "rough") && <span className={`absolute right-2 top-2 rounded-full px-2 py-0.5 text-[12px] font-medium shadow-sm ${level === "proven" ? "bg-success text-background" : `bg-background ${level === "likely" ? "text-foreground" : "text-muted"}`}`}>{LEVEL[level]}</span>}
        </span>
        <span className="mt-2.5 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-[17px] font-semibold tabular-nums tracking-tight">{fmtMoney(d.price)}</span>
          <span className={`text-[13px] font-medium ${s.tone}`}>{s.text}</span>
        </span>
        <span className="mt-0.5 line-clamp-2 text-[14px] leading-snug group-hover:underline">{d.title}</span>
        <span className="mt-1 block text-[13px] text-muted">
          {d.source === "ebay" ? "eBay" : "Reddit"}, {whenLabel(d)}
          {d.caseMm ? `, ${d.caseMm}mm` : ""}
        </span>
        {(maybeSold(d) || warn || resale?.mayBeHigh) && (
          <span className="mt-0.5 block text-[13px] text-warning">
            {[maybeSold(d) ? "May be gone" : warn && "Check first", resale?.mayBeHigh && "May sell for less"].filter(Boolean).join(". ")}
          </span>
        )}
      </Link>
    </li>
  );
}
