import { prisma } from "@/lib/prisma";
import { resolveAwardId, resolveAwardYear } from "@/lib/award";
import Link from "next/link";
import { PRIZE_LEVELS, PRIZE_DOT_CLASS, GRAND_PRIX_TITLE, SPECIAL_AWARD_TITLE, isPrizeLevel } from "@/lib/prize-shared";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { FilterTile } from "@/components/ui/filter-tile";
import { Table, Th, Td, Tr, Thumb } from "@/components/ui/table";
import { Badge, GrandPrixBadge, PrizeBadge, SpecialAwardBadge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination } from "@/components/ui/pagination";
import { awardsContext, compareAwards, entryDetailQuery, entryListWhere } from "@/lib/entry-nav";
import { Trophy } from "@/components/ui/icons";

export const dynamic = "force-dynamic";

export const metadata = { title: "受賞一覧" };

interface Props {
  searchParams: Promise<{
    prize?: string;
    page?: string;
    year?: string;
  }>;
}

const PAGE_SIZE = 20;

// 表内リンク。Td primary の font-medium を引き継ぎ、色だけアクセントにする
const LINK_CLASS =
  "text-accent hover:underline rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40";

export default async function AwardsPage({ searchParams }: Props) {
  const params = await searchParams;
  // 絞り込み条件と並び順は詳細の「前へ／次へ」と共通（src/lib/entry-nav.ts）
  const ctx = awardsContext(params);
  const prizeFilter = ctx.prize;
  const page = Math.max(1, parseInt(params.page || "1"));
  const awardId = await resolveAwardId(params.year);
  const year = await resolveAwardYear(params.year);
  const yearParam = year ? `&year=${year}` : "";

  const where = { AND: [awardId ? { awardId } : {}, ...entryListWhere(ctx)] };
  const detailQuery = entryDetailQuery(ctx, year);

  // 賞の順は DB で並べられないので、条件に合う受賞を全部読んで並べてからページを切り出す
  // （1年度の受賞は100件ほど）。以前はページごとに並べていたので、ページをまたぐと賞の順が崩れていた
  const [allEntries, prizeCounts] = await Promise.all([
    prisma.entry.findMany({
      where,
      include: {
        images: {
          where: { imageType: "main" },
          take: 1,
        },
        // グランプリと審査員特別賞。どちらかは name で見分ける（件数でグランプリと決めない）
        titles: {
          where: { name: { in: [GRAND_PRIX_TITLE, SPECIAL_AWARD_TITLE] } },
          select: { id: true, name: true, note: true },
          orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        },
      },
    }),
    prisma.entry.groupBy({
      by: ["prizeLevel"],
      where: {
        AND: [
          awardId ? { awardId } : {},
          { prizeLevel: { not: "" } },
        ],
      },
      _count: { id: true },
    }),
  ]);

  const total = allEntries.length;
  const sortedEntries = allEntries
    .map((e) => ({
      ...e,
      grandPrix: e.titles.some((t) => t.name === GRAND_PRIX_TITLE),
      specialAwards: e.titles.filter((t) => t.name === SPECIAL_AWARD_TITLE),
    }))
    .sort(compareAwards)
    .slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const totalPages = Math.ceil(total / PAGE_SIZE);
  const totalAwarded = prizeCounts.reduce((sum, pc) => sum + pc._count.id, 0);

  return (
    <PageContainer>
      <PageHeader title="受賞一覧" count={total} />

      {/* Prize Level Summary（絞り込みタイル。「すべて」は prizeFilter が空のとき active） */}
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <FilterTile
          href={`/awards${year ? `?year=${year}` : ""}`}
          active={!prizeFilter}
          label="すべて"
          count={totalAwarded}
        />
        {PRIZE_LEVELS.map((level) => {
          const count = prizeCounts.find((pc) => pc.prizeLevel === level)?._count.id || 0;
          return (
            <FilterTile
              key={level}
              href={`/awards?prize=${encodeURIComponent(level)}${yearParam}`}
              active={prizeFilter === level}
              label={level}
              count={count}
              dotClassName={PRIZE_DOT_CLASS[level]}
            />
          );
        })}
      </div>

      {/* Table */}
      <Table>
        <thead>
          <tr>
            <Th width="w-16">写真</Th>
            <Th>受賞</Th>
            <Th>商品名</Th>
            <Th>企業名</Th>
            <Th>カテゴリ</Th>
          </tr>
        </thead>
        <tbody>
          {sortedEntries.map((entry) => (
            <Tr key={entry.id}>
              <Td>
                <Thumb
                  src={entry.images[0] ? `/api/images/${entry.images[0].id}` : undefined}
                  alt=""
                />
              </Td>
              <Td>
                {/* 未知の賞名は neutral ＋ 生文字列で落とさない（既存のフォールバックと同じ） */}
                <div className="flex flex-wrap items-center gap-1">
                  {isPrizeLevel(entry.prizeLevel) ? (
                    <PrizeBadge prizeLevel={entry.prizeLevel} />
                  ) : (
                    <Badge tone="neutral">{entry.prizeLevel}</Badge>
                  )}
                  {entry.grandPrix && <GrandPrixBadge />}
                  {entry.specialAwards.map((t) => (
                    <SpecialAwardBadge key={t.id} note={t.note} />
                  ))}
                </div>
              </Td>
              <Td primary>
                <Link
                  href={`/entries/${entry.id}${detailQuery}`}
                  className={LINK_CLASS}
                >
                  {entry.productName}
                </Link>
              </Td>
              <Td>{entry.companyName}</Td>
              <Td>
                <Badge tone="neutral">{entry.productCategory || "未分類"}</Badge>
              </Td>
            </Tr>
          ))}
          {sortedEntries.length === 0 && (
            <EmptyState
              colSpan={5}
              icon={Trophy}
              title="受賞エントリーがありません"
              description={
                prizeFilter
                  ? "この賞に該当するエントリーはありません。「すべて」を押すと全ての受賞を表示します"
                  : "エントリー詳細の受賞欄で設定すると、ここに表示されます"
              }
            />
          )}
        </tbody>
      </Table>

      {/* Pagination */}
      <Pagination
        page={page}
        totalPages={totalPages}
        total={total}
        pageSize={PAGE_SIZE}
        hrefFor={(n) => `/awards?prize=${encodeURIComponent(prizeFilter)}&page=${n}${yearParam}`}
      />
    </PageContainer>
  );
}
