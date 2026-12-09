import { cn } from "@/lib/cn";

/**
 * 都道府県別の件数を、日本地図に見立てたマス目（タイル地図）で見せる。
 * 1県1マス。位置はおおよその地理に合わせたもので、面積は表さない。
 * マスの色が濃いほど件数が多い（その年度の最多の県を基準に4段階）。
 */

// [県名, 列, 行]。列 0〜13・行 0〜9。北海道が右上、沖縄が左下
const TILES: [string, number, number][] = [
  ["北海道", 13, 0],
  ["青森県", 13, 1],
  ["秋田県", 12, 2], ["岩手県", 13, 2],
  ["石川県", 9, 3], ["富山県", 10, 3], ["新潟県", 11, 3], ["山形県", 12, 3], ["宮城県", 13, 3],
  ["福井県", 8, 4], ["岐阜県", 9, 4], ["長野県", 10, 4], ["群馬県", 11, 4], ["栃木県", 12, 4], ["福島県", 13, 4],
  ["島根県", 4, 5], ["鳥取県", 5, 5], ["兵庫県", 6, 5], ["京都府", 7, 5], ["滋賀県", 8, 5], ["愛知県", 9, 5],
  ["山梨県", 10, 5], ["埼玉県", 11, 5], ["茨城県", 12, 5],
  ["長崎県", 0, 6], ["佐賀県", 1, 6], ["福岡県", 2, 6], ["山口県", 3, 6], ["広島県", 4, 6], ["岡山県", 5, 6],
  ["大阪府", 6, 6], ["奈良県", 7, 6], ["三重県", 8, 6], ["静岡県", 10, 6], ["東京都", 11, 6], ["千葉県", 12, 6],
  ["熊本県", 1, 7], ["大分県", 2, 7], ["愛媛県", 4, 7], ["香川県", 5, 7], ["和歌山県", 7, 7], ["神奈川県", 11, 7],
  ["鹿児島県", 1, 8], ["宮崎県", 2, 8], ["高知県", 4, 8], ["徳島県", 5, 8],
  ["沖縄県", 0, 9],
];

const COLS = 14;
const ROWS = 10;

// 0 件はグレー、1〜4 段階は青を濃くしていく。濃い2段は白文字
const LEVEL_CLASS = [
  "bg-surface-muted text-ink-faint",
  "bg-blue-100 text-ink",
  "bg-blue-200 text-ink",
  "bg-blue-400 text-white",
  "bg-blue-600 text-white",
];

/** 「北海道」「東京」「鹿児島」のように末尾の都・府・県を落とした短い名前 */
function shortName(pref: string) {
  return pref === "北海道" ? pref : pref.replace(/[都府県]$/, "");
}

/** 入力の揺れ（「秋田」「東京」など）を正式な県名にそろえる。分からなければ null */
function normalize(input: string): string | null {
  const p = input.trim();
  if (!p) return null;
  const exact = TILES.find(([name]) => name === p);
  if (exact) return exact[0];
  const loose = TILES.find(([name]) => shortName(name) === p || name.startsWith(p));
  return loose ? loose[0] : null;
}

function levelOf(count: number, max: number) {
  if (count <= 0 || max <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((count / max) * 4)));
}

export function PrefectureMap({
  counts,
  unknownCount = 0,
}: {
  /** 県名（入力のまま）と件数 */
  counts: { prefecture: string; count: number }[];
  /** 都道府県が空のエントリー数 */
  unknownCount?: number;
}) {
  const byPref = new Map<string, number>();
  const unmatched: { prefecture: string; count: number }[] = [];
  for (const c of counts) {
    const name = normalize(c.prefecture);
    if (name) byPref.set(name, (byPref.get(name) ?? 0) + c.count);
    else unmatched.push(c);
  }
  const max = Math.max(0, ...byPref.values());
  const ranked = [...byPref.entries()].sort((a, b) => b[1] - a[1]);

  return (
    <div className="flex flex-col gap-4">
      {/* lg 以上: 地図。狭い画面ではマスが小さすぎて読めないので、下の一覧に切り替える */}
      <div
        className="hidden lg:grid gap-1"
        style={{
          gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${ROWS}, auto)`,
        }}
        role="img"
        aria-label={`都道府県別エントリー数の地図。${ranked.map(([p, n]) => `${p}${n}件`).join("、")}`}
      >
        {TILES.map(([name, col, row]) => {
          const n = byPref.get(name) ?? 0;
          return (
            <div
              key={name}
              title={`${name} ${n}件`}
              className={cn(
                "flex aspect-square flex-col items-center justify-center rounded-md leading-tight",
                LEVEL_CLASS[levelOf(n, max)],
              )}
              style={{ gridColumnStart: col + 1, gridRowStart: row + 1 }}
              aria-hidden="true"
            >
              <span className="whitespace-nowrap text-[11px] xl:text-xs">{shortName(name)}</span>
              <span className="text-sm font-semibold tabular-nums xl:text-base">{n > 0 ? n : "–"}</span>
            </div>
          );
        })}
      </div>

      {/* lg 未満: 件数の多い順の一覧 */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:hidden">
        {ranked.map(([name, n]) => (
          <div key={name} className="flex items-center justify-between rounded-md bg-surface-muted px-3 py-2">
            <span className="text-sm text-ink-muted">{name}</span>
            <span className="text-sm font-semibold tabular-nums text-ink">{n}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-caption text-ink-subtle">
        <span className="hidden items-center gap-1.5 lg:flex">
          少ない
          {LEVEL_CLASS.slice(1).map((cls) => (
            <span key={cls} className={cn("inline-block size-3.5 rounded-sm", cls)} aria-hidden="true" />
          ))}
          多い
          <span className="ml-1">（「–」はエントリーなし）</span>
        </span>
        <span>{byPref.size}都道府県からエントリー</span>
        {unknownCount > 0 && <span>都道府県の入力なし {unknownCount}件</span>}
        {unmatched.length > 0 && (
          <span>
            地図にない入力: {unmatched.map((u) => `${u.prefecture} ${u.count}件`).join("、")}
          </span>
        )}
      </div>
    </div>
  );
}
