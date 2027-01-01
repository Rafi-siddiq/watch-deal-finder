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
  yen: number;
  bids: number;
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
  const info = { brand, model: "", title };
  const comp = findComp(info, comps);
  // Only a reference in the title counts: "Tudor Ranger" alone could be a 1960s one.
  if (!comp?.key.startsWith("ref:") || matchedByName(info, comp)) return null;
  const sells = cautious(comp, now);
  if (!sells) return null;
  const model = MODELS.find(([, re]) => re.test(title))?.[0];
  const buyNow = Number(raw.buyNowPrice) || 0;
  // Flea Market items sell on another site, without bidding.
  const fixed = Boolean(raw.isFixedPrice || raw.isFleamarketItem || (buyNow > 0 && buyNow <= yen));
  // A "buy now" at a fraction of the watch's price is a strap or a box, whatever the title says.
  if (fixed && yen / 160 < 0.3 * sells.price) return null;
  const pct = parseFloat(raw.seller?.goodRating ?? "");
  const tags = TAGS.filter(([, re]) => re.test(title)).map(([t]) => t);
  if (CASE_NUMBER.test(comp.key)) tags.push("version");
  if (OFTEN_FAKED.test(comp.key)) tags.push("faked");
  return {
    id,
    key: comp.key,
    label: model && comp.label.startsWith(`${brand} `) ? `${brand} ${model}${comp.label.slice(brand.length)}` : comp.label,
    yen,
    bids: Number(raw.bidCount) || 0,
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
    if ((!comp && !ref) || !/^ref:[a-z0-9.-]{3,40}$/.test(key) || NOT_A_REF.test(ref ?? "") || OFTEN_FAKED.test(key) || (comp && cautious(comp, now))) continue;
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

/** Ids starting with z are Yahoo Flea Market items, on their own site. */
const isFlea = (id: string) => id.startsWith("z");
export const yahooUrl = (id: string) => (isFlea(id) ? `https://paypayfleamarket.yahoo.co.jp/item/${id}` : `https://auctions.yahoo.co.jp/jp/auction/${id}`);
/** Buyee bids for US buyers. Flea Market items have no known Buyee address, so they get none. */
export const buyeeUrl = (id: string) => (isFlea(id) ? null : `https://buyee.jp/item/jdirectitems/auction/${id}`);
