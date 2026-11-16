"use client";

import { useState } from "react";
import { useRole } from "@/lib/role-context";
import { Card, CardFooter, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field-controls";
import { Alert } from "@/components/ui/alert";
import { cn } from "@/lib/cn";
import {
  SCORE_GROUPS,
  SCORE_ITEMS,
  SCORE_MAX,
  SCORE_TOTAL_MAX,
  isValidPoint,
  sumScores,
  type EntryScoreData,
  type ScoreMap,
} from "@/lib/entry-score-shared";

// 審査コメントと同じく東京時間で固定（サーバー描画とブラウザでずれないように）
function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("ja-JP", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Tokyo",
  });
}

/** 入力中の文字列 → 点数。空欄は undefined、不正は NaN */
function toPoint(text: string): number | undefined {
  const t = text.trim();
  if (t === "") return undefined;
  const n = Number(t);
  return isValidPoint(n) ? n : NaN;
}

function draftFrom(scores: ScoreMap): Record<string, string> {
  return Object.fromEntries(
    SCORE_ITEMS.map((i) => [i.key, scores[i.key]?.toString() ?? ""]),
  );
}

/**
 * 採点表（1商品に1枚、10項目 × 10点）。見るのは詳細を開ける人全員、
 * 付ける・直すのは審査コメントを書ける人（canReviewComment）。
 * 見る画面と直す画面を分け、「採点する」を押したときだけ入力欄になる。
 */
export function EntryScore({
  entryId,
  score: initialScore,
}: {
  entryId: number;
  score: EntryScoreData | null;
}) {
  const { permissions } = useRole();
  const canEdit = permissions.canReviewComment;

  const [score, setScore] = useState(initialScore);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const draftPoints: Record<string, number | undefined> = Object.fromEntries(
    SCORE_ITEMS.map((i) => [i.key, toPoint(draft[i.key] ?? "")]),
  );
  const hasInvalid = Object.values(draftPoints).some((v) => Number.isNaN(v));

  // 表示に使う点数（編集中は入力中の値、正しくない値は数えない）
  const shown: ScoreMap = editing
    ? Object.fromEntries(
        Object.entries(draftPoints).filter(
          (e): e is [string, number] =>
            e[1] !== undefined && !Number.isNaN(e[1]),
        ),
      )
    : (score?.scores ?? {});
  const filled = SCORE_ITEMS.filter((i) => shown[i.key] !== undefined).length;
  const total = sumScores(shown);
  const hasAny = editing || !!score;

  function startEdit() {
    setDraft(draftFrom(score?.scores ?? {}));
    setError("");
    setEditing(true);
  }

  async function save() {
    if (hasInvalid) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/entries/${entryId}/score`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scores: shown }),
      });
      const data = await res.json();
      if (data.success) {
        setScore(data.score);
        setEditing(false);
      } else {
        setError(data.message || "保存に失敗しました");
      }
    } catch {
      setError("保存に失敗しました");
    } finally {
      setSaving(false);
    }
  }

  const description = score
    ? `最終更新 ${score.updatedByName || "不明なユーザー"}・${formatDateTime(score.updatedAt)}`
    : "まだ採点されていません";

  return (
    // 画面を印刷したときにも載せない（PDF・Excel のダウンロードにも入らない）
    <Card padding="none" as="section" className="print:hidden">
      <CardHeader
        as="h3"
        title="採点"
        description={description}
        actions={
          canEdit && !editing ? (
            <Button size="sm" variant="secondary" onClick={startEdit}>
              {score ? "採点を直す" : "採点する"}
            </Button>
          ) : null
        }
      />

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line bg-surface-muted/40 text-caption text-ink-subtle">
              <th
                scope="col"
                className="hidden sm:table-cell px-5 py-2 text-left font-medium w-56"
              >
                審査項目
              </th>
              <th
                scope="col"
                className="px-5 sm:px-3 py-2 text-left font-medium"
              >
                評価の観点
              </th>
              <th scope="col" className="px-5 py-2 text-right font-medium w-32">
                点数
              </th>
            </tr>
          </thead>
          {SCORE_GROUPS.map((group) => {
            const groupMax = group.items.length * SCORE_MAX;
            const groupSum = sumScores(shown, group.items);
            const groupFilled = group.items.some(
              (i) => shown[i.key] !== undefined,
            );
            const subtotal = (
              <span className="tabular-nums text-ink-subtle">
                {groupFilled ? groupSum : "—"} / {groupMax}
              </span>
            );
            return (
              <tbody key={group.label} className="border-b border-line">
                {/* スマホでは大項目を1行の見出しにする */}
                <tr className="sm:hidden bg-surface-muted/40">
                  <th
                    colSpan={2}
                    scope="rowgroup"
                    className="px-5 py-2 text-left"
                  >
                    <div className="flex items-baseline justify-between gap-2 text-caption">
                      <span className="font-semibold text-ink">
                        {group.label}
                      </span>
                      {subtotal}
                    </div>
                  </th>
                </tr>
                {group.items.map((item, idx) => {
                  const point = editing
                    ? draftPoints[item.key]
                    : score?.scores[item.key];
                  const invalid = editing && Number.isNaN(point);
                  return (
                    <tr
                      key={item.key}
                      className={cn(idx > 0 && "border-t border-line/60")}
                    >
                      {idx === 0 && (
                        <th
                          rowSpan={group.items.length}
                          scope="rowgroup"
                          className="hidden sm:table-cell border-r border-line/60 px-5 py-2.5 text-left align-top font-normal"
                        >
                          <div className="font-semibold text-ink">
                            {group.label}
                          </div>
                          <div className="mt-0.5 text-caption">{subtotal}</div>
                        </th>
                      )}
                      <td className="px-5 sm:px-3 py-2.5">
                        <label
                          htmlFor={`score-${item.key}`}
                          className="block text-ink"
                        >
                          {item.label}
                        </label>
                        <div className="text-caption text-ink-subtle">
                          {item.note}
                        </div>
                      </td>
                      <td className="px-5 py-2.5 text-right whitespace-nowrap">
                        {editing ? (
                          <div className="flex items-center justify-end gap-1.5">
                            <Input
                              id={`score-${item.key}`}
                              type="number"
                              inputMode="numeric"
                              min={0}
                              max={SCORE_MAX}
                              step={1}
                              align="right"
                              className="w-16"
                              invalid={invalid}
                              value={draft[item.key] ?? ""}
                              onChange={(e) =>
                                setDraft((d) => ({
                                  ...d,
                                  [item.key]: e.target.value,
                                }))
                              }
                            />
                            <span className="text-ink-subtle tabular-nums">
                              / {SCORE_MAX}
                            </span>
                          </div>
                        ) : (
                          <span className="tabular-nums">
                            <span className="font-medium text-ink">
                              {point ?? "—"}
                            </span>
                            <span className="text-ink-subtle">
                              {" "}
                              / {SCORE_MAX}
                            </span>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            );
          })}
          <tfoot>
            {/* スマホでは左の「審査項目」列が無いので、colSpan を使わず列ごとに出し分ける
                （colSpan=2 のままだとスマホで幻の列ができ、表が横いっぱいに広がらない） */}
            <tr>
              <th
                scope="row"
                className="hidden sm:table-cell px-5 py-3 text-left font-semibold text-ink"
              >
                総合計
              </th>
              <td className="px-5 sm:px-3 py-3 text-left">
                <span className="sm:hidden mr-2 font-semibold text-ink">
                  総合計
                </span>
                {hasAny && filled < SCORE_ITEMS.length && (
                  <span className="text-caption text-ink-subtle">
                    未入力 {SCORE_ITEMS.length - filled}項目
                  </span>
                )}
              </td>
              <td className="px-5 py-3 text-right whitespace-nowrap tabular-nums">
                <span className="text-lg font-semibold text-ink">
                  {hasAny && filled > 0 ? total : "—"}
                </span>
                <span className="text-ink-subtle"> / {SCORE_TOTAL_MAX}</span>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {editing && (
        <>
          {(error || hasInvalid) && (
            <div className="px-5 pb-3">
              <Alert tone="danger" compact>
                {hasInvalid
                  ? `点数は0〜${SCORE_MAX}の整数で入力してください`
                  : error}
              </Alert>
            </div>
          )}
          <CardFooter
            start={
              <span className="text-caption text-ink-subtle">
                空欄の項目は未入力のまま保存されます
              </span>
            }
          >
            <Button
              variant="secondary"
              onClick={() => setEditing(false)}
              disabled={saving}
            >
              キャンセル
            </Button>
            <Button
              variant="primary"
              onClick={save}
              disabled={saving || hasInvalid}
              loading={saving}
            >
              {saving ? "保存中..." : "保存"}
            </Button>
          </CardFooter>
        </>
      )}
    </Card>
  );
}
