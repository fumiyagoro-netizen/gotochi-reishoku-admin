import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getRoleFromRequest, getPermissions } from "@/lib/role";
import { getUserFromRequest } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { GRAND_PRIX_PRIZE_LEVEL, GRAND_PRIX_TITLE, SPECIAL_AWARD_TITLE } from "@/lib/prize-shared";
import { sendEmail } from "@/lib/email";
import { ITEM_ARRIVAL_LABELS, parseItemArrivalStatuses } from "@/lib/item-arrival-shared";

const REVIEW_LABELS: Record<string, string> = {
  rejected: "選外",
  first_passed: "1次審査通過",
  second_passed: "2次審査通過",
};

function formatItemArrivalStatuses(raw: string): string {
  const tags = parseItemArrivalStatuses(raw);
  if (tags.length === 0) return "なし";
  return tags.map((s) => ITEM_ARRIVAL_LABELS[s as keyof typeof ITEM_ARRIVAL_LABELS] || s).join("、");
}

const EDITABLE_FIELDS = [
  "companyName",
  "department",
  "contactLastName",
  "contactFirstName",
  "email",
  "phone",
  "productName",
  "productCategory",
  "price",
  "purchaseLocation",
  "referenceUrl",
  "tradeShowExhibition",
  "retailPartnership",
  "localAppeal",
  "tasteAppeal",
  "packageAppeal",
  "cookingMethod",
  "otherAppeal",
  "bacteriaInspection",
  "expirationInspection",
  "manufacturingLicense",
  "entryProductLicense",
  "hygieneManager",
  "referralSource",
  "remarks",
  "prizeLevel",
  "reviewStatus",
  "itemArrivalStatus",
];

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const role = await getRoleFromRequest(request);
    const perms = getPermissions(role);
    const body = await request.json();

    // 商品到着だけの更新（itemArrivalStatus 1項目のみ）は、エントリー本文の編集
    // 権限ではなく下の canSetItemArrival で判定する。商品到着は代表者・編集者が
    // 日々記録する運用で、エントリーの内容を書き換える行為とは別物だから
    // （/api/entries/bulk-item-arrival が canSetItemArrival だけを見ているのと揃える）。
    // EDITABLE_FIELDS に無いキーは下の組み立てで無視されるので、判定もそれに合わせる。
    const touchedFields = EDITABLE_FIELDS.filter((key) => key in body);
    const itemArrivalOnly =
      touchedFields.length === 1 && touchedFields[0] === "itemArrivalStatus";

    if (!itemArrivalOnly && !perms.canEditEntry) {
      return NextResponse.json(
        { success: false, message: "編集権限がありません" },
        { status: 403 }
      );
    }

    if ("prizeLevel" in body && !perms.canSetPrize) {
      return NextResponse.json(
        { success: false, message: "受賞設定の権限がありません" },
        { status: 403 }
      );
    }

    if ("reviewStatus" in body && !perms.canSetPrize) {
      return NextResponse.json(
        { success: false, message: "審査状況設定の権限がありません" },
        { status: 403 }
      );
    }

    // Deliberately a separate check from reviewStatus/prizeLevel above (both
    // gated by canSetPrize) — itemArrivalStatus is gated by canSetItemArrival
    // instead, which editor has and canSetPrize does not. Do not fold this
    // into the canSetPrize checks: doing so would either lock editor out of
    // recording item arrival, or (worse) accidentally grant editor
    // reviewStatus/prizeLevel access.
    if ("itemArrivalStatus" in body && !perms.canSetItemArrival) {
      return NextResponse.json(
        { success: false, message: "商品到着設定の権限がありません" },
        { status: 403 }
      );
    }

    const { id } = await params;
    const entryId = parseInt(id);

    const entry = await prisma.entry.findUnique({ where: { id: entryId } });
    if (!entry) {
      return NextResponse.json(
        { success: false, message: "エントリーが見つかりません" },
        { status: 404 }
      );
    }

    const data: Record<string, string> = {};
    const changes: string[] = [];
    for (const key of EDITABLE_FIELDS) {
      if (key in body) {
        const oldVal = String((entry as Record<string, unknown>)[key] || "");
        const newVal = String(body[key]);
        if (oldVal !== newVal) {
          // itemArrivalStatus is recorded in the audit log using its
          // Japanese labels (matching how REVIEW_LABELS is used for the
          // reviewStatus admin-notification email below), instead of the
          // raw "second_arrived,final_arrived" tag string every other
          // EDITABLE_FIELDS entry logs as-is.
          if (key === "itemArrivalStatus") {
            changes.push(
              `商品到着: "${formatItemArrivalStatuses(oldVal)}" → "${formatItemArrivalStatuses(newVal)}"`
            );
          } else {
            changes.push(`${key}: "${oldVal}" → "${newVal}"`);
          }
        }
        data[key] = newVal;
      }
    }

    const updated = await prisma.entry.update({
      where: { id: entryId },
      data,
    });

    // グランプリは最高金賞の中の1品（src/app/api/entries/[id]/grand-prix）。最高金賞から外したら称号も外す
    if ("prizeLevel" in body && data.prizeLevel !== GRAND_PRIX_PRIZE_LEVEL) {
      const removed = await prisma.entryTitle.deleteMany({ where: { entryId, name: GRAND_PRIX_TITLE } });
      if (removed.count > 0) changes.push("グランプリ: 取消（最高金賞ではなくなったため）");
    }
    // 審査員特別賞はどれかの賞とのダブル受賞。受賞を取り消したら一緒に外す（賞が変わるだけなら残す）
    if ("prizeLevel" in body && !data.prizeLevel) {
      const removed = await prisma.entryTitle.deleteMany({ where: { entryId, name: SPECIAL_AWARD_TITLE } });
      if (removed.count > 0) changes.push(`審査員特別賞: ${removed.count}件取消（受賞を取り消したため）`);
    }

    // Audit log
    const user = await getUserFromRequest(request);
    if (changes.length > 0) {
      const isPrize = "prizeLevel" in body && Object.keys(body).length === 1;
      const isReview = "reviewStatus" in body && Object.keys(body).length === 1;
      const isItemArrival = "itemArrivalStatus" in body && Object.keys(body).length === 1;
      await writeAuditLog({
        userId: user?.userId,
        userEmail: user?.email,
        action: isPrize ? "prize" : isReview ? "review" : isItemArrival ? "item_arrival" : "update",
        target: "entry",
        targetId: String(entryId),
        detail: `${entry.productName}（${entry.companyName}）: ${changes.join(", ")}`,
      });
    }

    // Send admin notification when review status changes
    if ("reviewStatus" in body && body.reviewStatus !== entry.reviewStatus) {
      const award = await prisma.award.findUnique({
        where: { id: entry.awardId },
        select: { name: true, notifyEmails: true },
      });
      if (award?.notifyEmails) {
        const adminEmails = award.notifyEmails.split(",").map((e: string) => e.trim()).filter(Boolean);
        if (adminEmails.length > 0) {
          const newStatuses = body.reviewStatus
            ? body.reviewStatus.split(",").filter(Boolean).map((s: string) => REVIEW_LABELS[s] || s).join("、")
            : "なし";
          const oldStatuses = entry.reviewStatus
            ? entry.reviewStatus.split(",").filter(Boolean).map((s: string) => REVIEW_LABELS[s] || s).join("、")
            : "なし";
          const changedBy = user?.email || "不明";

          await sendEmail({
            to: adminEmails,
            subject: `【審査状況変更】${entry.productName}（${entry.companyName}）`,
            sentBy: user?.email || "",
            html: `
              <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
                <h2 style="color: #4338ca; border-bottom: 2px solid #4338ca; padding-bottom: 10px;">
                  審査状況変更通知
                </h2>
                <p>${award.name}のエントリーの審査状況が変更されました。</p>
                <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
                  <tr style="background: #f3f4f6;">
                    <td style="padding: 10px; border: 1px solid #e5e7eb; font-weight: bold; width: 140px;">商品名</td>
                    <td style="padding: 10px; border: 1px solid #e5e7eb;">${entry.productName}</td>
                  </tr>
                  <tr>
                    <td style="padding: 10px; border: 1px solid #e5e7eb; font-weight: bold;">企業名</td>
                    <td style="padding: 10px; border: 1px solid #e5e7eb;">${entry.companyName}</td>
                  </tr>
                  <tr style="background: #f3f4f6;">
                    <td style="padding: 10px; border: 1px solid #e5e7eb; font-weight: bold;">変更前</td>
                    <td style="padding: 10px; border: 1px solid #e5e7eb;">${oldStatuses}</td>
                  </tr>
                  <tr>
                    <td style="padding: 10px; border: 1px solid #e5e7eb; font-weight: bold;">変更後</td>
                    <td style="padding: 10px; border: 1px solid #e5e7eb; color: #4338ca; font-weight: bold;">${newStatuses}</td>
                  </tr>
                  <tr style="background: #f3f4f6;">
                    <td style="padding: 10px; border: 1px solid #e5e7eb; font-weight: bold;">変更者</td>
                    <td style="padding: 10px; border: 1px solid #e5e7eb;">${changedBy}</td>
                  </tr>
                </table>
                <p style="font-size: 14px;">
                  <a href="https://dashboard.gotouchireisyoku.com/entries/${entryId}" style="color: #4338ca;">管理画面で確認 →</a>
                </p>
              </div>
            `,
          });
        }
      }
    }

    return NextResponse.json({ success: true, entry: updated });
  } catch (error) {
    console.error("Update error:", error);
    return NextResponse.json(
      { success: false, message: "更新に失敗しました" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const role = await getRoleFromRequest(request);
    const perms = getPermissions(role);

    if (!perms.canDelete) {
      return NextResponse.json(
        { success: false, message: "削除権限がありません" },
        { status: 403 }
      );
    }

    const { id } = await params;
    const entryId = parseInt(id);

    const entry = await prisma.entry.findUnique({ where: { id: entryId } });
    if (!entry) {
      return NextResponse.json(
        { success: false, message: "エントリーが見つかりません" },
        { status: 404 }
      );
    }

    // 請求書はエントリーを参照しており、Invoice.entry には onDelete が無い
    // ため、紐づく請求書があると delete は外部キー制約で落ちる。そのままだと
    // 「削除中にエラーが発生しました」としか出ず理由が分からないので、先に
    // 確認して何が起きているかと次にどうすればよいかを返す。
    //
    // 請求書ごと消す（Cascade）にはしていない: 取引先に送付済みの税務書類で、
    // エントリー削除の巻き添えで控えを失ってよいものではない。消す必要がある
    // ときは請求書を先に削除してもらう＝意図的な操作にする。
    const invoices = await prisma.invoice.findMany({
      where: { entryId },
      select: { invoiceNo: true },
      orderBy: { id: "asc" },
    });
    if (invoices.length > 0) {
      return NextResponse.json(
        {
          success: false,
          message: `請求書（${invoices
            .map((i) => i.invoiceNo)
            .join("、")}）が発行されているため削除できません。削除する場合は先に請求書を削除してください。`,
        },
        { status: 409 }
      );
    }

    await prisma.entry.delete({ where: { id: entryId } });

    // Audit log
    const user = await getUserFromRequest(request);
    await writeAuditLog({
      userId: user?.userId,
      userEmail: user?.email,
      action: "delete",
      target: "entry",
      targetId: String(entryId),
      detail: `${entry.productName}（${entry.companyName}）を削除`,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Delete error:", error);
    return NextResponse.json(
      { success: false, message: "削除中にエラーが発生しました" },
      { status: 500 }
    );
  }
}
