import { useCallback, useEffect, useRef, useState } from "react";
import { isChrono24Page } from "@/lib/comps/chrono24";
import { isResearchPage } from "@/lib/comps/parse";

/** The sites a copied page can come from. */
const SITES = {
  ebay: { name: "eBay", isPage: isResearchPage, wrong: "That isn't an eBay research page. On eBay, press Ctrl+A, then Ctrl+C, and come back." },
  chrono24: { name: "Chrono24", isPage: isChrono24Page, wrong: "That isn't a Chrono24 results page. On Chrono24, press Ctrl+A, then Ctrl+C, and come back." },
};
export type Site = keyof typeof SITES;

/** The last page used, so a copy left over from another watch is never read twice. */
let lastUsed = "";
const STARTED = "wdf:copied-page";

export interface CopiedPage {
  site: Site;
  /** What we are waiting for, e.g. "Tudor 91450". Empty when not waiting. */
  waiting: string;
  /** Set when the last thing copied could not be used. */
  problem: string;
  /** Call when the site's link is clicked. */
  start: (label: string) => void;
  cancel: () => void;
  /** Reads the clipboard now. Needs a click the first time, so the browser can ask. */
  use: () => void;
}

/**
 * Picks up an eBay sold page or a Chrono24 results page the owner copied. After start(), coming back to this tab reads the
 * clipboard by itself once the browser has been allowed to; until then a button or Ctrl+V does it.
 * onPage returns a problem to show (and keeps waiting) or nothing when the page was used.
 */
export function useCopiedPage(onPage: (text: string) => Promise<string | void> | string | void, site: Site = "ebay"): CopiedPage {
  const [waiting, setWaiting] = useState("");
  const [problem, setProblem] = useState("");
  const handler = useRef(onPage);
  const busy = useRef(false);
  const id = useRef<object>({});
  useEffect(() => {
    handler.current = onPage;
  });

  const take = useCallback(async (text: string, asked: boolean) => {
    if (busy.current) return;
    if (!SITES[site].isPage(text)) {
      if (asked) setProblem(SITES[site].wrong);
      return;
    }
    if (text === lastUsed) {
      if (asked) setProblem("That's the page you already used. Copy the new one first.");
      return;
    }
    busy.current = true;
    try {
      const bad = await handler.current(text);
      if (bad) setProblem(bad);
      else {
        lastUsed = text;
        setWaiting("");
        setProblem("");
      }
    } finally {
      busy.current = false;
    }
  }, [site]);

  const use = useCallback(async () => {
    try {
      await take(await navigator.clipboard.readText(), true);
    } catch {
      setProblem("Your browser didn't allow that. Press Ctrl+V here instead.");
    }
  }, [take]);

  useEffect(() => {
    if (!waiting) return;
    const back = async () => {
      if (document.visibilityState !== "visible" || !document.hasFocus()) return;
      try {
        const p = await navigator.permissions.query({ name: "clipboard-read" as PermissionName });
        if (p.state === "granted") await take(await navigator.clipboard.readText(), false);
      } catch {
        /* Safari and Firefox: the button and Ctrl+V still work */
      }
    };
    const paste = (e: ClipboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest?.("input, textarea")) return;
      const text = e.clipboardData?.getData("text/plain");
      if (text) take(text, true);
    };
    // Only one place waits at a time.
    const other = (e: Event) => (e as CustomEvent).detail !== id.current && setWaiting("");
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    document.addEventListener("paste", paste);
    window.addEventListener(STARTED, other);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
      document.removeEventListener("paste", paste);
      window.removeEventListener(STARTED, other);
    };
  }, [waiting, take]);

  const start = useCallback((label: string) => {
    window.dispatchEvent(new CustomEvent(STARTED, { detail: id.current }));
    setProblem("");
    setWaiting(label);
  }, []);
  const cancel = useCallback(() => {
    setWaiting("");
    setProblem("");
  }, []);

  return { site, waiting, problem, start, cancel, use };
}
