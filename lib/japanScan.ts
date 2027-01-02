import { Redis } from "@upstash/redis";
import { compsLoadAll } from "./redis";
import { condense, upgradeComp } from "./comps/stats";
import type { SavedComp } from "./comps/types";
import { cautious, landed, toLot, wantedFrom, type JapanList, type JapanLot, type RawLot } from "./japan";

/**
 * Reads Yahoo Japan's public search pages for watches you have sold prices for. Its robots.txt
 * allows plain searches (only `p=`; no sorting, paging or filters), and this reads them one at a
 * time with a pause. Costs two Redis commands per check.
 */
const KEY = "japan:lots";
const AGENT = "Mozilla/5.0 (compatible; personal watch search)";
const PAUSE_MS = 1_500;
/** Yen per dollar when the rate can't be read, and the range a real rate falls in. */
const USUAL_RATE = 160;
const RATE_RANGE = [90, 250];

const SEARCHES = [
  "オメガ スピードマスター 自動巻き", "オメガ スピードマスター デイト", "オメガ スピードマスター プロフェッショナル", "オメガ シーマスター プロフェッショナル 300",
  "オメガ シーマスター 120", "オメガ シーマスター アクアテラ", "オメガ コンステレーション メンズ", "オメガ 1円 腕時計 メンズ",
  "チュードル プリンスデイト", "チュードル サブマリーナ", "チュードル ブラックベイ", "チュードル 腕時計 自動巻き", "TUDOR クロノタイム",
  "タグホイヤー カレラ", "タグホイヤー モナコ", "タグホイヤー リンク", "タグホイヤー アクアレーサー", "タグホイヤー フォーミュラ1", "タグホイヤー 1円",
  "ロンジン マスターコレクション", "ロンジン コンクエスト", "ロンジン 自動巻き メンズ",
  "グランドセイコー 9F62", "グランドセイコー 自動巻き", "グランドセイコー クォーツ SBGX", "グランドセイコー 1円",
  "セイコー プロスペックス SBDC", "セイコー プレザージュ SARX", "セイコー アルピニスト", "セイコー マリンマスター",
  "オリス アクイス", "オリス 自動巻き", "ハミルトン カーキ", "ハミルトン ジャズマスター",
  "ブライトリング コルト", "ブライトリング クロノマット", "ジン 腕時計 自動巻き", "カルティエ タンク メンズ", "IWC 腕時計 自動巻き", "ノモス 腕時計",
  // Seiko movements: many sellers give only the case number, such as 6L35-00E0.
  "セイコー 6L35", "セイコー 6R15", "セイコー 6R35", "セイコー 6R54", "セイコー 6R55", "セイコー 8L35", "セイコー 7C46", "セイコー 8F56",
  "グランドセイコー 9F61", "グランドセイコー 8J55", "グランドセイコー 8J56", "グランドセイコー 9S55", "キングセイコー 自動巻き",
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Every auction in a search page's embedded data. */
export function readSearchPage(html: string): RawLot[] {
  const json = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!json) return [];
  const found = new Map<string, RawLot>();
  const walk = (o: unknown) => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== "object") return;
    const lot = o as RawLot;
    if (typeof lot.auctionId === "string" && typeof lot.title === "string") found.set(lot.auctionId, lot);
    Object.values(o).forEach(walk);
  };
  try {
    walk(JSON.parse(json));
  } catch {
    return [];
  }
  return [...found.values()];
}

async function yenPerDollar(): Promise<number> {
  try {
    const res = await fetch("https://api.frankfurter.dev/v1/latest?base=USD&symbols=JPY", { signal: AbortSignal.timeout(10_000) });
    const rate = Number(((await res.json()) as { rates?: { JPY?: number } }).rates?.JPY);
    if (rate > RATE_RANGE[0] && rate < RATE_RANGE[1]) return rate;
  } catch {
    /* use the usual rate */
  }
  return USUAL_RATE;
}

/** Runs the searches and matches what they show. No Redis here, so it can be tried out safely. */
export async function findLots(comps: Record<string, SavedComp>, searches = SEARCHES, pauseMs = PAUSE_MS) {
  const lots = new Map<string, JapanLot>();
  const all = new Map<string, RawLot>();
  let pages = 0;
  let seen = 0;
  let failedInARow = 0;
  for (const q of searches) {
    if (failedInARow >= 4) break; // blocked or down: stop asking
    try {
      const res = await fetch(`https://auctions.yahoo.co.jp/search/search?p=${encodeURIComponent(q)}`, { headers: { "User-Agent": AGENT }, signal: AbortSignal.timeout(20_000) });
      const raws = res.ok ? readSearchPage(await res.text()) : [];
      if (!raws.length) throw new Error(String(res.status));
      pages++;
      failedInARow = 0;
      seen += raws.length;
      for (const raw of raws) {
        if (raw.auctionId) all.set(raw.auctionId, raw);
        const lot = toLot(raw, comps);
        if (lot) lots.set(lot.id, lot);
      }
    } catch {
      failedInARow++;
    }
    await sleep(pauseMs);
  }
  return { lots: [...lots.values()].sort((a, b) => a.endsAt - b.endsAt), wanted: wantedFrom([...all.values()], comps), pages, searches: searches.length, seen };
}

/** One check: replaces the saved list, unless most searches failed (then the old list stays). */
export async function checkJapan(): Promise<{ saved: boolean; lots: number; pages: number; searches: number; seen: number }> {
  const all = await compsLoadAll<SavedComp>();
  const { comps } = condense(Object.fromEntries(Object.entries(all).map(([k, c]) => [k, upgradeComp(c)])));
  const [found, rate] = await Promise.all([findLots(comps), yenPerDollar()]);
  const saved = found.pages >= found.searches / 2;
  // Lots that already cost more delivered than the watch sells for can't make money at any setting.
  const lots = found.lots.filter((l) => landed(l.yen, rate) < (cautious(comps[l.key])?.typical ?? 0));
  if (saved) await Redis.fromEnv().set(KEY, { checkedAt: Date.now(), rate, lots, wanted: found.wanted } satisfies JapanList);
  return { saved, lots: lots.length, pages: found.pages, searches: found.searches, seen: found.seen };
}

/** The last saved list (one Redis command), or null before the first check. */
export async function loadJapan(): Promise<JapanList | null> {
  return Redis.fromEnv().get<JapanList>(KEY);
}
