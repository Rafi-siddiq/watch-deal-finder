import type { CopiedPage } from "@/components/useCopiedPage";
import { btn } from "@/components/ui";

/** Shown while eBay or Chrono24 is open in another tab: what to do there, and how the page gets back here. */
export default function CopyBack({ page, className = "" }: { page: CopiedPage; className?: string }) {
  if (!page.waiting) return null;
  return (
    <div role="status" className={`rounded-xl bg-brand-dim p-4 text-[14px] ${className}`}>
      <p className="font-semibold">Copy the {page.site === "ebay" ? "eBay" : "Chrono24"} page for {page.waiting}</p>
      <p className="mt-0.5 text-muted">{page.site === "ebay" ? "Check it says Sold and Pre-owned, press" : "Check it shows the right watch in US dollars, press"} Ctrl+A then Ctrl+C, and come back here.</p>
      {page.problem && <p role="alert" className="mt-2 text-warning">{page.problem}</p>}
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={page.use} className={btn.primary}>Use what I copied</button>
        <button type="button" onClick={page.cancel} className={btn.quiet}>Cancel</button>
      </div>
    </div>
  );
}
