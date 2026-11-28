import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { handleFormSubmission } from "@/lib/form";
import { TURNSTILE_FAILED_MESSAGE, turnstileEnabled, verifyTurnstile } from "@/lib/turnstile";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Route segment is named [id] to match sibling admin routes under
    // /api/forms/[id]/* (Next.js requires one dynamic segment name per level).
    // The value itself is still the form's slug, not its numeric id.
    const { id: slug } = await params;

    const form = await prisma.form.findUnique({ where: { slug } });
    if (!form || form.status !== "published") {
      return NextResponse.json(
        { success: false, message: "このフォームは現在受け付けておりません" },
        { status: 404 }
      );
    }

    const body = await request.json();
    const answers = body.answers || {};

    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "";

    // 「ロボットではありません」の確認（Cloudflare Turnstile — src/lib/turnstile.ts）。
    // 2026-11 に説明会フォームへ機械的な送信が続き、他人のアドレスへ自動返信が届いたり
    // 配信リストに購読中として入ったりしたため。入力チェックより前に置き、確認が通らない
    // 送信は回答も連絡先も作らず、メールも出さない。
    if (turnstileEnabled() && !(await verifyTurnstile(body.turnstileToken, ip))) {
      return NextResponse.json(
        { success: false, message: TURNSTILE_FAILED_MESSAGE, code: "turnstile" },
        { status: 400 }
      );
    }

    await handleFormSubmission(form, answers, ip);

    return NextResponse.json({
      success: true,
      thankYouMessage: form.thankYouMessage || "送信ありがとうございました。",
    });
  } catch (error) {
    console.error("Form submit error:", error);
    const message = error instanceof Error ? error.message : "送信に失敗しました";
    return NextResponse.json({ success: false, message }, { status: 400 });
  }
}
