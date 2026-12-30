import { useMemo, useState } from "react";
import type { Deal } from "@/lib/types";
import type { SavedComp } from "@/lib/comps/types";
import { brandIn, findComp, lookbackDays, researchUrl } from "@/lib/comps/key";
import { maxPay, type ResaleCosts } from "@/lib/comps/maxPay";
import { compFlags, typicalPrice } from "@/lib/comps/stats";
import { fmtMoney } from "@/components/dealUtils";
import { field } from "@/components/ui";

/** Show the search box once the list is longer than this. */
const SEARCH_FROM = 8;

interface Props {
  comps: Record<string, SavedComp>;
  deals: Deal[];
  costs: ResaleCosts;
  onOpen: (c: SavedComp) => void;
  onRefresh: (c: SavedComp) => void;
  onDelete: (c: SavedComp) => void;
}

/** Saved sold prices: the ones a current deal uses first, then every watch folded up by brand. */
export default function SavedList({ comps, deals, costs, onOpen, onRefresh, onDelete }: Props) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const all = useMemo(() => Object.values(comps).sort((a, b) => a.label.localeCompare(b.label)), [comps]);
  const inUse = useMemo(() => {
    const keys = new Set(deals.map((d) => findComp(d, comps)?.key));
    return all.filter((c) => keys.has(c.key));
  }, [all, deals, comps]);
  const brands = useMemo(() => {
    const by = new Map<string, SavedComp[]>();
    for (const c of all) {
      const b = brandIn(c.label) ?? "Other";
      by.set(b, [...(by.get(b) ?? []), c]);
    }
    return [...by].sort((a, b) => a[0].localeCompare(b[0]));
  }, [all]);

  const row = (c: SavedComp, brand?: string) => <Row key={c.key} comp={c} name={brand ? c.label.replace(brand, "").trim() || c.label : c.label} costs={costs} onOpen={onOpen} onRefresh={onRefresh} onDelete={onDelete} />;
  const q = search.trim().toLowerCase();
  const found = q ? all.filter((c) => q.split(/\s+/).every((w) => c.label.toLowerCase().includes(w))) : [];

  if (!all.length) {
    return (
      <>
        <h2 className="text-[15px] font-semibold">Saved watches</h2>
        <p className="mt-1 text-[14px] text-muted">Watches you save show up here, and on any deal with the same reference.</p>
      </>
    );
  }
  return (
    <>
      <h2 className="text-[15px] font-semibold">Saved watches <span className="font-normal text-muted">{all.length}</span></h2>
      {all.length > SEARCH_FROM && <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a saved watch" aria-label="Find a saved watch" className={`${field} mt-2 h-10`} />}
      {q ? (
        found.length ? <ul className="mt-2 divide-y divide-border border-y border-border">{found.map((c) => row(c))}</ul> : <p className="mt-2 text-[14px] text-muted">Nothing saved matches that.</p>
      ) : (
        <>
          {inUse.length > 0 && (
            <>
              <h3 className="mt-4 text-[13px] text-muted">On a deal right now</h3>
              <ul className="mt-1 divide-y divide-border border-y border-border">{inUse.map((c) => row(c))}</ul>
            </>
          )}
          <h3 className="mt-4 text-[13px] text-muted">By brand</h3>
          <ul className="mt-1 divide-y divide-border border-y border-border">
            {brands.map(([b, list]) => (
              <li key={b}>
                <button
                  onClick={() => setOpen((o) => { const n = new Set(o); if (!n.delete(b)) n.add(b); return n; })}
                  aria-expanded={open.has(b)}
                  className="flex w-full items-center justify-between gap-3 py-2.5 text-left text-[14px] font-medium"
                >
                  {b}
                  <span className="flex items-center gap-2 font-normal text-muted">
                    {list.length}
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={open.has(b) ? "rotate-180" : ""}><path d="M6 9l6 6 6-6" /></svg>
                  </span>
                </button>
                {open.has(b) && <ul className="mb-2 divide-y divide-border border-t border-border pl-3">{list.map((c) => row(c, b))}</ul>}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Row({ comp: c, name, costs, onOpen, onRefresh, onDelete }: { comp: SavedComp; name: string; costs: ResaleCosts } & Pick<Props, "onOpen" | "onRefresh" | "onDelete">) {
  const price = typicalPrice(c, costs.sellOn).median;
  const flag = compFlags(c)[0];
  return (
    <li className="flex items-center gap-1 py-0.5">
      <button onClick={() => onOpen(c)} className="min-w-0 flex-1 py-2 text-left">
        <span className="flex justify-between gap-3 text-[14px]">
          <span className="truncate font-medium">{name}</span>
          <span className="tabular-nums">{fmtMoney(price)}</span>
        </span>
        <span className="flex justify-between gap-3 text-[13px] text-muted">
          <span className={flag ? "text-warning" : ""}>{flag && /^(?:Only|Sales under)/.test(flag) ?flag.split(",")[0] : flag ?? `${c.n} sales`}</span>
          <span className="shrink-0 tabular-nums">pay {fmtMoney(maxPay(price, costs))}</span>
        </span>
      </button>
      {c.key.startsWith("ref:") && (
        <a href={researchUrl(c.label, lookbackDays(c))} target="_blank" rel="noopener noreferrer" onClick={() => onRefresh(c)} aria-label={`Refresh ${c.label}`} title="Refresh from eBay" className="flex h-10 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-card-hover hover:text-foreground">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M20 11a8 8 0 00-14.3-4L4 9M4 4v5h5M4 13a8 8 0 0014.3 4L20 15M20 20v-5h-5" />
          </svg>
        </a>
      )}
      <button onClick={() => onDelete(c)} aria-label={`Delete ${c.label}`} className="flex h-10 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-card-hover hover:text-danger">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </li>
  );
}
