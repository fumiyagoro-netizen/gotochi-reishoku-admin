/**
 * 公開サイト（/web）で画面とサーバーが共有する形と決まりごと。
 *
 * 管理画面のデータ（Entry・SiteXxx）を、公開サイトの見た目に必要な形にそろえるための層。
 * ここに置くのは「どちらでも使う」ものだけで、DB を読むのは src/lib/site-public.ts。
 */

/** 受賞商品の絞り込みに使う地域。並び順がそのまま地図タイルの並び */
export const REGIONS = ["北海道・東北", "関東・甲信越", "中部", "近畿", "中国・四国", "九州"] as const;

const REGION_OF: Record<string, number> = {};
for (const [i, list] of [
  ["北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県"],
  ["茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県", "新潟県", "山梨県", "長野県"],
  ["富山県", "石川県", "福井県", "岐阜県", "静岡県", "愛知県"],
  ["三重県", "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県"],
  ["鳥取県", "島根県", "岡山県", "広島県", "山口県", "徳島県", "香川県", "愛媛県", "高知県"],
  ["福岡県", "佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県"],
].entries()) {
  for (const pref of list) REGION_OF[pref] = i;
}

/** 都道府県名から地域の番号。分からなければ null（地域で絞り込んだとき出てこない） */
export function regionOf(prefecture: string): number | null {
  const p = prefecture.trim();
  if (!p) return null;
  if (REGION_OF[p] !== undefined) return REGION_OF[p];
  // 「秋田」「東京」のように「県・都・府」が落ちている入力を拾う
  const hit = Object.keys(REGION_OF).find((k) => k.startsWith(p) || p.startsWith(k));
  return hit === undefined ? null : REGION_OF[hit];
}

/**
 * 都道府県ページ（/prefectures/akita など）の URL に使う名前。並びは REGION_OF と同じ北から南。
 * 商品の都道府県は自由入力なので、ページの有無は必ず prefectureOf() でこの47件に寄せてから決める
 */
const PREF_SLUGS: [string, string][] = [
  ["北海道", "hokkaido"], ["青森県", "aomori"], ["岩手県", "iwate"], ["宮城県", "miyagi"], ["秋田県", "akita"],
  ["山形県", "yamagata"], ["福島県", "fukushima"], ["茨城県", "ibaraki"], ["栃木県", "tochigi"], ["群馬県", "gunma"],
  ["埼玉県", "saitama"], ["千葉県", "chiba"], ["東京都", "tokyo"], ["神奈川県", "kanagawa"], ["新潟県", "niigata"],
  ["山梨県", "yamanashi"], ["長野県", "nagano"], ["富山県", "toyama"], ["石川県", "ishikawa"], ["福井県", "fukui"],
  ["岐阜県", "gifu"], ["静岡県", "shizuoka"], ["愛知県", "aichi"], ["三重県", "mie"], ["滋賀県", "shiga"],
  ["京都府", "kyoto"], ["大阪府", "osaka"], ["兵庫県", "hyogo"], ["奈良県", "nara"], ["和歌山県", "wakayama"],
  ["鳥取県", "tottori"], ["島根県", "shimane"], ["岡山県", "okayama"], ["広島県", "hiroshima"], ["山口県", "yamaguchi"],
  ["徳島県", "tokushima"], ["香川県", "kagawa"], ["愛媛県", "ehime"], ["高知県", "kochi"], ["福岡県", "fukuoka"],
  ["佐賀県", "saga"], ["長崎県", "nagasaki"], ["熊本県", "kumamoto"], ["大分県", "oita"], ["宮崎県", "miyazaki"],
  ["鹿児島県", "kagoshima"], ["沖縄県", "okinawa"],
];

export type Prefecture = { name: string; slug: string; region: number };

/** 47都道府県（北から南） */
export const PREFECTURES: Prefecture[] = PREF_SLUGS.map(([name, slug]) => ({ name, slug, region: REGION_OF[name] }));

/** 入力された都道府県名を47件のどれかに寄せる（「秋田」→秋田県）。分からなければ null */
export function prefectureOf(raw: string): Prefecture | null {
  const p = raw.trim();
  if (!p) return null;
  return PREFECTURES.find((x) => x.name === p) ?? PREFECTURES.find((x) => x.name.startsWith(p) || p.startsWith(x.name)) ?? null;
}

/** 都道府県ページ（公開ドメインのパス）。例: /prefectures/akita */
export function prefecturePath(slug: string): string {
  return `/prefectures/${slug}`;
}

/**
 * 受賞商品を都道府県ごとに分ける（47件すべて、北から南の順）。受賞商品が1品以上ある県だけページを作る。
 * 都道府県ページ・その一覧・サイトマップ・商品ページのリンクが同じ決まりで動くよう、ここだけで分ける
 */
export function winnersByPrefecture<W extends { prefecture: string }>(winners: W[]): { pref: Prefecture; winners: W[] }[] {
  const groups = PREFECTURES.map((pref) => ({ pref, winners: [] as W[] }));
  for (const w of winners) {
    const p = prefectureOf(w.prefecture);
    if (p) groups[PREFECTURES.indexOf(p)].winners.push(w);
  }
  return groups;
}

/** 賞の見た目。rank は表示順（グランプリが先頭） */
export const PRIZE_STYLE = {
  gp: { label: "最高金賞", cls: "b-top", rank: 0 },
  top: { label: "最高金賞", cls: "b-top", rank: 1 },
  gold: { label: "金賞", cls: "b-gold", rank: 2 },
  silver: { label: "銀賞", cls: "b-silver", rank: 3 },
  bronze: { label: "銅賞", cls: "b-bronze", rank: 4 },
} as const;

export type PrizeKey = keyof typeof PRIZE_STYLE;

export function prizeKeyOf(prizeLevel: string, grandPrix: boolean): PrizeKey | null {
  if (prizeLevel === "最高金賞") return grandPrix ? "gp" : "top";
  if (prizeLevel === "金賞") return "gold";
  if (prizeLevel === "銀賞") return "silver";
  if (prizeLevel === "銅賞") return "bronze";
  return null;
}

/** 第1回 = 2025年度。年度から「第n回」 */
export function editionOf(year: number): number {
  return year - 2024;
}

/** 第2回 なら "2025–2026"（開催年度は前年8月〜当年1月にまたがる） */
export function editionRange(year: number): string {
  return `${year - 1}–${year}`;
}

/** サイトに出す受賞商品1品 */
export type SiteWinner = {
  id: number;
  name: string;
  company: string;
  prefecture: string;
  /** REGIONS の番号。未入力なら null */
  region: number | null;
  year: number;
  edition: number;
  prize: PrizeKey;
  /** グランプリ・審査員特別賞などの称号（note があれば賞名） */
  titles: string[];
  /** 写真の URL（最大3枚、1枚目がカードの写真） */
  photos: string[];
  /** エントリー時の「ご当地のこだわり」 */
  appeal: string;
  /** エントリー時の参考URL。空ならボタンを出さない */
  url: string;
};

export type SiteVoiceItem = {
  id: number;
  /** 紐づく受賞商品（Entry.id） */
  entryId: number;
  /** 紐づく受賞商品のページ（公開サイトに出ている商品のときだけ） */
  productPath: string;
  quote: string;
  photos: string[];
  productName: string;
  company: string;
  prefecture: string;
  /** 例: 第2回 グランプリ・最高金賞 */
  tag: string;
  /** グランプリなら金色のバッジにする */
  cls: string;
};

export type SiteNewsItem = {
  id: number;
  title: string;
  body: string;
  category: string;
  date: string;
  isPinned: boolean;
};

/**
 * 公開サイトの写真を、表示する大きさに縮めた URL にする（/api/images と /api/site/asset だけが対象）。
 * 高精細な画面でもぼやけないよう、表示幅の2倍程度を渡す。使える幅は IMAGE_WIDTHS。
 */
export function withWidth(url: string, width: number): string {
  if (!url) return url;
  if (!url.startsWith("/api/images/") && !url.startsWith("/api/site/asset")) return url;
  return `${url}${url.includes("?") ? "&" : "?"}w=${width}`;
}

/** 受賞商品ごとのページ（公開ドメインのパス）。例: /winners/2026/123 */
export function winnerPath(w: { year: number; id: number }): string {
  return `/winners/${w.year}/${w.id}`;
}

export const PRIZE_NAME: Record<PrizeKey, string> = { gp: "グランプリ", top: "最高金賞", gold: "金賞", silver: "銀賞", bronze: "銅賞" };

/** 共有するときの文面（例：「あきたと鶏めし」第2回 日本全国！ご当地冷凍食品大賞 グランプリ受賞） */
export function shareText(w: { name: string; edition: number; prize: PrizeKey }): string {
  return `「${w.name}」第${w.edition}回 日本全国！ご当地冷凍食品大賞 ${PRIZE_NAME[w.prize]}受賞 #ご当地冷凍食品大賞`;
}

/**
 * 受賞商品の共有用画像（og:image）の URL。中身（商品名・写真・賞など）が変わると ?v= が変わり、
 * SNS や CDN に古い画像が残らない。見た目を作り直したときは OG_DESIGN を上げる。
 */
const OG_DESIGN = 1;
export function winnerOgImage(w: Pick<SiteWinner, "id" | "name" | "company" | "prefecture" | "prize" | "edition" | "photos">): string {
  const key = [OG_DESIGN, w.name, w.company, w.prefecture, w.prize, w.edition, w.photos[0] ?? ""].join("|");
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `/api/og/winner/${w.id}?v=${(h >>> 0).toString(36)}`;
}

/**
 * サイト内検索のために文字をそろえる。全角・半角、大文字・小文字、カタカナ・ひらがな、空白の違いを無視する
 * （「ギョウザ」で「ぎょうざ」、「ＡＫＩＴＡ」で「akita」、「第２回」で「第2回」が見つかる）。
 */
export function normalizeForSearch(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/g, "");
}

/** 検索語を空白で区切る（「秋田 ごはん」は両方を含む商品） */
export function searchTokens(q: string): string[] {
  return q.normalize("NFKC").split(/\s+/).map(normalizeForSearch).filter(Boolean);
}

/**
 * 受賞商品が検索語に当てはまるか。0 は当てはまらない。点数が高いほど上に出す
 * （商品名に含む ＞ 会社名・都道府県・地域・賞・開催回に含む ＞ ご当地のこだわりに含む）。
 */
export function searchScore(w: SiteWinner, tokens: string[]): number {
  if (!tokens.length) return 1;
  const name = normalizeForSearch(w.name);
  const meta = normalizeForSearch(
    [
      w.company,
      w.prefecture,
      w.region !== null ? REGIONS[w.region] : "",
      PRIZE_NAME[w.prize],
      PRIZE_STYLE[w.prize].label,
      `第${w.edition}回`,
      `${w.year}年度`,
      ...w.titles,
    ].join(" "),
  );
  const appeal = normalizeForSearch(w.appeal);
  let score = 0;
  for (const t of tokens) {
    if (name.includes(t)) score += 10;
    else if (meta.includes(t)) score += 4;
    else if (appeal.includes(t)) score += 1;
    else return 0;
  }
  return score;
}

/** 年度別ページと同じ並び（賞の高い順、同じ賞は登録順） */
export function byPrizeThenId(a: { prize: PrizeKey; id: number }, b: { prize: PrizeKey; id: number }): number {
  return PRIZE_STYLE[a.prize].rank - PRIZE_STYLE[b.prize].rank || a.id - b.id;
}
