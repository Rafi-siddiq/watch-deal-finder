// Run: npm run test:comps   (exits non-zero on failure)
import { readFileSync } from "node:fs";
import { parseSoldPaste } from "../lib/comps/parse.ts";
import { compFlags, mergeSales, summarize, typicalPrice } from "../lib/comps/stats.ts";
import { DEFAULT_COSTS, maxPay, profitAt } from "../lib/comps/maxPay.ts";
import { findComp, keyFromQuery, queryForDeal, refFromText, researchUrl } from "../lib/comps/key.ts";
import type { SavedComp } from "../lib/comps/types.ts";

let ran = 0;
const fails: string[] = [];
const eq = (name: string, got: unknown, want: unknown) => {
  ran++;
  if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

// A real Product Research (Terapeak) copy, page chrome included.
const real = readFileSync(new URL("./fixtures/research-tudor-91450.txt", import.meta.url), "utf8");
const r = parseSoldPaste(real, { ref: "91450" });
eq("research: every row", r.length, 18);
eq("research: item prices add up to eBay's average", Math.round(r.reduce((s, c) => s + c.price - (c.shipping ?? 0), 0) / r.length), 1538);
eq("research: shipping added", [r[6].price, r[6].shipping], [1551.55, 241]);
eq("research: date", [r[0].soldDate, r[17].soldDate], ["2026-11-26", "2026-09-05"]);
eq("research: only the unworn ones unticked", r.filter((c) => !c.include).map((c) => [c.price, c.reason]), [
  [1730, "Unworn, sells higher than used"],
  [1899, "Unworn, sells higher than used"],
]);
eq("research: header prices are not sales", r.some((c) => c.price === 82.78), false);

// eBay's sold search page: title, date, price and shipping on separate lines, in either order.
const page = `Sold  Dec 20, 2026
Tudor Heritage 1926 91450 36mm Silver Dial Automatic Watch
Opens in a new window or tab
Pre-Owned · Tudor
$1,400.00
Free shipping
Tudor 1926 91450 Black Dial 36mm Leather Strap Sapphire Crystal
Sold  Dec 12, 2026
$1,450.00
or Best Offer
+$25.00 shipping
Located in Japan
Tudor 1926 Stainless Steel Bracelet Links
Sold  Dec 11, 2026
$60.00
Tudor 91450 watch for parts not working
Sold  Dec 9, 2026
$300.00
Tudor Prince 90520 34mm
Sold  Dec 8, 2026
$700.00`;
const a = parseSoldPaste(page, { ref: "91450" });
eq("page: prices", a.map((c) => c.price), [1400, 1475, 60, 300, 700]);
eq("page: kept", a.map((c) => c.include), [true, true, false, false, false]);
eq("page: date", a.map((c) => c.soldDate).slice(0, 2), ["2026-12-20", "2026-12-12"]);
eq("page: reasons", a.slice(2).map((c) => c.reason), ["Accessory, not a watch", "Parts or not working", "Different model (90520)"]);

eq("table row", parseSoldPaste("Omega Seamaster 166.010 35mm serviced\t$1,350.00\t12/20/2026", { ref: "166.010" }).map((c) => [c.price, c.soldDate, c.include]), [[1350, "2026-12-20", true]]);
eq("typed", parseSoldPaste("1400, 1350, $1,450 1500").map((c) => c.price), [1400, 1350, 1450, 1500]);
eq("typed outlier", parseSoldPaste("1400\n1350\n1450\n1500\n9000").find((c) => c.price === 9000)?.include, false);
eq("nothing to read", parseSoldPaste("hello there"), []);

const s = summarize([1400, 1350, 1450, 1500].map((price) => ({ title: "", price })).concat([{ title: "", price: 1380 }]));
eq("stats", [s?.median, s?.low, s?.high, s?.n], [1400, 1350, 1500, 5]);
eq("stats: repeat sales count", summarize([{ title: "", price: 100, qty: 3 }, { title: "", price: 200 }])?.n, 4);
const day = 86_400_000;
const at = (...ps: number[]) => ps.map((price) => ({ price }));
const now = Date.now();
const five = (days: number) => mergeSales(undefined, "ref:1", "x", "ebay", at(1400, 1400, 1400, 1400, 1400), now - days * day)!;
eq("fresh", compFlags(five(60), now), []);
eq("stale", compFlags(five(61), now), ["eBay prices are 61 days old, so check again"]);
eq("thin", compFlags(mergeSales(undefined, "ref:1", "x", "ebay", at(1, 2, 3, 4), now)!, now).length, 1);

// Places are kept apart, combined for the overall price, and never double counted.
let c = five(0);
c = mergeSales(c, "ref:1", "x", "chrono24", at(1600, 1700))!;
eq("venues combined", [c.n, c.median], [7, 1400]);
eq("too few on Chrono24: use everything", [typicalPrice(c, "chrono24").n, typicalPrice(c, "chrono24").venue], [7, undefined]);
c = mergeSales(c, "ref:1", "x", "chrono24", at(1600, 1650, 1700, 1750, 1800))!;
eq("a new lookup replaces the old one", c.venues.chrono24?.sales.length, 5);
eq("enough on Chrono24: use those", [typicalPrice(c, "chrono24").median, typicalPrice(c, "chrono24").venue], [1700, "chrono24"]);
c = mergeSales(mergeSales(c, "ref:1", "x", "mine", at(1500))!, "ref:1", "x", "mine", at(1550))!;
eq("own sales add up", c.venues.mine?.sales.map((s) => s.price), [1500, 1550]);
eq("own sale does not hide stale eBay prices", compFlags(mergeSales(five(90), "ref:1", "x", "mine", at(1500))!, now).length, 1);

eq("max pay on Chrono24", maxPay(1400, DEFAULT_COSTS), 1120);
eq("watch sold on its bracelet is kept", parseSoldPaste("Research products\nVintage Omega Seamaster 166.010 w 1502/11 Beads of Rice Bracelet\n, preview full size image\nVintage Omega Seamaster 166.010 w 1502/11 Beads of Rice Bracelet\nEdit\n\n$1,009.00\nAuction\n$20.00\n0% Free shipping\n1\n$1,009.00\n2\nDec 27, 2026", { ref: "166.010" })[0].include, true);
eq("HydroConquest loses money at its real sold price", profitAt(1016, 1341, DEFAULT_COSTS), -426);
eq("max pay on eBay", maxPay(1400, { ...DEFAULT_COSTS, sellOn: "ebay", feePct: 15 }), 1005);
eq("max pay floor", maxPay(100, DEFAULT_COSTS), 0);

eq("refs", ["tudor 91450", "Omega Seamaster 166.010", "grand seiko sbgx097", "Longines L2.385.4.76.6", "Rolex 126610LN", "Seiko 28800 bph 200M", "Ref.91450"].map(refFromText), [
  "91450", "166.010", "sbgx097", "l2.385.4.76.6", "126610ln", undefined, "91450",
]);
eq("key", [keyFromQuery("Tudor 91450"), keyFromQuery("tudor 1926 ref 91450"), keyFromQuery("Hamilton Khaki Field")], ["ref:91450", "ref:91450", "model:hamilton-khaki-field"]);

const comp = { key: "ref:91450", label: "Tudor 91450" } as SavedComp;
const comps = { [comp.key]: comp };
const deal = (title: string, brand = "Tudor", model = "1926") => ({ brand, model, title });
eq("query for deal", queryForDeal(deal("Tudor 1926 36mm 91450 full set")), "Tudor 91450");
eq("query without a reference", queryForDeal(deal("Tudor 1926 36mm full set")), "Tudor 1926");
eq("reused on M91450-0011", findComp(deal("[WTS] Tudor 1926 M91450-0011 36mm"), comps)?.key, "ref:91450");
eq("not reused on another reference", findComp(deal("Tudor Prince 90520"), comps), undefined);
eq("not reused on a longer number", findComp(deal("Tudor 914501"), comps), undefined);
eq("research link", researchUrl("tudor 91450").includes("/sh/research?marketplace=EBAY-US&keywords=tudor+91450&"), true);

if (fails.length) {
  console.error(fails.join("\n"));
  process.exit(1);
}
console.log(`comps: ${ran} checks passed`);
const kept = r.filter((c) => c.include);
const k = summarize(kept)!;
console.log("Tudor 91450:", k, "max pay", maxPay(k.median, DEFAULT_COSTS));
