// Which listings count as the same watch when a title has no usable reference.
// Guards the bug where a $475 TAG Heuer 2000 was priced against every blue TAG ("2000" was read as a year).
// Run: npx tsx scripts/same-model-test.ts   (exits non-zero on failure)
import { excludedListing, mixedPrices, modelWords, sameModel, unlikeCondition } from "../lib/watchrecon";

const fails: string[] = [];
let ran = 0;
const eq = (what: string, got: unknown, want: unknown) => {
  ran++;
  if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

const USED = "2024 Tudor Ranger 79950 Full Set";
for (const [other, want] of [
  ["2026 BRAND NEW Tudor Ranger 39mm 79950 $2,999", true],
  ["New 2026 Tudor Ranger Black Stickered 79950", true],
  ["Tudor Ranger 79950 BNIB", true],
  ["[WTS] Tudor Ranger 79950 - New Price", false],
  ["New price! Tudor Ranger 79950", false],
  ["Tudor Ranger 79950 like new", false],
] as const) eq(`new vs used: ${other}`, unlikeCondition(USED, other), want);
eq("a new watch compares with new ones", unlikeCondition("Tudor Ranger 79950 BNIB", "Tudor Ranger 79950 unworn"), false);
for (const [title, want] of [["MOD Seiko MOD - spb143 - $250", true], ["Seiko SPB143 full kit", false], ["Hamilton Khaki Field Mechanical", false]] as const) eq(`modded: ${title}`, excludedListing("reddit", title), want);

const TAG = "TAG Heuer 2000 Automatic Blue Dial 200m Diver Date Steel Watch w/ Extra Links";
for (const [title, want] of [
  [TAG, ["2000"]],
  ["TAG Heuer Watch 43mm Chronograph Dive 300m Water Resistant", []],
  ["Oris Divers Date 45 mm Mechanical Automatic Silver Dive Watch", []],
  ["OMEGA CONSTELLATION 34MM STAINLESS STEEL SILVER DIAL", []],
  ["MAURICE LACROIX Aikon Tide Orange Watch", ["aikon", "tide"]],
  ["Oris Big Crown Pointer Date 7550 automatic watch 1998", ["big", "crown", "pointer"]],
  ["***REDUCED*** Traska Commuter 36 Date | Mint Green | $455 Shipped CONUS...Full Kit", ["commuter"]],
  ["Christopher Ward C63 Sealander 36mm", ["c63", "sealander"]],
  ["Lorier Neptune Series IV", ["neptune"]],
  ["Longines Spirit 40mm", []],
  ["Longines Spirit Zulu Time 39mm GMT", ["spirit", "zulu", "time"]],
  ["REDUCED - Seiko 6139-8000 Speedtimer Proof/Proof", []],
  ["Sinn 556i RS Full Kit - Card Dated Sept 2022", ["556i", "rs"]],
  ["Baume & Mercier Riviera Ref 65605 Automatic 43mm", []],
] as const) eq(title, modelWords(title).model, want);

for (const [title, other, want] of [
  [TAG, "TAG Heuer Professional 2000 Series Blue Dial SS 38mm", true],
  [TAG, "TAG Heuer Aquaracer 300m Blue Dial Automatic", false],
  [TAG, "Tag Heuer 2000 Series Automatic Chronograph", false],
  ["Maurice Lacroix Aikon Tide Orange", "Maurice Lacroix Aikon Automatic 42mm", false],
  ["Doxa Sub 300T Sharkhunter", "Doxa SUB 300T Sharkhunter Clive Cussler Limited Edition", false],
  ["Omega Swatch Snoopy Moonswatch Brand New", "Omega x Swatch MoonSwatch Mission to the Moonphase Black Snoopy", true],
  ["Junghans Max Bill 34mm Hand Wind", "Junghans Max Bill Automatic 38mm", false],
] as const) eq(`${title} / ${other}`, sameModel(title, other), want);

eq("one watch", mixedPrices([400, 425, 450, 500, 560]), false);
eq("many watches", mixedPrices([400, 600, 1500, 2400, 3000]), true);

eq("a spare crystal", excludedListing("ebay", "Seiko LM Special Cut Glass 5216-6020 Unused 187 Watch"), true);
eq("a watch with a cut glass crystal", excludedListing("ebay", "Seiko Lord Matic Special 5216-6020 Cut Glass Automatic"), false);

if (fails.length) {
  console.error(fails.join("\n"));
  process.exit(1);
}
console.log(`same model: ${ran} checks passed`);
