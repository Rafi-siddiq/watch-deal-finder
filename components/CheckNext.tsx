import { useState } from "react";
import type { NextSearch } from "@/lib/comps/next";
import { researchUrl } from "@/lib/comps/key";
import { btn, LinkOut } from "@/components/ui";

const SHOWN = 3;

/** eBay searches worth doing next: several watches from the deal list at a time. */
export default function CheckNext({ searches, opened, onOpen, onSkip }: { searches: NextSearch[]; opened: string; onOpen: (s: NextSearch) => void; onSkip: (s: NextSearch) => void }) {
  const [all, setAll] = useState(false);
  if (!searches.length) return null;
  const deals = searches.reduce((n, s) => n + s.deals, 0);
  return (
    <section className="mt-6" aria-labelledby="check-next">
      <h3 id="check-next" className="text-[15px] font-semibold">Check these next</h3>
      <p className="mt-0.5 text-[14px] text-muted">
        {searches.length === 1 ? "One search covers" : `${searches.length} searches cover`} the {deals} deal{deals === 1 ? "" : "s"} still missing sold prices.
      </p>
      <ul className="mt-3 divide-y divide-border border-y border-border">
        {(all ? searches : searches.slice(0, SHOWN)).map((s) => (
          <li key={s.query} className="flex flex-col gap-2.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <span className="min-w-0 text-[14px]">
              <span className="block">{s.watches.map((w) => w.label).join(", ")}</span>
              <span className="mt-0.5 block text-[13px] text-muted">{s.deals} deal{s.deals === 1 ? "" : "s"}</span>
            </span>
            <span className="flex shrink-0 gap-2">
              {opened === s.query && <button onClick={() => onSkip(s)} className={btn.quiet}>No sales, skip</button>}
              <LinkOut href={researchUrl(s.query)} onClick={() => onOpen(s)}>{s.watches.length === 1 ? "Search eBay" : `Search all ${s.watches.length}`}</LinkOut>
            </span>
          </li>
        ))}
      </ul>
      {searches.length > SHOWN && <button onClick={() => setAll(!all)} className={`${btn.quiet} mt-1`}>{all ? "Show fewer" : `Show all ${searches.length}`}</button>}
    </section>
  );
}
