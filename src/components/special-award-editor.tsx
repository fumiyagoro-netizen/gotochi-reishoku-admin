"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { SPECIAL_AWARD_BADGE_CLASS, specialAwardLabel } from "@/lib/prize-shared";
import { SpecialAwardBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field-controls";
import { cn } from "@/lib/cn";
import { Plus, Trophy, X } from "@/components/ui/icons";

export type SpecialAward = { id: number; note: string };

/**
 * 審査員特別賞の付け外し（src/app/api/entries/[id]/special-award）。受賞の横に並べる。
 * 受賞（銅賞〜最高金賞）が決まっている商品にだけ「＋審査員特別賞」を出す。
 * canEdit が false の人には、付いている審査員特別賞をバッジで見せるだけ。
 */
export function SpecialAwardEditor({
  entryId,
  hasPrize,
  initial,
  canEdit,
}: {
  entryId: number;
  hasPrize: boolean;
  initial: SpecialAward[];
  canEdit: boolean;
}) {
  const [awards, setAwards] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();

  if (!canEdit) {
    if (awards.length === 0) return null;
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {awards.map((a) => (
          <SpecialAwardBadge key={a.id} note={a.note} />
        ))}
      </div>
    );
  }
  if (!hasPrize && awards.length === 0) return null;

  async function call(method: "POST" | "DELETE", body: Record<string, unknown>) {
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/entries/${entryId}/special-award`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.message || "保存に失敗しました");
        return false;
      }
      setAwards(data.specialAwards);
      router.refresh();
      return true;
    } catch {
      setError("保存に失敗しました");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (await call("POST", { note })) {
      setNote("");
      setAdding(false);
    }
  }

  async function remove(a: SpecialAward) {
    if (!confirm(`「${specialAwardLabel(a.note)}」を外しますか？`)) return;
    await call("DELETE", { titleId: a.id });
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {awards.map((a) => (
        // 外す×をバッジの中に入れる（Badge は子要素を受けるだけなので、同じ見た目の span で組む）
        <span
          key={a.id}
          className={cn(
            "inline-flex h-6 items-center gap-1 rounded-full pl-2 pr-1 text-caption font-medium ring-1 ring-inset [&_svg]:size-3.5",
            SPECIAL_AWARD_BADGE_CLASS,
          )}
        >
          <Trophy />
          {specialAwardLabel(a.note)}
          <button
            type="button"
            onClick={() => remove(a)}
            disabled={saving}
            aria-label={`${specialAwardLabel(a.note)}を外す`}
            title="外す"
            className="ml-0.5 inline-flex size-4 items-center justify-center rounded-full hover:bg-violet-200/60 disabled:opacity-50"
          >
            <X />
          </button>
        </span>
      ))}

      {hasPrize &&
        (adding ? (
          <form onSubmit={add} className="flex flex-wrap items-center gap-1.5">
            <Input
              size="sm"
              autoFocus
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="賞の名前（例: 西川剛史賞）"
              aria-label="審査員特別賞の賞の名前"
              maxLength={60}
              className="w-56"
            />
            <Button type="submit" variant="primary" size="sm" loading={saving} disabled={saving}>
              付ける
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() => {
                setAdding(false);
                setNote("");
                setError("");
              }}
            >
              やめる
            </Button>
          </form>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            icon={<Plus />}
            onClick={() => setAdding(true)}
            title="賞とあわせて贈る審査員特別賞（ダブル受賞）を付けます"
          >
            審査員特別賞
          </Button>
        ))}

      {error && <span className="text-caption text-danger">{error}</span>}
    </div>
  );
}
