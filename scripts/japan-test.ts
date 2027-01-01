// Checks how Yahoo Japan auctions are matched and priced. Run: npm run test:japan
import { buyeeUrl, cautious, landed, maxBid, toLot, yahooUrl, type RawLot } from "../lib/japan.ts";
import { DEFAULT_COSTS, profitAt } from "../lib/comps/maxPay.ts";
import type { SavedComp } from "../lib/comps/types.ts";

let ran = 0;
const fails: string[] = [];
const eq = (name: string, got: unknown, want: unknown) => {
  ran++;
  if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

const NOW = Date.parse("2027-01-01T18:00:00Z");
const comp = (key: string, label: string, sales: [number, string][]): SavedComp => ({
  key, label, median: 0, low: 0, high: 0, n: sales.length, savedAt: NOW,
  venues: { ebay: { savedAt: NOW, sales: sales.map(([price, soldDate]) => ({ price, soldDate })) } },
});
const old = (...p: number[]) => p.map((x): [number, string] => [x, "2026-08-01"]);
const recent = (...p: number[]) => p.map((x): [number, string] => [x, "2026-12-10"]);
const comps = Object.fromEntries([
  comp("ref:3511.80", "Omega 3511.80", [...recent(1500, 1678, 2050, 2450, 3400), ...old(2300, 2300)]),
  comp("ref:3513.50", "Omega 3513.50", recent(1700, 1800, 2000, 2100, 2200)),
  comp("ref:2511.81", "Omega 2511.81", old(985, 1000, 1155, 1200)),
  comp("ref:79950", "Tudor 79950", recent(2400, 2425, 2550, 2600, 2800)),
  comp("ref:79360n", "Tudor 79360N", recent(3600, 3700, 4000, 4100, 4200)),
  comp("ref:79090", "Tudor 79090", old(1550, 1550, 1605, 1700)),
  comp("ref:9f62-0ab0", "Grand Seiko 9F62-0AB0", old(1100, 1157, 1295, 1400)),
  comp("ref:sbdx017", "Seiko SBDX017", old(2000, 2100, 2200, 2300)),
  comp("ref:6139-6002", "Seiko 6139-6002", old(500, 555, 710, 800)),
  comp("ref:cv2013", "TAG Heuer CV2013", old(1375, 1500)),
].map((c) => [c.key, c]));

const lot = (title: string, more: Partial<RawLot> = {}) => toLot({ auctionId: "n1", title, price: 50_000, bidCount: 3, buyNowPrice: null, endTime: "2027-01-04T23:01:00+09:00", seller: { goodRating: "99.7%" }, ...more }, comps, NOW);

const speedy = lot("★極美品 OMEGA Ω オメガ スピードマスター ネイビー 3511.8000 デイト 箱・保証書付");
eq("matches a reference with two extra zeros", speedy?.key, "ref:3511.80");
eq("name in English", [speedy?.label, lot("オメガ 3513.50 自動巻き")?.label], ["Omega Speedmaster 3511.80", "Omega 3513.50"]);
eq("end time is read as Japan time", speedy && new Date(speedy.endsAt).toISOString(), "2027-01-04T14:01:00.000Z");
eq("box, papers and seller rating", [speedy?.tags, speedy?.sellerPct], [["papers", "box"], 99.7]);
eq("full-width characters", lot("オメガ　スピードマスター　３５１３．５０　自動巻き")?.key, "ref:3513.50");
eq("not running is marked", lot("ジャンク 不動 オメガ スピードマスター 3513.50 部品取り")?.tags, ["broken"]);
eq("case number: check the version", lot("【グランドセイコー】 9F62-0AB0 9Fクォーツ ブラック文字盤")?.tags, ["version"]);
eq("old Tudor Submariner: often faked", lot("TUDOR チュードル サブマリーナ 79090 メンズ腕時計")?.tags, ["faked"]);

// Real titles that are not a watch to buy.
for (const t of [
  "TUDOR CUSTOM Black Bay Chrono M79360N Pink dial OH済 歩度良好！！",
  "OMEGA オメガ シーマスター 120M 2511.81 純正BOX 内箱 外箱 クッション ギャランティーカード 説明書 付属品セット",
  "OMEGAシーマスター120m クロノメーター 2511.81 ギャランティカード 国際保証書",
  "R02X011J0 SEIKO プロスペックス マリンマスター 20mm 純正ウレタンバンド ブラック SBDX017用 ネコポス送料無料",
  "新品未使用 ステンレスバンド ベルト SEIKO スピードタイマー 6139-6000, 6139-6002, 6139-6005",
  "オメガ 3513.50 純正ブレスのみ",
  "中古 メンズ TUDOR RANGER チューダー Ranger レンジャー ヴィンテージ 送料無料",
  "ノーブランド 腕時計 3513.50",
]) eq(`skipped: ${t}`, lot(t), null);
eq("bracelet included is still a watch", lot("オメガ スピードマスター 3513.50 純正ブレス付 メンズ腕時計")?.key, "ref:3513.50");
eq("too few sales", lot("タグホイヤー カレラ CV2013 自動巻き"), null);
eq("ended", lot("オメガ 3511.80 腕時計", { endTime: "2027-01-01T10:00:00+09:00" }), null);
eq("buy now far too cheap is a part", lot("オメガ 3513.50 自動巻き", { price: 8_000, isFixedPrice: true }), null);
eq("auction at ¥1 stays", lot("オメガ 3513.50 自動巻き", { price: 1 })?.yen, 1);
eq("fixed price", lot("オメガ 3513.50 自動巻き", { price: 180_000, buyNowPrice: 180_000 })?.fixed, true);
eq("auction with a buy now price", lot("オメガ 3513.50 自動巻き", { buyNowPrice: 180_000 })?.buyNowYen, 180_000);

eq("recent sales are used when there are 5", cautious(comps["ref:3511.80"], NOW), { price: 1678, typical: 2050, n: 5, recent: true });
eq("else every sale", cautious(comps["ref:2511.81"], NOW), { price: 985, typical: 1078, n: 4, recent: false });

eq("delivered cost", landed(100_000, 160), Math.round(625 * 1.125 + 65));
eq("clearance fee over ¥200,000", landed(200_001, 160) - landed(200_000, 160), 17);
for (const [resale, rate] of [[900, 160], [1678, 162.6], [1900, 150], [2600, 162.6], [4000, 110]]) {
  const bid = maxBid(resale, rate, DEFAULT_COSTS);
  const left = profitAt(resale, landed(bid, rate), DEFAULT_COSTS);
  eq(`max bid keeps the profit at $${resale}`, left >= DEFAULT_COSTS.profit - 1 && left < DEFAULT_COSTS.profit + 35, true);
}
eq("max bid is never below zero", maxBid(100, 160, DEFAULT_COSTS), 0);
eq("links", [yahooUrl("n1"), yahooUrl("z1"), buyeeUrl("n1"), buyeeUrl("z1")], [
  "https://auctions.yahoo.co.jp/jp/auction/n1", "https://paypayfleamarket.yahoo.co.jp/item/z1", "https://buyee.jp/item/jdirectitems/auction/n1", null,
]);

console.log(fails.length ? `FAILED ${fails.length} of ${ran}\n${fails.join("\n")}` : `all ${ran} passed`);
process.exit(fails.length ? 1 : 0);
