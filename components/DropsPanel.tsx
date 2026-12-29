import type { CurrentDrop, DropEvent } from "@/lib/drops";
import { fmtMoney, fmtWhen } from "@/components/dealUtils";

const STATUS: Record<DropEvent["type"], string> = {
  new: "New release",
  restock: "Back in stock",
  page: "New release page",
  announcement: "Drop date announced",
};

/**
 * The Drops tab: alerts (new releases, restocks, announced dates) from brands that resell at
 * or above retail, then what can be bought at retail right now.
 */
export default function DropsPanel({
  drops,
  current,
  checkedAt,
  brands,
}: {
  drops: DropEvent[];
  current: CurrentDrop[];
  checkedAt: number | null;
  brands: string[];
}) {
  return (
    <div className="max-w-3xl">
      <h2 className="text-[26px] font-semibold leading-tight tracking-tight">Drops</h2>
      <p className="mt-1 text-[14px] text-muted">
        New watches to buy at retail that resell well. {checkedAt ? `Checked ${fmtWhen(checkedAt)}` : "Not checked yet"}, watching {brands.length} brands.
      </p>

      <h3 className="mt-8 text-[17px] font-semibold">Last 30 days</h3>
      {drops.length === 0 ? (
        <p className="mt-2 text-[14px] text-muted">Nothing worth chasing yet. Kurono, Studio Underd0g, Halios, anOrdain and anything reselling over retail will show here.</p>
      ) : (
        <ul className="mt-2 divide-y divide-border border-y border-border">
          {drops.map((e) => (
            <Item key={`${e.url}|${e.type}|${e.at}`} url={e.url} brand={e.brand} title={e.title} price={e.price}>
              <span className="text-foreground">{STATUS[e.type]}</span>, {fmtWhen(e.at)}
              {e.available === false && e.type !== "page" && e.type !== "announcement" && ", sold out"}
              {e.limited && ", limited"}
              <Verdict verdict={e.verdict} pct={e.resalePct} />
            </Item>
          ))}
        </ul>
      )}

      <h3 className="mt-10 text-[17px] font-semibold">In stock now</h3>
      {current.length === 0 ? (
        <p className="mt-2 text-[14px] text-muted">Nothing in stock right now. Watching {brands.join(", ")}.</p>
      ) : (
        <ul className="mt-2 divide-y divide-border border-y border-border">
          {current.map((c) => (
            <Item key={c.url} url={c.url} brand={c.brand} title={c.title} price={c.price}>
              {c.limited ? "Limited" : c.listedAt ? `Listed ${fmtWhen(c.listedAt)}` : "In stock"}
              <Verdict verdict={c.verdict} pct={c.resalePct} />
            </Item>
          ))}
        </ul>
      )}
    </div>
  );
}

function Item({ url, brand, title, price, children }: { url: string; brand: string; title: string; price?: number; children: React.ReactNode }) {
  return (
    <li>
      <a href={url} target="_blank" rel="noopener noreferrer" className="group flex items-start justify-between gap-4 py-3.5">
        <span className="min-w-0">
          <span className="block text-[15px] font-medium leading-snug group-hover:underline">{brand} {title}</span>
          <span className="mt-0.5 block text-[14px] text-muted">{children}</span>
        </span>
        {price ? <span className="shrink-0 text-[15px] font-semibold tabular-nums">{fmtMoney(price)}</span> : null}
      </a>
    </li>
  );
}

/** Flip = Reddit asks over retail; popular = sell-out brand or limited piece asked near retail. */
function Verdict({ verdict, pct }: { verdict?: "flip" | "popular"; pct?: number }) {
  if (!verdict) return null;
  return <span className={verdict === "flip" ? "font-medium text-success" : ""}>, {pct ? `others ask ${pct}% of retail` : verdict === "flip" ? "asks run over retail" : "usually sells out"}</span>;
}
