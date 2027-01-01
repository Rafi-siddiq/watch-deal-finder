// Run: npm run test:comps   (exits non-zero on failure)
import { refByName } from "../lib/comps/names.ts";
import { readFileSync } from "node:fs";
import { isForSalePaste, onlyNewWatches, parseManyWatches, parseSoldPaste } from "../lib/comps/parse.ts";
import { addSales, compFlags, condense, mergeSales, provenPrice, summarize, typicalPrice } from "../lib/comps/stats.ts";
import { DEFAULT_COSTS, maxPay, profitAt } from "../lib/comps/maxPay.ts";
import { findComp, keyFromQuery, matchedByName, lookbackDays, queryForDeal, refFromText, refTokens, researchUrl } from "../lib/comps/key.ts";
import { isChrono24Page, readChrono24 } from "../lib/comps/chrono24.ts";
import { isProvenFlip, levelOf, resaleFor, tabForUnpriced } from "../lib/comps/resale.ts";
import { lookups, pack } from "../lib/comps/next.ts";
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

// A lookup with a $400 minimum leaves out the cheap sales.
const ebaySales = (...ps: number[]) => mergeSales(undefined, "ref:wk1112", "TAG Heuer WK1112", "ebay", at(...ps), now)!;
const cutOff = ebaySales(400, 412, 450, 500, 550, 600, 710);
eq("cut off at the minimum", compFlags(cutOff, now), ["Sales under $400 are missing, so this may sell for less"]);
eq("a sale under the minimum clears it", compFlags(ebaySales(320, 412, 450, 500, 550, 600, 710), now), []);
eq("a pricier watch isn't cut off", compFlags(ebaySales(625, 700, 800, 875, 950, 1100), now), []);
eq("one cheap sale of a pricier watch isn't a cut-off", compFlags(ebaySales(420, 900, 950, 1000, 1100), now), []);
eq("cut-off prices aren't proven", [resaleFor(cutOff, undefined, DEFAULT_COSTS)?.mayBeHigh, levelOf({}, resaleFor(cutOff, undefined, DEFAULT_COSTS), undefined)], [true, "likely"]);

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
  "91450", "166.010", "sbgx097", "l2.385.4", "126610ln", undefined, "91450",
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
// --- Many watches in one paste ---
const row = (title: string, price: string, ship: string, qty: number, date: string) => `${title}\n, preview full size image\n${title}\nEdit\n\n$${price}\nFixed price\n$${ship}\n0% Free shipping\n${qty}\n$${price}\n–\n${date}`;
const brandPage = [
  "Research products", "$1,000.00", "Avg sold price",
  row("Grand Seiko SBGP005 Blue Dial Box Papers", "2,350.00", "0.00", 1, "Dec 6, 2026"),
  row("Grand Seiko SBGP005 9F Quartz 40mm Full Set", "2,251.00", "0.00", 1, "Oct 2, 2026"),
  row("Seiko Prospex Alpinist SPB121J1 Green Dial Automatic", "520.00", "10.00", 2, "Dec 1, 2026"),
  row("Seiko SPB121 Alpinist 39mm Automatic", "540.00", "0.00", 1, "Dec 3, 2026"),
  row("Tudor Black Bay 58 M79030N-0001 39mm", "2,900.00", "0.00", 1, "Nov 3, 2026"),
  row("Rolex Oyster Perpetual Date 15210 34mm", "4,100.00", "0.00", 1, "Nov 3, 2026"),
  row("Rolex Date 15210 Automatic Silver Dial", "4,000.00", "0.00", 1, "Nov 4, 2026"),
  row("Audemars Piguet Royal Oak 15210 Automatic", "9,000.00", "0.00", 1, "Nov 4, 2026"),
  row("Battery for Grand Seiko 9F Quartz SBGP005 Watch", "25.00", "5.00", 1, "Nov 4, 2026"),
  row("Vintage Seiko Automatic Mens Watch", "120.00", "5.00", 1, "Nov 4, 2026"),
].join("\n");
const many = parseManyWatches(brandPage);
const counts = Object.fromEntries(many.groups.map((g) => [g.label, g.rows.filter((r) => r.include).length]));
eq("sorted by reference", counts, { "Grand Seiko SBGP005": 2, "Rolex 15210": 2, "Seiko SPB121": 2, "Tudor 79030N": 1 });
eq("no reference is listed, not guessed", many.unplaced.map((c) => c.title), ["Vintage Seiko Automatic Mens Watch"]);
eq("pasting the same page twice changes nothing", parseManyWatches(`${brandPage}\n${brandPage}`).groups.map((g) => g.rows.length), many.groups.map((g) => g.rows.length));
eq("own sales typed one per line", parseManyWatches("Tudor 91450 $1,400\nGrand Seiko SBGX261 $1,900").groups.map((g) => [g.label, g.rows[0].price]).sort(), [["Grand Seiko SBGX261", 1900], ["Tudor 91450", 1400]]);
const forSale = "$1,808.11\nAvg listing price\n7\nTotal active listings\nGrand Seiko SBGF017 Quartz\n, preview full size image\nGrand Seiko SBGF017 Quartz\nEdit\n\n$1,749.00\nFree shipping\n–\n0\nNov 15, 2026";
eq("asking prices are never read as sales", [parseSoldPaste(forSale).length, parseManyWatches(forSale).groups.length, isForSalePaste(forSale), isForSalePaste(brandPage)], [0, 0, true, false]);
eq("asking rows are skipped without the page header too", parseSoldPaste(forSale.split("\n").slice(4).join("\n")).length, 0);
const d1 = [{ price: 100, qty: 1, soldDate: "2026-12-01" }, { price: 110, soldDate: "2026-12-02" }];
const added = addSales(addSales(undefined, "ref:x", "X", "ebay", d1, now)!, "ref:x", "X", "ebay", [d1[1], { price: 120, soldDate: "2026-12-03" }, { price: 90, soldDate: "2024-01-01" }], now)!;
eq("pages add up without double counting", [added.n, added.median], [3, 110]);
eq("saved price is not used for another brand", findComp({ brand: "Audemars Piguet", model: "Royal Oak", title: "Audemars Piguet Royal Oak 15210" }, { "ref:15210": { key: "ref:15210", label: "Rolex 15210" } as SavedComp }), undefined);
eq("SPB121 price is used for SPB121J1", findComp({ brand: "Seiko", model: "Alpinist", title: "Seiko Alpinist SPB121J1" }, { "ref:spb121": { key: "ref:spb121", label: "Seiko SPB121" } as SavedComp })?.key, "ref:spb121");

eq("research link", [/keywords=tudor\+91450&/, /categoryId=31387/, /conditionId=3000/, /tabName=SOLD/].every((r) => r.test(researchUrl("tudor 91450"))), true);
eq("a full year until 5 sales are saved, then six months", [lookbackDays(), lookbackDays({ n: 4 }), lookbackDays({ n: 5 })], [365, 365, 180]);
// --- How each brand writes its references ---
for (const [title, want] of [
  ["Frederique Constant Men's Highlife Automatic Silver Watch 41 MM FC-310S4NH6B", "fc-310s4nh6"],
  ["FREDERIQUE CONSTANT Moonphase Heart Beat FC-335MC", "fc-335mc"],
  ["Frederique Constant FC-303/310X3P5 Silver", "fc-303310"],
  ["Frederique Constant FC-270X3P4 Persuasion", "fc-270x3p"],
  ["LONGINES HydroConquest L3.673.4 Automatic Chronograph Men's Watch 41mm", "l3.673.4"],
  ["Longines HydroConquest 42mm Green Dial Automatic Watch L37884066", "l3.788.4"],
  ["Vintage 1940s Longines Weems Second-Setting", undefined],
  ["Rare Vintage LONGINES Ultronic Chronograph ESA9210", undefined],
  ["Omega Seamaster 2255.80.00", "2255.80"],
  ["Frederique Constant FC303NB5B6", "fc-303nb5b6"],
  ["23mm Strap For Frederique Constant FC-303 Calfskin", undefined],
  ["Orient Star RK AV0B03B Automatic", "rk-av0b03b"],
  ["ORIENT STAR RK-AV0A02S F6F4 UAF0", "rk-av0a02s"],
  ["Oris 01 733 7707 4065-07 Divers Sixty-Five", "7707"],
  ["ORIS Divers Date 7562P 42.5mm Titanium", "7562"],
  ["TAG Heuer Carrera SAR2A80 Calibre 5", "sar2a80"],
  ["TAG Heuer Aquaracer WAY201A.BA0927", "way201a"],
  ["Tissot PRX T137.407.11.041.00 Powermatic 80", "t137.407.11.041.00"],
  ["Seiko 5 7S26-03V0 Automatic", "7s26-03v0"],
  ["Grand Seiko Model No. 9587 7010", "9587-7010"],
  ["Casio G-Shock GMW-B5000D-1", "gmw-b5000d"],
  ["RADO Golden Horse 633.3649.2", "633.3649"],
  ["Hamilton Khaki Field H69439411", "h69439411"],
  ["Longines HydroConquest L3.782.4.96.9", "l3.782.4"],
  ["Omega Seamaster 166.010 cal 565", "166.010"],
  ["Mid-1960s Omega with ETA-2824 WR-100M", undefined],
  ["Seiko 5 Sports SRPD75K1", "srpd75"],
  ["Seiko Presage Cocktail Time STAR BAR SRPK75J1 / SARY239", "srpk75"],
  ["BNIB Seiko Rotocall Digital 37mm (Ref. SMGG21P1)", "smgg21"],
  ["2000s Seiko 5 SNXJ89 7S26-0500 Datejust Style", "snxj89"],
  ["Bulova Accutron II Moonview 98B218 - 262 kHz", "98b218"],
  ["Bulova Deep Sea Chronograph 666 Feet Valjoux 7733", undefined],
  ["1972 Citizen Challenge Timer 4-900014 TA Cal. 8100A", "4-900014"],
  ["1974 Citizen 67-9038 Automatic Flyback", "67-9038"],
  ["Longines 5 Star Admiral 'Skin Diver' 501-1002", "501-1002"],
  ["Laco Mojave 42 RB | Ref 862109.RB", "862109"],
] as const) eq(title, refTokens(title)[0], want);
// Bare numbers name the watch for a few brands, and are never searched on their own.
for (const [title, want] of [
  ["Sinn 556 I RS on H-Link Bracelet", "556"],
  ["Sinn 756S Chronograph. Full Kit.", "756"],
  ["Sinn Pilot 104 WOS Limited Edition 104.0163 200pcs - $1999", "104.0163"],
  ["Sinn EZM 3 200m - $950 shipped", undefined],
  ["Nomos Club Campus 707.GB 36mm glassback", "707"],
  ["Squale 1521 Ocean Leather - $600", "1521"],
  ["Squale 1545GG.HTG Grey Rubber", "1545gg"],
  ["Squale Y1545 Automatic Diver 200m 40mm", "y1545"],
  ["Squale Corallo NOS 2008 Sky Blue", undefined],
  ["Raymond Weil Parsifal 2970 $900 REPOST", "2970"],
  ["Omega Constellation Ref 2782", "2782"],
  ["Omega Planet Ocean Cal. 2507 $2,595", undefined],
  ["Omega Seamaster asking 2495", undefined],
  ["Gruen 556 Curvex", undefined],
] as const) eq(title, refFromText(title), want);
eq("bare numbers are left out of ask searches", refTokens("Sinn 556 I RS"), []);
const sinn = { "ref:556": addSales(undefined, "ref:556", "Sinn 556", "ebay", [{ price: 900 }, { price: 1000 }, { price: 1100 }])! };
eq("a bare number is only used for its own brand, not a price", [{ brand: "Sinn", title: "Sinn 556i RS Full Kit" }, { brand: "Gruen", title: "Gruen Curvex 556" }, { brand: "Sinn", title: "Sinn 856 UTC $556" }].map((d) => findComp({ ...d, model: "" }, sinn)?.key), ["ref:556", undefined, undefined]);
eq("tidying keeps bare numbers", condense(sinn), { comps: sinn, removed: [] });
const named = addSales(undefined, "model:squale-y1545", "Squale Y1545", "ebay", [{ price: 700 }])!;
eq("a price saved by name moves to its reference", condense({ [named.key]: named }), { comps: { "ref:y1545": { ...named, key: "ref:y1545" } }, removed: ["model:squale-y1545"] });
eq("many at once places bare numbers", parseManyWatches("Sinn 556 I Automatic $900\nSinn 556 A Automatic $1,000").groups.map((g) => [g.label, g.rows.length]), [["Sinn 556", 2]]);
eq("a deal finds its price however the reference is typed", findComp({ brand: "Orient", model: "", title: "Orient Star RK AV0B03B Skeleton" }, { "ref:rk-av0b03b": { key: "ref:rk-av0b03b", label: "Orient Star RK-AV0B03B" } as SavedComp })?.key, "ref:rk-av0b03b");
eq("search without a reference names the model", ["Farer Oxley GMT Automatic Watch (Limited Edition)", "RADO Golden Horse Automatic 30 Jewels Date Men's Watch"].map((title) => queryForDeal({ brand: title.split(" ")[0], model: "", title })), ["Farer Oxley GMT", "Rado Golden Horse"]);
const dealer = parseManyWatches(row("Frederique Constant Men's Automatic Black Watch 40MM FC-303NB5B6", "588.32", "0.00", 6, "Dec 10, 2026"));
const usedPage = (chips: string) => `Skip to main content\nCondition filter (2 selected)\nFilter Applied\n\n${chips}\n\nSoldActive\nAvg sold price\n${row("LONGINES HydroConquest L3.673.4 Automatic 41mm", "704.65", "40.00", 4, "Dec 27, 2026")}`;
eq("unless the page was filtered to used", [usedPage("Used\n\n\nGood"), usedPage("New\n\n\nUsed"), `${usedPage("New")}\n${usedPage("Used")}`].map((t) => parseManyWatches(t).groups[0].rows.some((r) => r.include)), [true, false, false]);
const saved = (key: string, label: string, sales: { price: number; soldDate?: string }[]) => [key, { key, label, ...summarize(sales)!, savedAt: now, venues: { ebay: { savedAt: now, sales } } } as SavedComp] as const;
const tidy = condense(Object.fromEntries([
  saved("ref:fc-303310x3p4", "Frederique Constant FC-303310X3P4", [{ price: 600, soldDate: "2026-12-01" }, { price: 700, soldDate: "2026-12-02" }]),
  saved("ref:fc-303310", "Frederique Constant FC-303310", [{ price: 600, soldDate: "2026-12-01" }, { price: 800, soldDate: "2026-12-03" }]),
  saved("ref:1950s", "Longines 1950S", [{ price: 800 }]),
  saved("ref:91450", "Tudor 91450", [{ price: 1400 }, { price: 1400 }]),
  saved("model:farer-oxley-gmt", "Farer Oxley GMT", [{ price: 500 }]),
]));
eq("one entry per watch, same sale once, junk dropped", [Object.values(tidy.comps).map((c) => [c.label, c.n, c.median]).sort(), tidy.removed.sort()], [[["Farer Oxley GMT", 1, 500], ["Frederique Constant FC-303310", 3, 700], ["Tudor 91450", 2, 1400]], ["ref:1950s", "ref:fc-303310x3p4"]]);
eq("tidying twice changes nothing", condense(tidy.comps), { comps: tidy.comps, removed: [] });
eq("a listing that sold many is new stock", [dealer.groups[0].key, dealer.groups[0].rows[0].include, onlyNewWatches(dealer.groups[0].rows)], ["ref:fc-303nb5b6", false, true]);

const proof = (...sales: { price: number; qty?: number }[]) => provenPrice(addSales(undefined, "ref:x", "Omega X", "ebay", sales)!, "chrono24")?.median ?? null;
eq("one listing that sold twice, or three times, proves no profit", [proof({ price: 4583, qty: 2 }), proof({ price: 4583, qty: 3 }), proof({ price: 2140 }, { price: 2350 }), proof({ price: 2140 }, { price: 2251 }, { price: 2350 })], [null, null, null, 2251]);
eq("four sales from two listings prove nothing either", proof({ price: 3523, qty: 2 }, { price: 3450, qty: 2 }), null);

const nd = (title: string, price: number, estimatedNetProfit: number) => ({ brand: title.split(" ")[0], model: "", title, price, estimatedNetProfit });
const old = (key: string, label: string, prices: number[], at: number, soldDate?: string) => addSales(undefined, key, label, "ebay", prices.map((price) => ({ price, soldDate })), at)!;
const NOW = Date.parse("2027-01-01T18:00:00Z");
const DAYS = 86_400_000;
const usual = [1400, 1410, 1420, 1430, 1440];
const due = (...a: Parameters<typeof lookups>) => lookups(...a).filter((w) => w.state !== "ok");
const next = pack(due([
  nd("Oris Big Crown 7551", 900, 50), nd("Oris Pointer Date 7461", 800, 40), nd("Orient Star RK-AV0B03B", 600, 300), nd("Orient Star RK AV0B03B Skeleton", 700, 200),
  nd("Omega Seamaster 2511.31.00", 1600, 100), nd("Tudor 91450", 1300, 90), nd("Rolex 16610", 8000, 900), nd("Seiko blue dial", 100, 500), nd("Rado 633.3649", 500, 10),
], [], { "ref:91450": old("ref:91450", "Tudor 91450", usual, NOW, "2026-12-20") }, { "ref:633.3649": NOW - DAYS }, NOW));
eq("lookups: saved, dear, unnamed and tried watches left out, numbers kept with their brand", next.map((s) => s.query), ["(RK-AV0B03B OR 2511.31.00)", "Oris (7551 OR 7461)"]);
eq("lookups: two deals on one watch", next[0].watches.map((w) => [w.deals, w.from, w.best]), [[2, 600, 300], [1, 1600, 100]]);
eq("one saved sale still needs a lookup", pack(due([nd("Tudor 91450", 1300, 90)], [], { "ref:91450": old("ref:91450", "Tudor 91450", [1400], NOW, "2026-12-20") }, {}, NOW)).map((s) => [s.query, s.days]), [["Tudor 91450", 365]]);
const plan = lookups([nd("Tudor 91450", 1300, 0), nd("Seiko SPB143", 800, 0), nd("Omega 2561.80", 1500, 0), nd("Tudor 79950", 1900, 0), nd("Omega 2551.80", 1500, 0), nd("Omega 2531.80", 1500, 0), nd("Omega 2221.80", 1500, 0)], [], {
  "ref:91450": old("ref:91450", "Tudor 91450", [1400, 1500], NOW, "2026-12-20"), "ref:spb143": old("ref:spb143", "Seiko SPB143", [410, 420, 430, 440, 450], NOW, "2026-12-20"),
  "ref:2561.80": old("ref:2561.80", "Omega 2561.80", usual, NOW - 70 * DAYS, "2026-10-20"), "ref:79950": old("ref:79950", "Tudor 79950", usual, NOW - 10 * DAYS, "2026-12-20"),
  "ref:2551.80": old("ref:2551.80", "Omega 2551.80", usual, NOW), "ref:2531.80": old("ref:2531.80", "Omega 2531.80", usual, NOW, "2026-09-01"),
  "ref:2221.80": old("ref:2221.80", "Omega 2221.80", usual, NOW - 40 * DAYS, "2026-11-20"), "ref:91550": old("ref:91550", "Tudor 91550", [900], NOW),
}, {}, NOW);
eq("what each saved price needs, and how far back to look", plan.map((w) => [w.label, w.state, w.why, w.days]).sort(), [
  ["Omega 2221.80", "update", "Checked 40 days ago", 90], ["Omega 2531.80", "update", "No saved sale in the last 122 days", 180], ["Omega 2551.80", "update", "The saved sales have no dates", 365],
  ["Omega 2561.80", "update", "Checked 70 days ago", 90], ["Seiko SPB143", "more", "Sales under $400 are missing", 365], ["Tudor 79950", "ok", "5 sales saved", 90], ["Tudor 91450", "more", "Only 2 sales saved", 365],
]);
const later = (w: ReturnType<typeof lookups>[number]) => Math.round((w.dueAt - NOW) / DAYS);
eq("a good price is due 30 days after the last check", plan.filter((w) => w.state === "ok").map(later), [20]);
eq("looked up with no sales: back two weeks after", lookups([nd("Rado 633.3649", 500, 10)], [], {}, { "ref:633.3649": NOW - 4 * DAYS }, NOW).map((w) => [w.state, w.why, later(w)]), [["ok", "No sales found", 10]]);
eq("looked up longer ago: due again", due([nd("Rado 633.3649", 500, 10)], [], {}, { "ref:633.3649": NOW - 15 * DAYS }, NOW).length, 1);
eq("deals and Japan auctions take turns, and both count for one watch", due([nd("Omega 2511.31.00", 1600, 100), nd("Tudor 79160", 1900, 400)], [
  { key: "ref:a13356", label: "Breitling A13356", endsAt: NOW + 9 * 3_600_000, lots: 4 }, { key: "ref:2511.31", label: "Omega Seamaster 2511.31", endsAt: NOW + 5 * DAYS }, { key: "ref:79180", label: "Tudor 79180", endsAt: NOW - 1 },
], {}, {}, NOW).map((w) => [w.label, w.deals, w.lots]), [["Tudor 79160", 1, 0], ["Breitling A13356", 0, 4], ["Omega 2511.31", 1, 1]]);
eq("lookups: a movement or a price isn't a watch", lookups([nd("Pagani chronograph ST1903", 300, 0), nd("Diver $600.00 SW200", 600, 0)], [], {}), []);
eq("lookups stay short enough to search", pack(lookups(Array.from({ length: 30 }, (_, i) => nd(`Omega 2511.${10 + i}`, 900, i)), [], {})).every((s) => s.watches.length <= 7 && s.query.length <= 95), true);
const undated = old("ref:2551.80", "Omega 2551.80", [1500, 1600], NOW);
eq("a dated page replaces sales saved without dates", addSales(undated, "ref:2551.80", "Omega 2551.80", "ebay", usual.map((price) => ({ price, soldDate: "2026-12-20" })), NOW)!.n, 5);
eq("a few dated sales join them", addSales(undated, "ref:2551.80", "Omega 2551.80", "ebay", [{ price: 1700, soldDate: "2026-12-20" }], NOW)!.n, 3);

// A copied Chrono24 results page: price, shipping and country on their own lines, ads for other watches at the end.
const listing = (title: string, price: string, ship: string, country: string) => `${title}\n\nGo to slide 1\nPopular\n\nOmega Seamaster Aqua Terra\n\n${title}\n\n$${price}\n\n${ship}\n\n\n${country}\n\nCertified optional\n`;
const c24 = (rows: string[], total = rows.length, ref: string | null = "231.10.42.21.03.003") =>
  `Have you tried the Chrono24 app?\nto $2,200\n${total} listings including promoted listings \nSort by\n\nRelevance\n${rows.join("")}Our Recommendations for You\n\nNorqain\n\n$ 1,798\n\n+ $ 57 for shipping\n\n\nUS\n${ref ? `Reference number\t${ref}\n` : ""}`;
const AT = "ref:231.10.42.21.03.003";
const omegaPage = c24([
  listing("Full Set Polished", "3,400", "+ $126 for shipping", "JP"),
  listing("Blue Teak", "4,290", "Free shipping", "US"),
  listing("Box & Papers", "4,100", "+ $100 for shipping", "US"),
  listing("Bracelet only", "900", "Free shipping", "US"),
  listing("Warranty 2028", "4,632", "Plus shipping", "CA"),
  listing("Spectre", "4,150", "Free shipping", "US"),
], 71);
const read = readChrono24(omegaPage, AT, "Omega 231.10.42.21.03.003", 1000);
const chk = "check" in read ? read.check : null;
eq("chrono24: page is recognised", [isChrono24Page(omegaPage), isChrono24Page(real)], [true, false]);
eq("chrono24: US, overseas, parts and ads left out", chk, { key: AT, label: "Omega 231.10.42.21.03.003", at: 1000, usLow: 4150, usMedian: 4200, usN: 3, low: 3526, n: 5, unread: 66 });
eq("chrono24: another watch's page is refused", "problem" in readChrono24(omegaPage, "ref:79950", "Tudor 79950"), true);
const mixed = c24([listing("Tudor Ranger 79950 full set", "2,700", "Free shipping", "US"), listing("Tudor Black Bay 79030N", "1,900", "Free shipping", "US")], 2, null);
const ranger = readChrono24(mixed, "ref:79950", "Tudor 79950");
eq("chrono24: a mixed search keeps only this watch", "check" in ranger ? [ranger.check.usLow, ranger.check.n] : ranger, [2700, 1]);
const oris = readChrono24(c24([listing("Pointer Date", "850", "Free shipping", "US")], 1, "7551"), "ref:7551", "Oris 7551");
eq("chrono24: refs that need their brand", "check" in oris ? oris.check.usLow : oris, 850);
const gs = readChrono24(c24([listing("Spring Drive", "2,300", "Free shipping", "US")], 1, "SBGP005G"), "ref:sbgp005", "Grand Seiko SBGP005");
eq("chrono24: Grand Seiko's extra G", "check" in gs ? gs.check.usLow : gs, 2300);
const euros = readChrono24(omegaPage.replaceAll("$", "€"), AT, "Omega 231.10.42.21.03.003");
eq("chrono24: euros are refused", "problem" in euros && /USD/.test(euros.problem), true);
const rising = readChrono24(c24(["3,000", "3,100", "3,200", "3,300", "3,400", "3,500"].map((p) => listing("x", p, "Free shipping", "US")), 90), AT, "Omega 231.10.42.21.03.003");
eq("chrono24: cheapest first needs no second page", "check" in rising ? rising.check.unread : rising, 0);

const sold3 = addSales(undefined, AT, "Omega 231.10.42.21.03.003", "ebay", [{ price: 4500 }, { price: 4600 }, { price: 4700 }])!;
const once = addSales(undefined, AT, "Omega 231.10.42.21.03.003", "ebay", [{ price: 4583, qty: 2 }])!;
const resaleAt = (c: Parameters<typeof resaleFor>[0], k = chk ?? undefined, now = 2000) => resaleFor(c, k, DEFAULT_COSTS, now);
const dearer = resaleAt(sold3, { ...chk!, usLow: 5000 });
eq("resale: the cheapest US rival caps real sales", [resaleAt(sold3)?.price, resaleAt(sold3)?.capped], [4150, true]);
eq("resale: the Omega makes $45, not $450", profitAt(resaleAt(once)!.price, 3800, DEFAULT_COSTS), 45);
eq("resale: a dearer rival changes nothing", [dearer?.price, dearer?.capped], [4600, false]);
eq("resale: an old check is ignored", resaleAt(once, chk!, 1000 + 15 * 86_400_000), null);
eq("resale: nobody in the US sets no price", resaleAt(undefined, { ...chk!, usLow: undefined, usN: 0 }), null);
const asksLevel = (compBasis: string, compCount: number) => levelOf({ compBasis, compCount }, null, undefined);
eq("levels", [
  levelOf({}, resaleAt(sold3), chk!, 2000), levelOf({}, resaleAt(undefined), chk!, 2000), asksLevel("79950: sells ~$2565", 82), asksLevel("79950: sells ~$2565", 7),
  asksLevel("same model: sells ~$300", 20), asksLevel("your saved sales: sells ~$4583", 2), levelOf({}, null, undefined),
], ["proven", "likely", "likely", "rough", "rough", "rough", "rough"]);
eq("proven flips need real sales and your profit", [isProvenFlip(3000, resaleAt(sold3), DEFAULT_COSTS), isProvenFlip(3800, resaleAt(sold3), DEFAULT_COSTS), isProvenFlip(3000, resaleAt(undefined), DEFAULT_COSTS)], [true, false, false]);

// Posts with no model number, matched by name. Titles are real ones.
const hydro = { "ref:l3.779.4": { key: "ref:l3.779.4", label: "Longines L3.779.4", median: 2288 } as SavedComp, "ref:79030n": { key: "ref:79030n", label: "Tudor 79030N", median: 3384 } as SavedComp, "ref:l3.830.4": { key: "ref:l3.830.4", label: "Longines L3.830.4", median: 1300 } as SavedComp };
const byTitle = (title: string, price: number) => findComp({ brand: "", model: "", title, price }, hydro)?.key;
eq("name: one watch", [byTitle("Longines Hydroconquest 39mm Mint", 1850), byTitle("Longines HydroConquest 39mm Green $1,900 firm", 1900), byTitle("Tudor Black Bay 58 39mm", 2650), byTitle("Longines Conquest, 41mm black dial", 1000)], ["ref:l3.779.4", "ref:l3.779.4", "ref:79030n", "ref:l3.830.4"]);
eq("name: the ones added for Reddit alerts", ["Longines Flagship 40mm Blue Sunburst Dial", "Longines Flagship Heritage 40mm", "Longines HydroConquest 42mm - Green Dial", "Longines Spirit Pilot 39mm", "Longines Spirit Pilot Flyback 39.5mm", "Longines Master Collection Chronograph Moonphase 40mm", "Longines Master Collection Moonphase 40mm", "Tudor 1926 41mm Black Dial", "Tudor 1926 Luna 41mm", "Tudor Pelagos FXD Black"].map((t) => refByName(t, t.split(" ")[0])), ["l4.984.4", undefined, "l3.788.4", "l3.809.4", undefined, "l2.673.4", undefined, "91650", undefined, "25717n"]);
eq("name: straps, typos and older models are too cheap", [byTitle("Tudor Black Bay 58 Rubber New 11/2026, $4200", 200), byTitle("[WTS] Longines Hydroconquest 39mm/20mm Mesh bracelet", 300), byTitle("[USA] Longines HydroConquest 39mm $750", 750)], [undefined, undefined, undefined]);
eq("name: other versions", [byTitle("Tudor BB 58 Coke Brand New Full set 2026", 4900), byTitle("Tudor Black Bay 58 Burgundy", 3900), byTitle("Longines Hydroconquest Commonwealth Games, 39mm", 2800), byTitle("Longines Conquest VHP 41mm", 1000), byTitle("Longines Hydroconquest 41mm", 1000)], [undefined, undefined, undefined, undefined, undefined]);
eq("name: several watches, or a copy", [byTitle("Tudor Black Bay 58 2026 & Longines Hydroconquest 39mm Black", 3000), byTitle("Longines Hydroconquest 39mm & Conquest 41mm", 2000), byTitle("San Martin Tudor Black Bay 58 homage", 2900), byTitle("discontinued BNIB 39mm FC Highlife and Longines 36mm Hydroconquest", 1890)], [undefined, undefined, undefined, undefined]);
eq("name: a number in the title always wins", byTitle("Longines Hydroconquest 39mm Blue Dial L3.641.4.96.6", 1950), undefined);
eq("name: marked as matched by name", ["Longines Hydroconquest 39mm Mint", "Longines Hydroconquest 39mm L3.779.4.96.6"].map((title) => matchedByName({ brand: "", model: "", title }, { key: "ref:l3.779.4" })), [true, false]);
eq("name: the sold search uses the number", queryForDeal({ brand: "Longines", model: "", title: "Longines Hydroconquest 39mm Mint" }), "Longines L3.779.4");
eq("name: likely, never proven", levelOf({}, { ...resaleAt(sold3)!, byName: true }, undefined), "likely");
eq("a post without a price moves once you save one", [tabForUnpriced(3000, null, DEFAULT_COSTS), tabForUnpriced(3000, resaleAt(sold3), DEFAULT_COSTS), tabForUnpriced(4500, resaleAt(sold3), DEFAULT_COSTS)], ["unpriced", "flips", null]);

if (fails.length) {
  console.error(fails.join("\n"));
  process.exit(1);
}
console.log(`comps: ${ran} checks passed`);
const kept = r.filter((c) => c.include);
const k = summarize(kept)!;
console.log("Tudor 91450:", k, "max pay", maxPay(k.median, DEFAULT_COSTS));
