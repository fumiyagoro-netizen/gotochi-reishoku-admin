import { prisma } from "@/lib/prisma";
import { notFound } from "next/navigation";
import { getCurrentRole, getPermissions } from "@/lib/role";
import { getCachedCurrentUser } from "@/lib/auth";
import { maskEntryPrivateFields } from "@/lib/entry-privacy";
import { EntryDetail } from "@/components/entry-detail";
import { GRAND_PRIX_TITLE, SPECIAL_AWARD_TITLE } from "@/lib/prize-shared";
import { invoiceStatusOf } from "@/lib/invoice-status-shared";
import { parseScores } from "@/lib/entry-score-shared";
import { resolveAwardYear } from "@/lib/award";
import { contextFromDetailParams, entryDetailQuery, entryListBack, entryNeighbors } from "@/lib/entry-nav";

// ブラウザタブの名前（layout の template で「| ご当地冷凍食品大賞」が付く）
export const metadata = { title: "エントリー詳細" };

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function EntryDetailPage({ params, searchParams }: Props) {
  const { id } = await params;
  const query = await searchParams;
  const entryId = parseInt(id);
  const entry = await prisma.entry.findUnique({
    where: { id: entryId },
    include: {
      images: { orderBy: { sortOrder: "asc" } },
      titles: { select: { id: true, name: true, note: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] },
    },
  });

  if (!entry) notFound();

  const role = await getCurrentRole();
  const perms = getPermissions(role);
  // getCachedCurrentUser is React cache()-wrapped (see src/lib/auth.ts) and
  // was already invoked once for this request by RootLayout, so this is not
  // an extra DB round trip. We only need it here for the actor's own userId
  // (to let EntryComments show a delete button on the current user's own
  // comments) — that is the viewer's own identity, not applicant data, so
  // it is not subject to the private-field masking below.
  const currentUser = await getCachedCurrentUser();

  // Comments are visible to every logged-in role, unlike the applicant's
  // private contact info, so no masking is needed here.
  const comments = await prisma.entryComment.findMany({
    where: { entryId },
    orderBy: { createdAt: "desc" },
  });

  // 採点表（1商品に1枚）。審査コメントと同じく、詳細を開ける人なら誰でも見られる
  const scoreRow = await prisma.entryScore.findUnique({ where: { entryId } });
  const score = scoreRow
    ? {
        scores: parseScores(scoreRow.scores).scores,
        total: scoreRow.total,
        updatedByName: scoreRow.updatedByName,
        updatedAt: scoreRow.updatedAt.toISOString(),
      }
    : null;

  // 請求状況は管理者だけ（canSeeInvoiceStatus）。見えない役割では読みもしない
  const [invoices, mark] = perms.canSeeInvoiceStatus
    ? await Promise.all([
        prisma.invoice.findMany({
          where: { entryId },
          orderBy: { issueDate: "desc" },
          select: { id: true, sentAt: true },
        }),
        // 手動の請求済みの印（既定では読まない列 — src/lib/prisma.ts）
        prisma.entry.findUnique({ where: { id: entryId }, select: { invoiceMarkedAt: true } }),
      ])
    : [null, null];
  const markedAt = mark?.invoiceMarkedAt ?? null;

  // viewer has canSeePrivateInfo=false and EntryDetail shows a masked
  // placeholder instead of the applicant's contact name / email / phone,
  // but Server Component props are shipped to the browser verbatim
  // regardless of what the UI renders — so the plaintext must never reach
  // the client component for viewer. Compute the masked display value here
  // and pass that instead. See src/lib/entry-privacy.ts.
  // 前へ／次へ。開いた一覧（from）と絞り込みを URL から読み、同じ条件・並び順で前後を決める（src/lib/entry-nav.ts）
  const ctx = contextFromDetailParams(query, perms.canSeeInvoiceStatus);
  const year = await resolveAwardYear(typeof query.year === "string" ? query.year : undefined);
  const neighbors = await entryNeighbors(ctx, entryId, entry.awardId);
  const detailQuery = entryDetailQuery(ctx, year);
  const nav = {
    prevHref: neighbors.prevId ? `/entries/${neighbors.prevId}${detailQuery}` : null,
    nextHref: neighbors.nextId ? `/entries/${neighbors.nextId}${detailQuery}` : null,
    position: neighbors.position,
    total: neighbors.total,
    back: entryListBack(ctx, year, neighbors.position),
  };

  const visibleEntry = perms.canSeePrivateInfo
    ? entry
    : maskEntryPrivateFields(entry);

  return (
    <EntryDetail
      // 次へで別の商品に移ったら、編集中の内容や選択状態を前の商品から持ち越さない
      key={entry.id}
      nav={nav}
      entry={visibleEntry}
      comments={comments.map((c) => ({
        id: c.id,
        userId: c.userId,
        authorName: c.authorName,
        body: c.body,
        createdAt: c.createdAt.toISOString(),
      }))}
      currentUserId={currentUser?.userId}
      score={score}
      grandPrix={entry.titles.some((t) => t.name === GRAND_PRIX_TITLE)}
      specialAwards={entry.titles
        .filter((t) => t.name === SPECIAL_AWARD_TITLE)
        .map((t) => ({ id: t.id, note: t.note }))}
      invoice={
        invoices
          ? {
              status: invoiceStatusOf(entry.reviewStatus, invoices, markedAt),
              latestId: invoices[0]?.id ?? null,
              // 送った請求書が無く、手動の印だけで請求済みになっている（＝取り消せる）
              manual: !!markedAt && !invoices.some((inv) => inv.sentAt),
            }
          : undefined
      }
    />
  );
}
