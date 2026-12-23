import { NextRequest, NextResponse } from "next/server";
import { getRoleFromRequest, getPermissions } from "@/lib/role";
import { getUserFromRequest } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { sendMarketingEmail, renderMarketingPreview, sendTestEmail } from "@/lib/email";
import { resolveEntrySegment, type EntrySegmentFilter } from "@/lib/entry-mail";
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

function parseFilter(body: Record<string, unknown>): EntrySegmentFilter {
  const awardIds = Array.isArray(body.awardIds)
    ? body.awardIds.map((v) => Number(v)).filter((n) => Number.isFinite(n))
    : [];
  const reviewStatuses = Array.isArray(body.reviewStatuses)
    ? (body.reviewStatuses as unknown[]).filter((v): v is string => typeof v === "string")
    : [];
  const prizeLevels = Array.isArray(body.prizeLevels)
    ? (body.prizeLevels as unknown[]).filter((v): v is string => typeof v === "string")
    : [];
  // 画面の「審査員特別賞」。true のときだけ絞る（古い画面から来て項目が無ければ絞らない）
  const specialAward = body.specialAward === true;
  return { awardIds, reviewStatuses, prizeLevels, specialAward };
}

// Separate delivery flow for award applicants (Entry), independent of the
// Contact/ContactList marketing flow at /api/contacts/send. Same underlying
// send engine (sendMarketingEmail/renderMarketingPreview/sendTestEmail) is
// reused so Suppression / Contact.subscribed / EmailLog behave identically.
export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  try {
    const role = await getRoleFromRequest(request);
    const perms = getPermissions(role);
    if (!perms.canSendEmail) {
      return NextResponse.json(
        { success: false, message: "メール配信は管理者のみ実行できます" },
        { status: 403 }
      );
    }

    const { body, files } = await readMailSendRequest(request);
    const { subject, html, defaultName, testEmail, preview, countOnly, withEmails, emails, chunk } = body as {
      subject?: string;
      html?: string;
      defaultName?: string;
      testEmail?: string;
      preview?: boolean;
      countOnly?: boolean;
      withEmails?: boolean;
      emails?: unknown;
      chunk?: unknown;
    };
    const filter = parseFilter(body);

    // Audience-size preview: no content required, just resolve the filter.
    // withEmails のときは宛先のメールアドレスも返す（添付ありの配信で、画面が宛先を
    // 分けて送るため。宛先は送信時にサーバがもう一度条件で絞り直す）。
    if (countOnly) {
      if (filter.awardIds.length === 0) {
        return NextResponse.json({ success: true, count: 0, ...(withEmails ? { emails: [] } : {}) });
      }
      const recipients = await resolveEntrySegment(filter);
      return NextResponse.json({
        success: true,
        count: recipients.length,
        ...(withEmails ? { emails: recipients.map((r) => r.email) } : {}),
      });
    }

    const { attachments, names: attachmentNames, error: attachmentError } = await readAttachments(files);
    if (attachmentError) {
      return NextResponse.json({ success: false, message: attachmentError }, { status: 400 });
    }

    if (!subject || !html) {
      return NextResponse.json(
        { success: false, message: "件名と本文は必須です" },
        { status: 400 }
      );
    }

    // Content preview: render sample-personalized subject/html, do not send anything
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
        action: "send_entry_email_test",
        target: "entry_segment",
        targetId: testEmail,
        detail:
          `応募者向けテスト送信「${subject}」宛先: ${testEmail}` +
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

    if (filter.awardIds.length === 0) {
      return NextResponse.json(
        { success: false, message: "年度を1つ以上選択してください" },
        { status: 400 }
      );
    }

    // 添付ありの配信は、画面が宛先（メールアドレス）を分けて何回かに分けて呼ぶ。
    // その回の宛先は、条件に合う人のうち指定されたアドレスだけ（条件外のアドレスは送らない）。
    let chunkInfo: ChunkInfo | null = null;
    if (attachments.length > 0) {
      chunkInfo = parseChunk(chunk, emails);
      if (!chunkInfo) {
        return NextResponse.json({ success: false, message: INVALID_CHUNK_MESSAGE }, { status: 400 });
      }
    }
    const chunkEmails = chunkInfo
      ? new Set((emails as unknown[]).filter((e): e is string => typeof e === "string"))
      : null;

    const segment = await resolveEntrySegment(filter);
    const recipients = chunkEmails ? segment.filter((r) => chunkEmails.has(r.email)) : segment;

    // 分割送信の途中の回で、全員が条件から外れていた場合は 0 件として次へ進める
    if (recipients.length === 0 && chunkInfo) {
      return NextResponse.json({
        success: true,
        message: "0件送信しました",
        remaining: [],
        result: { sent: 0, failed: 0, skipped: 0, alreadySent: 0 },
      });
    }

    if (recipients.length === 0) {
      return NextResponse.json(
        { success: false, message: "送信対象の応募者が見つかりません" },
        { status: 400 }
      );
    }

    const user = await getUserFromRequest(request);
    const sentBy = user?.email || "";

    const result = await sendMarketingEmail({
      // name/company come straight from the matched Entry (see entry-mail.ts),
      // not from Contact — applicant merge tags are always filled from
      // application data, independent of Contact sync state.
      recipients: recipients.map((r) => ({ email: r.email, name: r.name, company: r.company })),
      subject,
      html,
      sentBy,
      defaultName,
      attachments,
      idempotencyPrefix: chunkInfo ? `entries-send:${chunkInfo.sendId}` : undefined,
      deadline: chunkInfo ? startedAt + ONE_BY_ONE_TIME_BUDGET_MS : undefined,
    });

    // 途中で止めた分（時間の目安を超えた／続けても失敗する理由があった）の宛先を、画面が次に送れるよう返す
    const remaining = result.stopped?.unsentEmails ?? [];
    const stopNote = result.stopped
      ? result.stopped.reason === "time"
        ? `、時間の都合で${remaining.length}件を次の回へ`
        : `、途中で停止: ${result.stopped.message}（未送信${remaining.length}件）`
      : "";
    const alreadyNote = result.alreadySent ? `、前の回で送信済み${result.alreadySent}件` : "";

    const filterSummary = `年度:${filter.awardIds.join(",")} 審査状況:${
      filter.reviewStatuses.length ? filter.reviewStatuses.join(",") : "指定なし"
    } 受賞枠:${filter.prizeLevels.length ? filter.prizeLevels.join(",") : "指定なし"}${
      filter.specialAward ? " 受賞枠に審査員特別賞を含む" : ""
    }`;

    await writeAuditLog({
      userId: user?.userId,
      userEmail: user?.email,
      action: "send_entry_email",
      target: "entry_segment",
      targetId: filter.awardIds.join(","),
      detail:
        `件名「${subject}」${chunkInfo ? chunkAuditNote(chunkInfo, attachmentNames) : ""}[${filterSummary}]: ` +
        `${result.sent}件送信、${result.failed}件失敗、${result.skipped}件スキップ${alreadyNote}${stopNote}`,
    });

    const resultBody = {
      sent: result.sent,
      failed: result.failed,
      skipped: result.skipped,
      alreadySent: result.alreadySent ?? 0,
    };

    if (result.stopped?.reason === "error") {
      return NextResponse.json(
        { success: false, message: result.stopped.message, result: resultBody },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      message: `${result.sent}件送信しました（失敗${result.failed}件、スキップ${result.skipped}件）`,
      remaining,
      result: resultBody,
    });
  } catch (error) {
    console.error("Send entry segment email error:", error);
    return NextResponse.json(
      { success: false, message: "送信処理中にエラーが発生しました" },
      { status: 500 }
    );
  }
}
