import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getRoleFromRequest, getPermissions } from "@/lib/role";
import { getUserFromRequest } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { SPECIAL_AWARD_TITLE, specialAwardLabel } from "@/lib/prize-shared";

// 審査員特別賞の付け外し（EntryTitle の name="審査員特別賞"、賞の名前は note）。受賞の設定と同じ canSetPrize で守る。
// どれかの賞を受けた商品にだけ付けられる（賞とのダブル受賞）。1商品に複数付けてよい。
// POST { note } で付ける、DELETE { titleId } で外す。どちらも付いている審査員特別賞の一覧を返す。

const NOTE_MAX = 60;

async function guard(request: NextRequest, id: string) {
  const role = await getRoleFromRequest(request);
  if (!getPermissions(role).canSetPrize) {
    return {
      error: NextResponse.json({ success: false, message: "受賞設定の権限がありません" }, { status: 403 }),
    };
  }
  const entryId = parseInt(id);
  const entry = Number.isFinite(entryId)
    ? await prisma.entry.findUnique({
        where: { id: entryId },
        select: { id: true, productName: true, companyName: true, prizeLevel: true },
      })
    : null;
  if (!entry) {
    return {
      error: NextResponse.json({ success: false, message: "エントリーが見つかりません" }, { status: 404 }),
    };
  }
  return { entry };
}

function listOf(entryId: number) {
  return prisma.entryTitle.findMany({
    where: { entryId, name: SPECIAL_AWARD_TITLE },
    select: { id: true, note: true },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
  });
}

async function log(request: NextRequest, entry: { id: number; productName: string; companyName: string }, what: string) {
  const user = await getUserFromRequest(request);
  await writeAuditLog({
    userId: user?.userId,
    userEmail: user?.email,
    action: "special_award",
    target: "entry",
    targetId: String(entry.id),
    detail: `${entry.productName}（${entry.companyName}）: ${what}`,
  });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const g = await guard(request, id);
    if (g.error) return g.error;
    const { entry } = g;

    const body = await request.json().catch(() => ({}));
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (note.length > NOTE_MAX) {
      return NextResponse.json(
        { success: false, message: `賞の名前は${NOTE_MAX}文字までにしてください` },
        { status: 400 }
      );
    }
    if (!entry.prizeLevel) {
      return NextResponse.json(
        { success: false, message: "審査員特別賞は、受賞（銅賞〜最高金賞）が決まった商品にだけ付けられます" },
        { status: 400 }
      );
    }
    const dup = await prisma.entryTitle.findFirst({
      where: { entryId: entry.id, name: SPECIAL_AWARD_TITLE, note },
      select: { id: true },
    });
    if (dup) {
      return NextResponse.json(
        { success: false, message: `「${specialAwardLabel(note)}」はすでに付いています` },
        { status: 400 }
      );
    }

    // グランプリ（sortOrder 0）より後ろに並べる。取り込み（api/site/import/entry）と同じ 1
    await prisma.entryTitle.create({
      data: { entryId: entry.id, name: SPECIAL_AWARD_TITLE, note, sortOrder: 1 },
    });
    await log(request, entry, `${specialAwardLabel(note)}を付与`);

    return NextResponse.json({ success: true, specialAwards: await listOf(entry.id) });
  } catch (error) {
    console.error("Special award add error:", error);
    return NextResponse.json(
      { success: false, message: "審査員特別賞の保存中にエラーが発生しました" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const g = await guard(request, id);
    if (g.error) return g.error;
    const { entry } = g;

    const body = await request.json().catch(() => ({}));
    const titleId = Number(body.titleId);
    const title = Number.isFinite(titleId)
      ? await prisma.entryTitle.findFirst({
          where: { id: titleId, entryId: entry.id, name: SPECIAL_AWARD_TITLE },
          select: { id: true, note: true },
        })
      : null;
    if (!title) {
      return NextResponse.json(
        { success: false, message: "この審査員特別賞は見つかりません（もう外されているかもしれません）" },
        { status: 404 }
      );
    }

    await prisma.entryTitle.delete({ where: { id: title.id } });
    await log(request, entry, `${specialAwardLabel(title.note)}を取消`);

    return NextResponse.json({ success: true, specialAwards: await listOf(entry.id) });
  } catch (error) {
    console.error("Special award remove error:", error);
    return NextResponse.json(
      { success: false, message: "審査員特別賞の保存中にエラーが発生しました" },
      { status: 500 }
    );
  }
}
