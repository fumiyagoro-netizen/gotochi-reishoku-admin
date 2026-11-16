import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getPermissions, getRoleFromRequest } from "@/lib/role";
import { getUserFromRequest } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import {
  SCORE_TOTAL_MAX,
  filledCount,
  parseScores,
  sumScores,
} from "@/lib/entry-score-shared";

/**
 * PUT /api/entries/[id]/score — 採点表を保存する（1商品に1枚。誰が保存しても同じ1枚を上書き）。
 * body: { scores: { 項目キー: 0〜10 の整数 | null } }。全項目が空なら採点表を消す。
 *
 * 書けるのは審査コメントを書ける人（canReviewComment = 管理者・代表者・審査員）。
 * 読むのは詳細を開ける人全員（src/app/entries/[id]/page.tsx）。
 * PDF・Excel のダウンロードには出さない（それらのルートはこの表を読まない）。
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const role = await getRoleFromRequest(request);
  if (!getPermissions(role).canReviewComment) {
    return NextResponse.json(
      { success: false, message: "採点する権限がありません" },
      { status: 403 },
    );
  }
  const user = await getUserFromRequest(request);

  const { id } = await params;
  const entryId = parseInt(id, 10);
  if (Number.isNaN(entryId)) {
    return NextResponse.json(
      { success: false, message: "不正な指定です" },
      { status: 400 },
    );
  }

  const body = await request.json().catch(() => null);
  const { scores, invalid } = parseScores(body?.scores);
  if (invalid.length) {
    return NextResponse.json(
      {
        success: false,
        message: `0〜10の整数で入力してください（${invalid.join("・")}）`,
      },
      { status: 400 },
    );
  }

  const entry = await prisma.entry.findUnique({
    where: { id: entryId },
    select: { productName: true, companyName: true },
  });
  if (!entry) {
    return NextResponse.json(
      { success: false, message: "エントリーが見つかりません" },
      { status: 404 },
    );
  }

  const label = `${entry.productName}（${entry.companyName}）`;

  if (filledCount(scores) === 0) {
    await prisma.entryScore.deleteMany({ where: { entryId } });
    await writeAuditLog({
      userId: user?.userId,
      userEmail: user?.email,
      action: "score",
      target: "entry",
      targetId: String(entryId),
      detail: `${label}の採点を消去`,
    });
    return NextResponse.json({ success: true, score: null });
  }

  // 保存した人の名前を残す（審査コメントと同じく、ユーザー削除後も表示できるように）
  let updatedByName = user?.email ?? "";
  if (user?.userId) {
    const dbUser = await prisma.user.findUnique({
      where: { id: user.userId },
      select: { name: true, email: true },
    });
    updatedByName = dbUser?.name || dbUser?.email || updatedByName;
  }

  const total = sumScores(scores);
  const data = {
    scores,
    total,
    updatedById: user?.userId ?? null,
    updatedByName,
  };
  const saved = await prisma.entryScore.upsert({
    where: { entryId },
    create: { entryId, ...data },
    update: data,
  });

  await writeAuditLog({
    userId: user?.userId,
    userEmail: user?.email,
    action: "score",
    target: "entry",
    targetId: String(entryId),
    detail: `${label}の採点を保存（合計 ${total}/${SCORE_TOTAL_MAX}点・${filledCount(scores)}項目入力）`,
  });

  return NextResponse.json({
    success: true,
    score: {
      scores,
      total: saved.total,
      updatedByName: saved.updatedByName,
      updatedAt: saved.updatedAt.toISOString(),
    },
  });
}
