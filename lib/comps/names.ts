/**
 * Model names that mean one reference, for posts that leave the number out ("HydroConquest 39mm").
 *
 * A name is listed only when posts giving both the name and a number agreed at least 9 times in 10,
 * over at least 4 posts (a year of WatchRecon titles, checked 2026-12-30). Left out because the name covers several
 * watches: Aquis 41.5/43.5, Pointer Date, Divers 65 40mm, HydroConquest 41/43, Murph, Khaki Field, Willard,
 * 62MAS, Speedmaster Reduced, Black Bay 41, Black Bay Bronze, Black Bay Chrono, Tudor 1926 36/39.
 * Flagship 40mm is the exception: few posts give its number, but longines.com lists every 40mm one as L4.984.
 */
interface Name {
  brand: string;
  ref: string;
  /** Every one of these must be in the title. */
  has: RegExp[];
  /** Another version of the same name, worth a different price. */
  not?: RegExp;
}

const BB = "(?:black ?bay|bb)";
const TWO_TONE = "s&g|gold|two.?tone|diamond";

const NAMES: Name[] = [
  { brand: "Tudor", ref: "79030n", has: [/\b(?:black ?bay|bb) ?58\b/i], not: /gmt|coke|bronze|925|silver|18k|gold|burgundy|\bred\b|navy|blue|green|taupe|jubilee|5.?link|metas|master chron|7939/i },
  { brand: "Tudor", ref: "79030b", has: [/\b(?:black ?bay|bb) ?58\b/i, /navy|blue/i], not: /gmt|coke|bronze|925|silver|18k|burgundy|\bred\b|green|jubilee|5.?link|metas|master chron|7939/i },
  { brand: "Tudor", ref: "79000n", has: [/\b(?:black ?bay|bb) ?54\b/i], not: /blue|lagoon|gold/i },
  { brand: "Tudor", ref: "79950", has: [/\branger\b/i], not: /heritage|\b(?:34|36|41) ?mm|vintage|9050|dune|beige|oyster|ranger ii|\b19[67]\d|pelagos|prince|ranger dial|black ?bay|\bbb/i },
  { brand: "Tudor", ref: "25407n", has: [/\bpelagos 39/i] },
  { brand: "Tudor", ref: "25600tb", has: [/\bpelagos\b/i, /\b42/, /blue/i], not: /\b39|lhd|fxd?\b|ultra|alinghi|red ?bull/i },
  { brand: "Tudor", ref: "25707b", has: [/\bfxd\b/i, /blue|navy/i], not: /black|gmt|chrono|alinghi|red ?bull/i },
  { brand: "Tudor", ref: "25717n", has: [/\bfxd\b/i, /black/i], not: /blue|navy|gmt|chrono|alinghi|red ?bull/i },
  { brand: "Tudor", ref: "91650", has: [/\b1926\b/, /\b41/], not: new RegExp(`luna|moon|${TWO_TONE}`, "i") },
  { brand: "Tudor", ref: "79470", has: [/\b(?:black ?bay|bb) pro\b/i], not: /opaline|white/i },
  { brand: "Tudor", ref: "79830rb", has: [new RegExp(`\\b${BB}\\b.*\\bgmt\\b`, "i")], not: /58|\bpro\b|coke|opaline|white|root ?beer|s&g|two.?tone|gold/i },
  { brand: "Tudor", ref: "79500", has: [new RegExp(`\\b${BB} 36`, "i")], not: new RegExp(TWO_TONE, "i") },
  { brand: "Tudor", ref: "28600", has: [/\broyal\b/i, /\b41/], not: new RegExp(`oyster|${TWO_TONE}`, "i") },
  { brand: "Tudor", ref: "12700", has: [/\bstyle\b/i, /\b41/], not: new RegExp(TWO_TONE, "i") },
  { brand: "Tudor", ref: "56000", has: [/\bglamour\b/i, /day.?date|date.?day|date ?\+ ?day/i], not: new RegExp(TWO_TONE, "i") },
  { brand: "Longines", ref: "l3.779.4", has: [/\bhydro ?conquest\b/i, /\b39/], not: /commonwealth|goodwill|quartz|chrono|gmt/i },
  { brand: "Longines", ref: "l3.790.4", has: [/\bhydro ?conquest\b/i, /\bgmt\b/i], not: /\b43|mesh|two.?tone|gold/i },
  { brand: "Longines", ref: "l3.812.4", has: [/\bzulu\b/i, /\b42/], not: /1925|titanium|gold/i },
  { brand: "Longines", ref: "l3.802.4", has: [/\bzulu\b/i, /\b39/], not: /1925|titanium|gold/i },
  { brand: "Longines", ref: "l3.810.4", has: [/\bspirit\b/i, /\b40/], not: /zulu|titanium|chrono|fly|pilot|prestige/i },
  { brand: "Longines", ref: "l3.410.4", has: [/\bspirit\b/i, /\b37/], not: /zulu|titanium|chrono|fly|pilot|prestige/i },
  { brand: "Longines", ref: "l3.764.4", has: [/\blegend diver\b/i, /\b39/], not: /bronze/i },
  { brand: "Longines", ref: "l3.830.4", has: [/\bconquest\b/i, /\b41/], not: /hydro|gmt|chrono|heritage|v\.?h\.?p|quartz|gold|two.?tone/i },
  { brand: "Longines", ref: "l2.816.4", has: [/\bbig ?eye\b/i], not: /titanium/i },
  { brand: "Longines", ref: "l3.788.4", has: [/\bhydro ?conquest\b/i, /\b42/], not: /commonwealth|goodwill|quartz|chrono|gmt|gold|two.?tone/i },
  { brand: "Longines", ref: "l3.809.4", has: [/\bspirit pilot\b/i, /\b39(?![.,]5)/], not: /flyback|chrono|titanium|gold/i },
  { brand: "Longines", ref: "l2.673.4", has: [/\bmaster\b/i, /\bmoon ?phase\b/i, /chrono|triple|calendar/i, /\b40/], not: /gold|two.?tone/i },
  { brand: "Longines", ref: "l4.984.4", has: [/\bflagship\b/i, /\b40 ?mm/i], not: /heritage|chrono|quartz|vintage|gold|two.?tone/i },
  { brand: "Oris", ref: "7769", has: [/\baquis\b/i, /\bcal(?:iber|ibre)?\.? ?400\b/i, /\b41[.,]?5/], not: /gmt|gold|bronze|chrono/i },
];

/** Copies, and talk about some other watch: "BB58 homage", "will trade for a Black Bay 58". */
const OTHER_WATCH = /\b(?:homage|replica|mod(?:ded)?|fits?|compatible|lot of|(?:trade|trades|looking|made) for|for tudor)\b/i;

/** The reference a title's model name stands for, or nothing when it fits none, or more than one. */
export function refByName(title: string, brand: string): string | undefined {
  // Two case sizes are two watches: "39mm FC Highlife and Longines 36mm Legend Diver".
  const sizes = new Set(title.match(/\b(?:3[4-9]|4[0-6])(?= ?mm\b)/gi));
  if (sizes.size > 1 || OTHER_WATCH.test(title)) return undefined;
  const refs = NAMES.filter((n) => n.brand === brand && n.has.every((re) => re.test(title)) && !n.not?.test(title)).map((n) => n.ref);
  return refs.length === 1 ? refs[0] : undefined;
}
