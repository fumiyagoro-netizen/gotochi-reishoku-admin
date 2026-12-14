import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { prisma } from "@/lib/prisma";
import { getRoleFromRequest, getPermissions } from "@/lib/role";
import { getUserFromRequest } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";

const SOURCE_LABELS: Record<string, string> = {
  entry: "エントリー",
  csv: "CSV取り込み",
  manual: "手入力",
  form: "フォーム",
};

function jstDateTime(d: Date | null | undefined) {
  if (!d) return "";
  return d.toLocaleString("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// GET: メール配信リストの購読中の連絡先を Excel で出す。
// ?listId=N でそのリストの人だけ（なければ全連絡先）。
// 配信停止の人（subscribed=false、または Suppression に載っているアドレス）は入れない —
// ファイルを別の配信サービスに取り込んでも、配信停止した人に届かないようにするため（依頼者の決定）。
export async function GET(request: NextRequest) {
  const role = await getRoleFromRequest(request);
  const perms = getPermissions(role);
  // 連絡先一覧を見られる人（canManageContacts＋canSeePrivateInfo）のうち、ダウンロードできる人
  if (!perms.canManageContacts || !perms.canSeePrivateInfo || !perms.canDownload) {
    return NextResponse.json({ success: false, message: "ダウンロード権限がありません" }, { status: 403 });
  }

  const listParam = request.nextUrl.searchParams.get("listId");
  const listId = listParam ? parseInt(listParam, 10) : null;
  if (listParam && (listId === null || Number.isNaN(listId))) {
    return NextResponse.json({ success: false, message: "リストの指定が正しくありません" }, { status: 400 });
  }

  try {
    const list = listId
      ? await prisma.contactList.findUnique({ where: { id: listId }, select: { id: true, name: true } })
      : null;
    if (listId && !list) {
      return NextResponse.json({ success: false, message: "リストが見つかりません" }, { status: 404 });
    }

    const contacts = await prisma.contact.findMany({
      where: {
        subscribed: true,
        ...(listId ? { memberships: { some: { listId } } } : {}),
      },
      orderBy: { createdAt: "asc" },
      include: {
        memberships: {
          include: { list: { select: { id: true, name: true } } },
          orderBy: { addedAt: "asc" },
        },
      },
    });

    // 購読中のままでも、配信停止の記録に載っているアドレスは送信されない（src/lib/email.ts）ので外す
    const suppressed = new Set(
      (
        await prisma.suppression.findMany({
          where: { email: { in: contacts.map((c) => c.email) } },
          select: { email: true },
        })
      ).map((s) => s.email),
    );
    const rows = contacts.filter((c) => !suppressed.has(c.email));

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet((list?.name || "全連絡先").replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
    sheet.columns = [
      { header: "メールアドレス", key: "email", width: 32 },
      { header: "お名前", key: "name", width: 18 },
      { header: "企業名", key: "companyName", width: 28 },
      { header: "電話番号", key: "phone", width: 16 },
      { header: "所属リスト", key: "lists", width: 32 },
      ...(list ? [{ header: "このリストに追加した日時", key: "addedAt", width: 20 }] : []),
      { header: "登録元", key: "source", width: 12 },
      { header: "配信の同意日時", key: "optInAt", width: 20 },
      { header: "登録日時", key: "createdAt", width: 20 },
    ];
    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true, size: 10 };
    headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EDF5" } };
    headerRow.alignment = { vertical: "middle" };
    headerRow.height = 24;

    for (const c of rows) {
      const row = sheet.addRow({
        email: c.email,
        name: c.name,
        companyName: c.companyName,
        phone: c.phone,
        lists: c.memberships.map((m) => m.list.name).join("、"),
        addedAt: list ? jstDateTime(c.memberships.find((m) => m.listId === list.id)?.addedAt) : undefined,
        source: SOURCE_LABELS[c.source] ?? c.source,
        optInAt: jstDateTime(c.optInAt),
        createdAt: jstDateTime(c.createdAt),
      });
      row.font = { size: 10 };
      row.alignment = { vertical: "middle" };
    }

    const buffer = await workbook.xlsx.writeBuffer();

    const user = await getUserFromRequest(request);
    await writeAuditLog({
      userId: user?.userId,
      userEmail: user?.email,
      action: "download",
      target: "contact",
      targetId: list ? String(list.id) : undefined,
      detail: `メール配信リスト「${list?.name ?? "全連絡先"}」の購読中 ${rows.length}件をダウンロード`,
    });

    const jstDate = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Tokyo" }).replace(/-/g, "");
    const label = (list?.name || "全連絡先").replace(/[\\/:*?"<>|]/g, "_");
    const filename = `配信リスト_${label}_${jstDate}.xlsx`;
    const asciiFallback = `contacts_${list ? `list${list.id}` : "all"}_${jstDate}.xlsx`;

    return new NextResponse(buffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Contacts export error:", error);
    return NextResponse.json({ success: false, message: "ダウンロードに失敗しました" }, { status: 500 });
  }
}
