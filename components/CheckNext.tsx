import { useState } from "react";
import type { NextSearch } from "@/lib/comps/next";
import { researchUrl } from "@/lib/comps/key";
import { btn, LinkOut } from "@/components/ui";

const SHOWN = 4;

/** eBay searches worth doing: several watches from the deal list at a time. */
export default function CheckNext({ id, title, note, searches, opened, onOpen, onSkip }: { id: string; title: string; note: string; searches: NextSearch[]; opened: string; onOpen: (s: NextSearch) => void; onSkip: (s: NextSearch) => void }) {
  const [all, setAll] = useState(false);
  if (!searches.length) return null;
  return (
    <section className="mt-8 first:mt-0" aria-labelledby={id}>
      <h3 id={id} className="text-[15px] font-semibold">{title} <span className="font-normal text-muted">{searches.reduce((n, s) => n + s.watches.length, 0)}</span></h3>
      <p className="mt-0.5 text-[14px] text-muted">{note}</p>
      <ul className="mt-3 divide-y divide-border border-y border-border">
        {(all ? searches : searches.slice(0, SHOWN)).map((s) => (
          <li key={s.query} className="flex flex-col gap-2.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <ul className="min-w-0 text-[14px]">
              {s.watches.map((w) => (
                <li key={w.key} className="inline after:content-[',_'] last:after:content-none">
                  {w.label}
                  {(w.why || w.deals > 1) && <span className="text-muted"> ({[w.why, w.deals > 1 && `${w.deals} deals`].filter(Boolean).join(", ")})</span>}
                </li>
              ))}
            </ul>
            <span className="flex shrink-0 gap-2">
              {opened === s.query && <button onClick={() => onSkip(s)} className={btn.quiet}>No sales, skip</button>}
              <LinkOut href={researchUrl(s.query)} onClick={() => onOpen(s)}>{s.watches.length === 1 ? "Search eBay" : `Search all ${s.watches.length}`}</LinkOut>
            </span>
          </li>
        ))}
      </ul>
      {searches.length > SHOWN && <button onClick={() => setAll(!all)} className={`${btn.quiet} mt-1`}>{all ? "Show fewer" : `Show all ${searches.length} searches`}</button>}
    </section>
  );
}
