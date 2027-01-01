import { useState } from "react";
import type { Lookup, NextSearch } from "@/lib/comps/next";
import { pack, searchFor } from "@/lib/comps/next";
import { researchUrl } from "@/lib/comps/key";
import { fmtMoney } from "@/components/dealUtils";
import { btn, LinkOut } from "@/components/ui";

const FIRST = 6;
const SHOWN = 4;
const DAY = 86_400_000;
const RANGE: Record<number, string> = { 30: "eBay, last 30 days", 90: "eBay, last 90 days", 180: "eBay, last 6 months", 365: "eBay, last 12 months" };

const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
/** Sale dates have no time, so noon keeps them on the same day everywhere. */
const saleDay = (iso: string) => day(Date.parse(`${iso}T12:00:00`));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

interface Actions {
  /** The query of the search that is open on eBay now. */
  opened: string;
  onOpen: (s: NextSearch) => void;
  onSkip: (s: NextSearch) => void;
}

/** Where you could buy it: "3 deals from $640", "2 Japan auctions, next ends Sat 8:03 AM". */
function where(w: Lookup): string {
  const ends = w.endsAt && new Date(w.endsAt).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
  // A weekday alone is only clear within the week.
  const when = w.endsAt && w.endsAt - Date.now() < 6 * DAY ? ends : w.endsAt && day(w.endsAt);
  return [
    w.deals > 0 && `${plural(w.deals, "deal")} from ${fmtMoney(w.from ?? 0)}`,
    w.lots > 0 && `${plural(w.lots, "Japan auction")}, ${w.lots === 1 ? "ends" : "next ends"} ${when}`,
  ].filter(Boolean).join(". ");
}

/** What is known so far: "Last checked Dec 28. Newest sale Nov 2." */
function history(w: Lookup): string {
  if (!w.checkedAt) return "";
  return `Last checked ${day(w.checkedAt)}.${w.newestSale ? ` Newest sale ${saleDay(w.newestSale)}.` : ""}`;
}

/** What to look up now, and when to look again at the rest. */
export default function CheckNext({ watches, ...actions }: { watches: Lookup[] } & Actions) {
  const due = watches.filter((w) => w.state !== "ok");
  const first = due.slice(0, FIRST);
  const rest = due.slice(FIRST);
  const of = (state: Lookup["state"]) => rest.filter((w) => w.state === state);
  return (
    <div className="flex flex-col gap-9">
      <p className="text-[14px] text-muted">
        {due.length ? `${plural(due.length, "watch").replace("watchs", "watches")} to look up now. ` : "Nothing to look up right now. "}
        {watches.length - due.length} more {watches.length - due.length === 1 ? "is" : "are"} up to date. These are watches on your deal list or in Japan auctions, and each button opens eBay on the dates you need.
      </p>
      {first.length > 0 && (
        <section aria-labelledby="look-first">
          <h3 id="look-first" className="text-[17px] font-semibold">Look up first</h3>
          <p className="mt-0.5 text-[14px] text-muted">Auctions ending soon, new deals, and the most money at stake.</p>
          <ul className="mt-3 divide-y divide-border border-y border-border">
            {first.map((w) => (
              <li key={w.key} className="flex flex-col gap-2.5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div className="min-w-0 text-[14px]">
                  <p className="text-[15px] font-medium">{w.label}</p>
                  <p className="text-muted">{where(w)}</p>
                  <p><span className="text-warning">{w.why}.</span> <span className="text-muted">{history(w)}</span></p>
                </div>
                <Buttons search={searchFor(w)} {...actions} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <Batches id="look-new" title="No sold price yet" note="Save these and their profit shows up." watches={of("new")} {...actions} />
      <Batches id="look-more" title="Needs more sales" note="There's a price, but too little behind it to trust." watches={of("more")} {...actions} />
      <Batches id="look-update" title="Needs newer prices" note="You looked these up before, and the sales are getting old." watches={of("update")} {...actions} />
      <Timeline watches={watches.filter((w) => w.state === "ok")} {...actions} />
    </div>
  );
}

function Buttons({ search: s, opened, onOpen, onSkip }: { search: NextSearch } & Actions) {
  return (
    <span className="flex shrink-0 flex-wrap gap-2">
      <LinkOut href={researchUrl(s.query, s.days)} onClick={() => onOpen(s)}>{RANGE[s.days]}</LinkOut>
      {opened === s.query && <button onClick={() => onSkip(s)} className={btn.quiet}>No sales, skip</button>}
    </span>
  );
}

/** Several watches per eBay search, for working through the rest quickly. */
function Batches({ id, title, note, watches, ...actions }: { id: string; title: string; note: string; watches: Lookup[] } & Actions) {
  const [all, setAll] = useState(false);
  const searches = pack(watches);
  if (!searches.length) return null;
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="text-[15px] font-semibold">{title} <span className="font-normal text-muted">{watches.length}</span></h3>
      <p className="mt-0.5 text-[14px] text-muted">{note}</p>
      <ul className="mt-3 divide-y divide-border border-y border-border">
        {(all ? searches : searches.slice(0, SHOWN)).map((s) => (
          <li key={s.query} className="flex flex-col gap-2.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <ul className="min-w-0 text-[14px]">
              {s.watches.map((w) => (
                <li key={w.key} className={w.state === "new" ? "inline after:content-[',_'] last:after:content-none" : ""}>
                  {w.label}
                  {w.state !== "new" && <span className="text-muted">: {w.why.charAt(0).toLowerCase() + w.why.slice(1)}{w.checkedAt && !w.why.startsWith("Checked") ? `, checked ${day(w.checkedAt)}` : ""}</span>}
                </li>
              ))}
            </ul>
            <Buttons search={s} {...actions} />
          </li>
        ))}
      </ul>
      {searches.length > SHOWN && <button onClick={() => setAll(!all)} className={`${btn.quiet} mt-1`}>{all ? "Show fewer" : `Show all ${searches.length} searches`}</button>}
    </section>
  );
}

/** Watches with a good price, by the week they're due for another look. */
function Timeline({ watches, ...actions }: { watches: Lookup[] } & Actions) {
  const [now] = useState(() => Date.now());
  const weeks = new Map<number, Lookup[]>();
  for (const w of [...watches].sort((a, b) => a.dueAt - b.dueAt)) {
    const n = Math.max(0, Math.floor((w.dueAt - now) / (7 * DAY)));
    weeks.set(n, [...(weeks.get(n) ?? []), w]);
  }
  if (!weeks.size) return null;
  return (
    <section aria-labelledby="look-later">
      <h3 id="look-later" className="text-[15px] font-semibold">When to check the rest <span className="font-normal text-muted">{watches.length}</span></h3>
      <p className="mt-0.5 text-[14px] text-muted">Prices are checked again after 30 days while you can still buy the watch.</p>
      <div className="mt-3 divide-y divide-border border-y border-border">
        {[...weeks].map(([n, list]) => (
          <details key={n}>
            <summary className="cursor-pointer py-3 text-[14px] font-medium">
              {n === 0 ? "Within a week" : `${day(now + n * 7 * DAY)} to ${day(now + (n * 7 + 6) * DAY)}`} <span className="font-normal text-muted">{plural(list.length, "watch").replace("watchs", "watches")}</span>
            </summary>
            <ul className="divide-y divide-border border-t border-border pl-4">
              {list.map((w) => (
                <li key={w.key} className="flex flex-col gap-2 py-3 text-[14px] sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <div className="min-w-0">
                    <p><span className="font-medium">{w.label}</span> <span className="text-muted">due {day(w.dueAt)}</span></p>
                    <p className="text-muted">{w.why}. {history(w)}</p>
                  </div>
                  <Buttons search={searchFor(w)} {...actions} />
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </section>
  );
}
