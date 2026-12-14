import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getRoleFromRequest, getPermissions } from "@/lib/role";
import { getUserFromRequest } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { sendMarketingEmail, renderMarketingPreview, sendTestEmail } from "@/lib/email";
import {
  INVALID_CHUNK_MESSAGE,
  ONE_BY_ONE_TIME_BUDGET_MS,
  chunkAuditNote,
  parseChunk,
  readAttachments,
  readMailSendRequest,
  type ChunkInfo,
} from "@/lib/mail-send-request";

// 添付ありの配信は 1 通ずつ送るため時間がかかる。画面側が宛先を分けて呼び、
// 1 回は ONE_BY_ONE_TIME_BUDGET_MS を目安に切り上げるので、この時間に収まる。
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  try {
    const role = await getRoleFromRequest(request);
    const perms = getPermissions(role);
    // editor already fails canSendEmail today, but canManageContacts is
    // checked too so this route stays blocked for anyone outside the
    // contacts feature even if canSendEmail is ever granted more broadly.
    if (!perms.canManageContacts || !perms.canSendEmail) {
      return NextResponse.json(
        { success: false, message: "メール配信は管理者のみ実行できます" },
        { status: 403 }
      );
    }

    const { body, files } = await readMailSendRequest(request);
    const { contactIds, listId, listIds, excludeListIds, defaultName, testEmail, preview, chunk } = body as {
      contactIds?: unknown;
      listId?: unknown;
      listIds?: unknown;
      excludeListIds?: unknown;
      defaultName?: string;
      testEmail?: string;
      preview?: boolean;
      chunk?: unknown;
    };
    const subject = typeof body.subject === "string" ? body.subject : "";
    const html = typeof body.html === "string" ? body.html : "";

    const { attachments, names: attachmentNames, error: attachmentError } = await readAttachments(files);
    if (attachmentError) {
      return NextResponse.json({ success: false, message: attachmentError }, { status: 400 });
    }

    // Accept either `listIds` (array, current UI) or the legacy singular
    // `listId` for backward compatibility with any other callers.
    const toIdList = (value: unknown): number[] =>
      (Array.isArray(value) ? value : [])
        .map((id: unknown) => parseInt(String(id), 10))
        .filter((id: number) => !Number.isNaN(id));

    const listIdList: number[] = toIdList(
      Array.isArray(listIds) ? listIds : listId != null ? [listId] : []
    );

    // 配信ごとの除外リスト。宛先の指定方法（リスト／個別選択）とは独立に効かせる
    // ので、下の where では送信先の条件と AND で組み合わせる。除外は常に勝つ:
    // 同じリストを宛先と除外の両方に指定すれば送信対象は 0 件になる。画面側は
    // 送信前に実際の件数を出すので、その状態は押す前に分かる。
    const excludeListIdList: number[] = toIdList(excludeListIds);

    if (!subject || !html) {
      return NextResponse.json(
        { success: false, message: "件名と本文は必須です" },
        { status: 400 }
      );
    }

    // Preview: render sample-personalized subject/html, do not send anything
    if (preview) {
      const renderedPreview = await renderMarketingPreview({ subject, html, defaultName });
      return NextResponse.json({ success: true, preview: renderedPreview });
    }

    // Test send: single email to testEmail with sample merge-tag data
    if (testEmail) {
      const user = await getUserFromRequest(request);
      const testResult = await sendTestEmail({
        to: testEmail,
        subject,
        html,
        defaultName,
        sentBy: user?.email || "",
        attachments,
      });

      await writeAuditLog({
        userId: user?.userId,
        userEmail: user?.email,
        action: "send_email_test",
        target: "contact",
        targetId: testEmail,
        detail:
          `テスト送信「${subject}」宛先: ${testEmail}` +
          (attachments.length > 0 ? `（添付: ${attachmentNames}）` : ""),
      });

      if (!testResult.success) {
        return NextResponse.json(
          { success: false, message: "テスト送信に失敗しました" },
          { status: 500 }
        );
      }

      return NextResponse.json({ success: true, message: "テスト送信しました" });
    }

    if ((!Array.isArray(contactIds) || contactIds.length === 0) && listIdList.length === 0) {
      return NextResponse.json(
        { success: false, message: "送信先を選択してください" },
        { status: 400 }
      );
    }

    // 添付ありの配信は、画面が宛先を ATTACHMENT_SEND_CHUNK_SIZE 件ずつの contactIds に
    // 分けて何回かに分けて呼ぶ（1 通ずつ送るので、全員分を 1 回で送ると時間切れになる）。
    // sendId は 1 回の配信で共通の値で、二重送信を防ぐ鍵と操作履歴に使う。
    let chunkInfo: ChunkInfo | null = null;
    if (attachments.length > 0) {
      chunkInfo = parseChunk(chunk, contactIds);
      if (!chunkInfo || listIdList.length > 0) {
        return NextResponse.json({ success: false, message: INVALID_CHUNK_MESSAGE }, { status: 400 });
      }
    }

    // `some` + `in` matches contacts belonging to any of the selected lists,
    // and Contact.findMany naturally dedupes at the contact level, so a
    // contact in multiple selected lists is still only fetched (and sent to) once.
    const targetWhere =
      listIdList.length > 0
        ? { memberships: { some: { listId: { in: listIdList } } } }
        : { id: { in: (contactIds as (number | string)[]).map(Number) } };

    const where =
      excludeListIdList.length > 0
        ? {
            AND: [
              targetWhere,
              { NOT: { memberships: { some: { listId: { in: excludeListIdList } } } } },
            ],
          }
        : targetWhere;

    // 除外して何件減ったかを記録・表示するため、除外前の件数も数えておく。
    const [contacts, targetTotal] = await Promise.all([
      prisma.contact.findMany({ where, select: { id: true, email: true, name: true } }),
      excludeListIdList.length > 0
        ? prisma.contact.count({ where: targetWhere })
        : Promise.resolve(0),
    ]);

    const excludedCount =
      excludeListIdList.length > 0 ? targetTotal - contacts.length : 0;

    // 分割送信の途中の回で、全員が除外・削除済みだった場合は 0 件として次へ進める
    if (contacts.length === 0 && chunkInfo) {
      return NextResponse.json({
        success: true,
        message: "0件送信しました",
        result: { sent: 0, failed: 0, skipped: 0, excluded: excludedCount },
      });
    }

    if (contacts.length === 0) {
      return NextResponse.json(
        {
          success: false,
          message:
            excludeListIdList.length > 0
              ? "除外リストを適用した結果、送信対象が0件になりました"
              : "送信対象の連絡先が見つかりません",
        },
        { status: 400 }
      );
    }

    const user = await getUserFromRequest(request);
    const sentBy = user?.email || "";

    const result = await sendMarketingEmail({
      recipients: contacts.map((c) => ({ email: c.email, name: c.name })),
      subject,
      html,
      sentBy,
      defaultName,
      attachments,
      idempotencyPrefix: chunkInfo ? `contacts-send:${chunkInfo.sendId}` : undefined,
      deadline: chunkInfo ? startedAt + ONE_BY_ONE_TIME_BUDGET_MS : undefined,
    });

    // 途中で止めた分（時間の目安を超えた／続けても失敗する理由があった）の宛先を、画面が次に送れるよう id で返す
    const idByEmail = new Map(contacts.map((c) => [c.email, c.id]));
    const remaining = (result.stopped?.unsentEmails ?? [])
      .map((email) => idByEmail.get(email))
      .filter((id): id is number => id != null);
    const stopNote = result.stopped
      ? result.stopped.reason === "time"
        ? `、時間の都合で${remaining.length}件を次の回へ`
        : `、途中で停止: ${result.stopped.message}（未送信${remaining.length}件）`
      : "";
    const alreadyNote = result.alreadySent ? `、前の回で送信済み${result.alreadySent}件` : "";

    await writeAuditLog({
      userId: user?.userId,
      userEmail: user?.email,
      action: "send_email",
      target: "contact",
      targetId:
        listIdList.length > 0
          ? `list:${listIdList.join(",")}`
          : (contactIds as (number | string)[]).join(","),
      detail:
        `件名「${subject}」` +
        (chunkInfo
          ? chunkAuditNote(chunkInfo, attachmentNames)
          : "") +
        `: ${result.sent}件送信、${result.failed}件失敗、${result.skipped}件スキップ${alreadyNote}${stopNote}` +
        (excludeListIdList.length > 0
          ? `、除外リスト(${excludeListIdList.join(",")})で${excludedCount}件除外`
          : ""),
    });

    if (result.stopped?.reason === "error") {
      return NextResponse.json(
        {
          success: false,
          message: result.stopped.message,
          result: { sent: result.sent, failed: result.failed, skipped: result.skipped, alreadySent: result.alreadySent ?? 0 },
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      // 添付ありの分割送信で、時間の都合で送り残した宛先（画面が次の回として送る）
      remaining,
      success: true,
      message:
        `${result.sent}件送信しました（失敗${result.failed}件、スキップ${result.skipped}件` +
        (excludeListIdList.length > 0 ? `、除外${excludedCount}件` : "") +
        "）",
      result: {
        sent: result.sent,
        failed: result.failed,
        skipped: result.skipped,
        alreadySent: result.alreadySent ?? 0,
        excluded: excludedCount,
      },
    });
  } catch (error) {
    console.error("Send marketing email error:", error);
    return NextResponse.json(
      { success: false, message: "送信処理中にエラーが発生しました" },
      { status: 500 }
    );
  }
}
