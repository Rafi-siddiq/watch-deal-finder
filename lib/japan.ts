import type { SavedComp } from "./comps/types";
import { findComp, matchedByName, refFromText } from "./comps/key.ts";
import type { ResaleCosts } from "./comps/maxPay.ts";

/**
 * Yahoo Japan auctions, matched to your saved sold prices. Shared by the scanner and the Japan
 * page, so nothing here touches Redis. Only facts are kept: no photos, listing text or seller names.
 */
export interface JapanLot {
  id: string;
  /** The saved sold price it matched, e.g. "ref:3511.80". */
  key: string;
  /** That watch's name in English, e.g. "Omega Speedmaster 3511.80". */
  label: string;
  /** What you pay the seller, with any tax included. */
  yen: number;
  bids: number;
  /** A shop that adds 10% tax to the bid you enter. */
  tax?: boolean;
  /** Sold at this price right away, with no bidding. */
  fixed?: boolean;
  /** Price to end an auction early, when the seller set one. */
  buyNowYen?: number;
  endsAt: number;
  /** The seller's good-feedback percentage. */
  sellerPct?: number;
  tags: JapanTag[];
}

export type JapanTag = "broken" | "papers" | "box" | "serviced" | "ladies" | "gold" | "version" | "faked";
export const TAG_LABEL: Record<JapanTag, string> = {
  broken: "Has a fault or wasn't tested",
  papers: "Papers",
  box: "Box",
  serviced: "Seller says serviced",
  ladies: "Ladies or mid-size",
  gold: "Gold or two-tone",
  version: "Check the version",
  faked: "Often faked, so verify it first",
};

/** A watch in several Japan auctions that still needs a sold price. */
export interface JapanWanted {
  key: string;
  label: string;
  lots: number;
  /** When the first of them ends, Unix ms. */
  endsAt: number;
}

export interface JapanList {
  checkedAt: number;
  /** Yen per US dollar when checked. */
  rate: number;
  lots: JapanLot[];
  /** Missing on lists saved before January 2027. */
  wanted?: JapanWanted[];
}

/** The fields read from a Yahoo search result. */
export interface RawLot {
  auctionId?: string;
  title?: string;
  price?: number | null;
  bidCount?: number | null;
  buyNowPrice?: number | null;
  /** 1 when a shop adds 10% tax. Prices in search results already include it. */
  taxFlag?: number | null;
  isFixedPrice?: boolean;
  isFleamarketItem?: boolean;
  endTime?: string | null;
  seller?: { goodRating?: string } | null;
}

/** Brand names as Japanese sellers write them, most specific first. */
const BRANDS: [string, RegExp][] = [
  ["Grand Seiko", /グランド\s?セイコー|grand\s?seiko/i],
  ["King Seiko", /キング\s?セイコー|king\s?seiko/i],
  ["Seiko", /セイコー|seiko/i],
  ["Omega", /オメガ|omega/i],
  ["Tudor", /チュードル|チューダー|tudor/i],
  ["TAG Heuer", /タグ[・\s]?ホイヤー|tag\s?heuer/i],
  ["Longines", /ロンジン|longines/i],
  ["Hamilton", /ハミルトン|hamilton/i],
  ["Oris", /オリス|\boris\b/i],
  ["Breitling", /ブライトリング|breitling/i],
  ["Sinn", /ジン(?!グ)|\bsinn\b/i],
  ["Citizen", /シチズン|citizen/i],
  ["Tissot", /ティソ|tissot/i],
  ["Rado", /ラドー|\brado\b/i],
  ["Mido", /ミドー|\bmido\b/i],
  ["Nomos", /ノモス|nomos/i],
  ["IWC", /\biwc\b/i],
  ["Cartier", /カルティエ|cartier/i],
  ["Zenith", /ゼニス|zenith/i],
  ["Rolex", /ロレックス|rolex/i],
  ["Frederique Constant", /フレデリック|frederique/i],
  ["Baume & Mercier", /ボーム|baume/i],
  ["Maurice Lacroix", /モーリス|maurice lacroix/i],
  ["Junghans", /ユンハンス|junghans/i],
];

/** Model names as Japanese sellers write them, so a lot reads "Omega Speedmaster 3513.30". */
const MODELS: [string, RegExp][] = [
  ["Speedmaster", /スピードマスター/], ["Aqua Terra", /アクアテラ/], ["Seamaster", /シーマスター/], ["Constellation", /コンステレーション/], ["De Ville", /デ・?ビル/],
  ["Black Bay", /ブラックベイ/], ["Submariner", /サブマリーナ/], ["Chrono Time", /クロノタイム/], ["Prince Date", /プリンスデイト/], ["Prince Oysterdate", /プリンスオイスターデイト/],
  ["Carrera", /カレラ/], ["Monaco", /モナコ/], ["Aquaracer", /アクアレーサー/], ["Formula 1", /フォーミュラ\s?(?:1|ワン)/], ["Link", /リンク/],
  ["Conquest", /コンクエスト/], ["Master Collection", /マスターコレクション/], ["Legend Diver", /レジェンドダイバー/],
  ["Aquis", /アクイス/], ["Big Crown", /ビッグクラウン/], ["Khaki", /カーキ/], ["Jazzmaster", /ジャズマスター/], ["Ventura", /ベンチュラ/],
  ["Alpinist", /アルピニスト/], ["Marinemaster", /マリンマスター/], ["Presage", /プレザージュ/], ["Colt", /コルト/], ["Chronomat", /クロノマット/],
];

/** Straps, links, boxes, dials and the like, and "TUDOR CUSTOM" fakes: never a watch to buy. */
const NOT_A_WATCH = /のみ|空箱|コマ(?!ンド)|駒|カスタム|\bcustom\b|\bmod\b|バックル|尾錠|カタログ|専用|社外文字盤|懐中|置時計|掛け?時計|他用|純正(?:ラバー|革|レザー|ステンレス|チタン|ウレタン|シリコン|ナイロン|替)?(?:ベルト|ブレス|バンド|ストラップ)(?!付|[がはもで])|[a-z0-9]用|内箱|クッション|まとめ|大量|点セット|本セット|ラグ幅|風防(?!傷|キズ)|パーツ(?!取り)|部品(?!取り)|チュードルタイプ|オマージュ/i;
/** A warranty card or booklet sold by itself: nothing in the title says there is a watch. */
const PAPERS_ONLY = (t: string) => /ギャラ|保証書|保証カード/.test(t) && !/時計|付|稼働|動作|自動巻|手巻|クォーツ|クオーツ|文字盤/.test(t);
/** Parts sellers list every watch the part fits. */
const caseNumbers = (t: string) => new Set(t.match(/\b\d[A-Z0-9]\d{2}-\d[A-Z0-9]{3}\b/gi) ?? []).size;
const BROKEN = /ジャンク|不動|不働|非稼働|未稼働|故障|動作不良|動作未確認|未確認|部品取り|パーツ取り|訳あり|難あり/;
const TAGS: [JapanTag, RegExp][] = [
  ["broken", BROKEN],
  ["papers", /保証書|保付|ギャラ|国際保証|保証カード|箱保|付属品完備|フルセット/],
  ["box", /箱(?!なし|無)|box/i],
  ["serviced", /\boh済|オーバーホール済|オーバーホール済み|整備済/i],
  ["ladies", /レディース|ボーイズ|女性|ladies/i],
  ["gold", /コンビ|ゴールド(?!文字盤)|\b(?:k18|18k|k14|14k|yg|pg|rg|750yg)\b|金無垢|金張/i],
];

/** Older Tudor Submariners: cheap ones are mostly fakes. */
const OFTEN_FAKED = /^ref:(?:79090|79190|76100|75090|73090|9411|94110|94010|7928|7016|7021)$/;
/** Seiko case numbers (9F62-0AB0) cover several dials and limited editions that sell for different prices. */
const CASE_NUMBER = /^ref:\d[a-z0-9]\d{2}-\d[a-z0-9]{3}$/;

/**
 * Seiko case numbers and Japan-only names, and the saved sold prices they stand for. Japanese sellers
 * often write only the case number: the Alpinist SJE085 is listed as "6L35-00E0" or "SBEN001".
 * Each was read from listings that name both. A case number that other, cheaper models share is left out.
 */
const SAME_WATCH: [code: string, saved: string[], alsoCalled?: string[]][] = [
  ["6l35-00e0", ["sje085"], ["sben001"]],
  ["6r54-00n0", ["spb509"], ["sbej027"]],
  ["6r54-00b0", ["sbej005"]],
  ["6r54-00d0", ["sbej009"], ["sbej011"]],
  ["6r54-00p0", ["sbej029"]],
  ["6r55-00g0", ["sbdc195", "sbdc197", "sbdc199"]],
  ["6r55-00k0", ["sbdc213"]],
  ["6r55-00l0", ["sbdc215"]],
  ["6r35-00a0", ["sbdc081"]],
  ["6r35-00s0", ["spb177"]],
  ["6r35-00t0", ["sbdc109", "sbdc143", "spb263"]],
  ["6r35-00v0", ["sarx077", "sarx079"]],
  ["6r35-01v0", ["sbdc165"]],
  ["6r35-01w0", ["spb257"]],
  ["6r35-01x0", ["sbdc155"]],
  ["6r15-00c1", ["sarb033"]],
  ["6r15-01s0", ["sarb065"]],
  ["6r15-03p0", ["sarx033", "sarx035"]],
  ["6r15-03v0", ["sarx049"]],
  ["6r15-04a0", ["sarx055"]],
  ["6r15-04g0", ["sbdc061"]],
  ["7c46-0ap0", ["sbbn047"]],
  ["7c46-0ar0", ["sbbn051"]],
  ["8l35-0010", ["sbdx001"]],
  ["8l35-00h0", ["sbdx014"]],
  ["8l35-00k0", ["sbdx017"]],
  ["8x82-0al0", ["sbxb037"]],
  ["5x53-0br0", ["sbxc107"]],
  ["3x22-0ad0", ["sbxd009"]],
  ["9f61-0ad0", ["sbgx093"]],
  ["9f61-0al0", ["sbgx335", "sbgx337"]],
  ["9f61-0an0", ["sbgx343"]],
  ["9s55-0010", ["sbgr001"]],
  ["9r65-0bg0", ["sbga079"]],
];
/** "6L35-00E0", however the dash is typed. */
const CODE_IN_TITLE = /(?<![a-z0-9])(\d[a-z]\d{2})[-‐−–ー ]?(\d{2}[a-z0-9]\d)(?![a-z0-9])/gi;
const SEIKO_REF = /(?<![a-z0-9])s[a-z]{2,3}\d{3}(?!\d)/gi;

/** The saved price for a Seiko named only by its case number or Japan-only name: the cheapest one it can be. */
function seikoComp(title: string, comps: Record<string, SavedComp>, now: number): { comp: SavedComp; unsure: boolean } | null {
  const codes = [...title.matchAll(CODE_IN_TITLE)].map((m) => `${m[1]}-${m[2]}`.toLowerCase());
  const refs = (title.match(SEIKO_REF) ?? []).map((r) => r.toLowerCase());
  for (const [code, saved, also = []] of SAME_WATCH) {
    const named = refs.length > 0 && refs.every((r) => saved.includes(r) || also.includes(r));
    // Another model's name next to the case number means a different watch.
    if (!named && (refs.length > 0 || !codes.includes(code))) continue;
    const priced = saved
      .map((r) => comps[`ref:${r}`])
      .filter(Boolean)
      .map((comp) => ({ comp, price: cautious(comp, now)?.price }))
      .filter((c): c is { comp: SavedComp; price: number } => c.price !== undefined)
      .sort((a, b) => a.price - b.price);
    if (priced[0]) return { comp: priced[0].comp, unsure: !named || saved.length > 1 };
  }
  return null;
}

/** The saved sold price for a title, when there are enough sales to judge it. */
function pricedComp(brand: string, title: string, comps: Record<string, SavedComp>, now: number): { comp: SavedComp; unsure: boolean } | null {
  const info = { brand, model: "", title };
  const comp = findComp(info, comps);
  // Only a reference in the title counts: "Tudor Ranger" alone could be a 1960s one.
  if (comp?.key.startsWith("ref:") && !matchedByName(info, comp) && cautious(comp, now)) return { comp, unsure: CASE_NUMBER.test(comp.key) };
  return /seiko/i.test(brand) ? seikoComp(title, comps, now) : null;
}

/** The watch a search result is for, or null when it has ended or isn't a watch of a known brand. */
function readLot(raw: RawLot, now: number): { id: string; yen: number; endsAt: number; title: string; brand: string } | null {
  const yen = Number(raw.price);
  const endsAt = Date.parse(raw.endTime ?? "");
  if (!raw.auctionId || !raw.title || !(yen > 0) || !(endsAt > now)) return null;
  const title = raw.title
    .normalize("NFKC")
    .replace(/(\d{4}\.\d{2})00(?!\d)/g, "$1") // 3513.5000 is 3513.50
    .replace(/\s+/g, " ");
  if (NOT_A_WATCH.test(title) || PAPERS_ONLY(title) || caseNumbers(title) >= 3) return null;
  const brand = BRANDS.find(([, re]) => re.test(title))?.[0];
  return brand ? { id: raw.auctionId, yen, endsAt, title, brand } : null;
}

/** Turns one search result into a lot, or null when it isn't a watch you have sold prices for. */
export function toLot(raw: RawLot, comps: Record<string, SavedComp>, now = Date.now()): JapanLot | null {
  const lot = readLot(raw, now);
  if (!lot) return null;
  const { id, yen, endsAt, title, brand } = lot;
  const match = pricedComp(brand, title, comps, now);
  const sells = match && cautious(match.comp, now);
  if (!sells) return null;
  const { comp, unsure } = match;
  const model = MODELS.find(([, re]) => re.test(title))?.[0];
  const buyNow = Number(raw.buyNowPrice) || 0;
  // Flea Market items sell on another site, without bidding.
  const fixed = Boolean(raw.isFixedPrice || raw.isFleamarketItem || (buyNow > 0 && buyNow <= yen));
  // A "buy now" at a fraction of the watch's price is a strap or a box, whatever the title says.
  if (fixed && yen / 160 < 0.3 * sells.price) return null;
  const pct = parseFloat(raw.seller?.goodRating ?? "");
  const tags = TAGS.filter(([, re]) => re.test(title)).map(([t]) => t);
  if (unsure) tags.push("version");
  if (OFTEN_FAKED.test(comp.key)) tags.push("faked");
  return {
    id,
    key: comp.key,
    label: model && comp.label.startsWith(`${brand} `) ? `${brand} ${model}${comp.label.slice(brand.length)}` : comp.label,
    yen,
    bids: Number(raw.bidCount) || 0,
    ...(raw.taxFlag === 1 && { tax: true }),
    ...(fixed && { fixed: true }),
    ...(!fixed && buyNow > yen && { buyNowYen: buyNow }),
    endsAt,
    ...(Number.isFinite(pct) && { sellerPct: pct }),
    tags,
  };
}

/** Omega case tools (TOOL107), half an Omega number (2511) and dates (2020.04). */
const NOT_A_REF = /^tool|^(?:19|20)\d\d\.\d\d$|^2\d{3}$/;
/** About $3,000 delivered: dearer ones aren't worth a lookup. */
const WANTED_MAX_YEN = 420_000;
/** About $430: when none of a watch's auctions has reached this, it is too cheap to make money importing. */
const WANTED_MIN_YEN = 70_000;
const WANTED_MAX = 40;

/**
 * Watches in several auctions at once that have no sold price, or too few sales, so they can't be judged yet.
 * A number in one title only is mostly the shop's own stock number.
 */
export function wantedFrom(raws: RawLot[], comps: Record<string, SavedComp>, now = Date.now()): JapanWanted[] {
  const found = new Map<string, JapanWanted>();
  const top = new Map<string, number>();
  for (const raw of raws) {
    const lot = readLot(raw, now);
    if (!lot || lot.yen > WANTED_MAX_YEN || BROKEN.test(lot.title) || TAGS.some(([t, re]) => t === "ladies" && re.test(lot.title))) continue;
    const text = `${lot.brand} ${lot.title}`;
    const comp = findComp({ brand: lot.brand, model: "", title: lot.title }, comps);
    const ref = refFromText(text);
    const key = comp?.key ?? `ref:${ref}`;
    if ((!comp && !ref) || !/^ref:[a-z0-9.-]{3,40}$/.test(key) || NOT_A_REF.test(ref ?? "") || OFTEN_FAKED.test(key) || (comp && cautious(comp, now)) || pricedComp(lot.brand, lot.title, comps, now)) continue;
    top.set(key, Math.max(top.get(key) ?? 0, lot.yen));
    const w = found.get(key);
    if (w) {
      w.lots++;
      w.endsAt = Math.min(w.endsAt, lot.endsAt);
    } else found.set(key, { key, label: comp?.label ?? `${lot.brand} ${key.slice(4).toUpperCase()}`, lots: 1, endsAt: lot.endsAt });
  }
  return [...found.values()].filter((w) => w.lots > 1 && top.get(w.key)! >= WANTED_MIN_YEN).sort((a, b) => b.lots - a.lots).slice(0, WANTED_MAX);
}

const DAY = 86_400_000;
const MIN_SALES = 4;

/**
 * What to plan on selling it for: the lower quarter of the last 60 days' sales when there are 5 or
 * more, else of every sale saved. Japan lots can't be returned and take weeks to arrive, so this is
 * lower than the typical price the rest of the site uses. Null with fewer than 4 sales.
 */
export function cautious(c: SavedComp, now = Date.now()): { price: number; typical: number; n: number; recent: boolean } | null {
  const sales = Object.values(c.venues).flatMap((v) => v.sales);
  const since = new Date(now - 60 * DAY).toISOString().slice(0, 10);
  const last60 = sales.filter((s) => s.soldDate && s.soldDate >= since);
  const recent = last60.length >= 5;
  const prices = (recent ? last60 : sales).map((s) => s.price).sort((a, b) => a - b);
  if (prices.length < MIN_SALES) return null;
  const mid = (prices.length - 1) / 2;
  return {
    price: Math.round(prices[Math.floor((prices.length - 1) / 4)]),
    typical: Math.round((prices[Math.floor(mid)] + prices[Math.ceil(mid)]) / 2),
    n: prices.length,
    recent,
  };
}

/** Estimated US duty on Swiss and Japanese watches since July 24, 2026. */
export const DUTY_PCT = 12.5;
/** Buyee order and plan fees, shipping inside Japan, and shipping to the US, per watch. */
export const SHIP_AND_FEES = 65;
/** Extra customs clearance fee on lots over ¥200,000. */
const CLEARANCE = 17;
const CLEARANCE_OVER_YEN = 200_000;

/** What a lot costs delivered to the US, in dollars. */
export function landed(yen: number, rate: number): number {
  return Math.round((yen / rate) * (1 + DUTY_PCT / 100) + SHIP_AND_FEES + (yen > CLEARANCE_OVER_YEN ? CLEARANCE : 0));
}

/** The highest bid in yen that still clears your profit, rounded down to ¥1,000. */
export function maxBid(resale: number, rate: number, c: ResaleCosts): number {
  const budget = resale * (1 - c.feePct / 100) - c.shipping - c.profit - SHIP_AND_FEES;
  const bid = (usd: number) => Math.max(0, Math.floor(((usd / (1 + DUTY_PCT / 100)) * rate) / 1000) * 1000);
  const full = bid(budget);
  return full > CLEARANCE_OVER_YEN ? Math.max(CLEARANCE_OVER_YEN, bid(budget - CLEARANCE)) : full;
}

/** Tax some Japanese shops add on top of the bid. */
const SHOP_TAX = 1.1;
/** A total with tax, as the amount before tax that a shop's listing shows. */
export const beforeTax = (yen: number) => Math.round(yen / SHOP_TAX);
/** The most to type in as a bid, so the total stays within `limit` once any shop tax is added. Rounded down to ¥1,000. */
export const bidToEnter = (limit: number, tax?: boolean) => (tax ? Math.floor(limit / SHOP_TAX / 1000) * 1000 : limit);

/** Ids starting with z are Yahoo Flea Market items, on their own site. */
const isFlea = (id: string) => id.startsWith("z");
export const yahooUrl = (id: string) => (isFlea(id) ? `https://paypayfleamarket.yahoo.co.jp/item/${id}` : `https://auctions.yahoo.co.jp/jp/auction/${id}`);
/** Buyee bids for US buyers. Flea Market items have no known Buyee address, so they get none. */
export const buyeeUrl = (id: string) => (isFlea(id) ? null : `https://buyee.jp/item/jdirectitems/auction/${id}`);
