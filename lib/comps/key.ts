/** The bits of a deal needed to find its comp. Kept structural so this file has no imports. */
export interface CompDealInfo {
  brand: string;
  model: string;
  refNumber?: string;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "");

/** Same reference -> same key, so comps saved once are reused on every later deal. */
export function compKey(d: CompDealInfo): string {
  if (d.refNumber) return `ref:${slug(d.refNumber)}`;
  return `model:${slug(`${d.brand} ${d.model}`)}`;
}

export function compLabel(d: CompDealInfo): string {
  return d.refNumber ? `${d.brand} ${d.refNumber}` : `${d.brand} ${d.model}`;
}

/** eBay Wristwatches sold + completed results, newest first. Opens in the owner's own browser. */
export function soldSearchUrl(d: CompDealInfo): string {
  const q = d.refNumber ? `${d.brand} ${d.refNumber}` : `${d.brand} ${d.model}`;
  return `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(q).replace(/%20/g, "+")}&_sacat=31387&LH_Sold=1&LH_Complete=1&_sop=13`;
}
