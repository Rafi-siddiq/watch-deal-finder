// Run: node scripts/comps-test.ts   (exits non-zero on failure)
import { parseSoldPaste } from "../lib/comps/parse.ts";
import { summarize, compFlags } from "../lib/comps/stats.ts";
import { maxPay } from "../lib/comps/maxPay.ts";
import { compKey, soldSearchUrl } from "../lib/comps/key.ts";

const fails: string[] = [];
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

// eBay sold page copy: title / sold date / price / shipping on separate lines.
const page = `Tudor Heritage 1926 91450 36mm Silver Dial Automatic Watch
Sold  Dec 20, 2026
$1,400.00
Free shipping
Tudor 1926 91450 Black Dial 36mm Full Set
Sold  Dec 12, 2026
$1,450.00
+$25.00 shipping
Tudor 1926 Stainless Steel Bracelet Strap Links
Sold  Dec 11, 2026
$60.00
Tudor 91450 for parts not working
Sold  Dec 9, 2026
$300.00
Tudor Prince 90520 34mm
Sold  Dec 8, 2026
$700.00`;
const a = parseSoldPaste(page, { ref: "91450" });
eq("page count", a.length, 5);
eq("page included", a.filter((c) => c.include).map((c) => c.price), [1400, 1450, 700].filter((p) => p !== 700));
eq("date parsed", a[0].soldDate, "2026-12-20");
eq("other model unticked", a[4].reason?.startsWith("different model"), true);
eq("shipping not a sale", a.some((c) => c.price === 25), false);

// Table row: title and price on one line.
const rows = `Omega Seamaster 166.010 35mm serviced\t$1,350.00\t12/20/2026
Omega Seamaster 166.010 automatic\t$1,500.00\t12/15/2026`;
const b = parseSoldPaste(rows, { ref: "166.010" });
eq("row prices", b.map((c) => c.price), [1350, 1500]);

// Typed prices.
eq("typed", parseSoldPaste("1400, 1350, $1,450 1500").map((c) => c.price), [1400, 1350, 1450, 1500]);

// Outlier unticked once there are enough sales.
const o = parseSoldPaste("1400\n1350\n1450\n1500\n1380\n9000");
eq("outlier", o.find((c) => c.price === 9000)?.include, false);

// Stats and flags.
const s = summarize([{ title: "", price: 1400 }, { title: "", price: 1350 }, { title: "", price: 1450 }, { title: "", price: 1500 }, { title: "", price: 1380 }]);
eq("median", s?.median, 1400);
eq("range", [s?.low, s?.high, s?.n], [1350, 1500, 5]);
const day = 86_400_000;
eq("fresh ok", compFlags({ n: 5, savedAt: Date.now() - 10 * day }), []);
eq("stale flag", compFlags({ n: 5, savedAt: Date.now() - 61 * day }).length, 1);
eq("thin flag", compFlags({ n: 4, savedAt: Date.now() }).length, 1);

// Max pay: 1400*0.85 - 35 - 150 = 1005 -> 1005 (multiple of 5)
eq("maxPay", maxPay({ resale: 1400, feePct: 0.15, shipping: 35, targetProfit: 150 }), 1005);
eq("maxPay floor", maxPay({ resale: 100, feePct: 0.15, shipping: 35, targetProfit: 150 }), 0);

// Keys and URL.
eq("key ref", compKey({ brand: "Tudor", model: "1926", refNumber: "91450" }), "ref:91450");
eq("key model", compKey({ brand: "Hamilton", model: "Khaki Field" }), "model:hamilton-khaki-field");
eq("url", soldSearchUrl({ brand: "Tudor", model: "1926", refNumber: "91450" }).includes("_nkw=Tudor+91450&_sacat=31387&LH_Sold=1"), true);

if (fails.length) {
  console.error(fails.join("\n"));
  process.exit(1);
}
console.log("comps tests passed");
