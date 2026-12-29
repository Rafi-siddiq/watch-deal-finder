import type { CompSource } from "./types";

/** Registry of price sources. Add an API-backed source here later; the UI and storage don't change. */
export const COMP_SOURCES: Record<string, CompSource> = {
  paste: { id: "paste", label: "Pasted from eBay sold results", kind: "manual" },
};
