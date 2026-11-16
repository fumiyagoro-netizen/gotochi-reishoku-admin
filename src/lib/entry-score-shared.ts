/**
 * 審査の採点表（エントリー詳細の「審査コメント」の下）。1商品に1枚、10項目 × 10点 = 100点満点。
 * 項目は事務局の「点数表イメージ.xlsx」（2026-11）のとおり。ブラウザとサーバーの両方で使う。
 *
 * キーは DB（EntryScore.scores）に保存されるので、文言を直すときはキーを変えないこと。
 * 項目を増やす・減らすときは、既存の採点の合計（EntryScore.total）がずれる点に注意。
 */

export const SCORE_MAX = 10;

export interface ScoreItem {
  key: string;
  label: string;
  /** 項目名の下に添える説明（Excel の括弧内） */
  note: string;
}

export interface ScoreGroup {
  label: string;
  items: ScoreItem[];
}

export const SCORE_GROUPS: ScoreGroup[] = [
  {
    label: "味・商品力",
    items: [
      {
        key: "taste",
        label: "総合的な美味しさ",
        note: "味・風味・食感の完成度",
      },
      {
        key: "reproduction",
        label: "解凍後の再現性",
        note: "簡便性と品質維持",
      },
      {
        key: "ingredients",
        label: "素材の活かし方",
        note: "主たる食材の持ち味発揮度",
      },
    ],
  },
  {
    label: "ご当地性・ストーリー",
    items: [
      {
        key: "locality",
        label: "地域独自の反映度",
        note: "食材・食文化の活用",
      },
      { key: "story", label: "ストーリーの訴求力", note: "開発の熱意と背景" },
      {
        key: "community",
        label: "地域社会への貢献度",
        note: "地域活性化の役割",
      },
    ],
  },
  {
    label: "パッケージ・デザイン性",
    items: [
      {
        key: "visual",
        label: "視覚的魅力",
        note: "売場での訴求力・デザイン性",
      },
      {
        key: "usability",
        label: "利便性と機能性",
        note: "容器の使いやすさと環境配慮",
      },
    ],
  },
  {
    label: "市場性・普及性",
    items: [
      {
        key: "originality",
        label: "独創性と新規性",
        note: "差別化と市場開拓の可能性",
      },
      {
        key: "price",
        label: "価格妥当性・実現性",
        note: "価格設定と全国展開の可能性",
      },
    ],
  },
];

export const SCORE_ITEMS: ScoreItem[] = SCORE_GROUPS.flatMap((g) => g.items);
export const SCORE_TOTAL_MAX = SCORE_ITEMS.length * SCORE_MAX;

/** 項目キー → 点数。未入力の項目はキーを持たない */
export type ScoreMap = Record<string, number>;

export function isValidPoint(v: unknown): v is number {
  return (
    typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= SCORE_MAX
  );
}

/**
 * 保存されている値・送られてきた値から、知っている項目の正しい点数だけを取り出す。
 * 範囲外や小数は「不正」として invalid に入れる（API はそれを 400 で返す）。
 */
export function parseScores(raw: unknown): {
  scores: ScoreMap;
  invalid: string[];
} {
  const scores: ScoreMap = {};
  const invalid: string[] = [];
  if (!raw || typeof raw !== "object") return { scores, invalid };
  const obj = raw as Record<string, unknown>;
  for (const item of SCORE_ITEMS) {
    const v = obj[item.key];
    if (v === undefined || v === null || v === "") continue;
    if (isValidPoint(v)) scores[item.key] = v;
    else invalid.push(item.label);
  }
  return { scores, invalid };
}

export function sumScores(
  scores: ScoreMap,
  items: ScoreItem[] = SCORE_ITEMS,
): number {
  return items.reduce((sum, item) => sum + (scores[item.key] ?? 0), 0);
}

export function filledCount(scores: ScoreMap): number {
  return SCORE_ITEMS.filter((item) => scores[item.key] !== undefined).length;
}

/** 画面に渡す採点表（未採点なら null） */
export interface EntryScoreData {
  scores: ScoreMap;
  total: number;
  updatedByName: string;
  updatedAt: string; // ISO
}
