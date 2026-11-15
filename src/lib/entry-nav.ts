import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { invoiceStatusWhere, isInvoiceStatus, type InvoiceStatus } from "@/lib/invoice-status-shared";
import { GRAND_PRIX_TITLE } from "@/lib/prize-shared";

/**
 * エントリー詳細の「前へ／次へ」（サーバー専用）。
 *
 * どの一覧から開いたか（from）と、その一覧の絞り込み（q・status・prize など）を詳細の URL に載せて持ち回り、
 * 詳細側で同じ条件・同じ並び順の一覧を組み直して前後の商品を決める。一覧ページもここの条件と並び順を使うので、
 * 一覧の並びと「次へ」の順番がずれない。
 */

export type EntryListContext =
  | { list: "entries"; q: string; category: string; invoice: InvoiceStatus | "" }
  | { list: "reviews"; status: string; arrival: string }
  | { list: "awards"; prize: string };

type ListOf<L extends EntryListContext["list"]> = Extract<EntryListContext, { list: L }>;
type Params = Record<string, string | string[] | undefined>;
const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

/** エントリー一覧の絞り込み。請求状況は見える人（管理者）だけ — 他の役割では URL に付いていても無視する */
export function entriesContext(params: Params, canSeeInvoiceStatus: boolean): ListOf<"entries"> {
  const invoice = str(params.invoice);
  return {
    list: "entries",
    q: str(params.q),
    category: str(params.category),
    invoice: canSeeInvoiceStatus && isInvoiceStatus(invoice) ? invoice : "",
  };
}

/** 審査状況の絞り込み。審査状況は未指定なら「1次審査通過」（一覧の初期表示と同じ） */
export function reviewsContext(params: Params): ListOf<"reviews"> {
  return { list: "reviews", status: str(params.status) || "first_passed", arrival: str(params.arrival) };
}

export function awardsContext(params: Params): ListOf<"awards"> {
  return { list: "awards", prize: str(params.prize) };
}

/** 詳細の URL から、開いた一覧を読み取る。from が無い・知らないものはエントリー一覧（絞り込みなし）として扱う */
export function contextFromDetailParams(params: Params, canSeeInvoiceStatus: boolean): EntryListContext {
  switch (str(params.from)) {
    case "reviews":
      return reviewsContext(params);
    case "awards":
      return awardsContext(params);
    case "entries":
      return entriesContext(params, canSeeInvoiceStatus);
    default:
      return entriesContext({}, false);
  }
}

/** 一覧の絞り込み条件（年度を除く） */
export function entryListWhere(ctx: EntryListContext): Prisma.EntryWhereInput[] {
  switch (ctx.list) {
    case "entries":
      return [
        ctx.q
          ? {
              OR: [
                { companyName: { contains: ctx.q } },
                { productName: { contains: ctx.q } },
                { contactLastName: { contains: ctx.q } },
                { contactFirstName: { contains: ctx.q } },
                { email: { contains: ctx.q } },
              ],
            }
          : {},
        ctx.category ? { productCategory: ctx.category } : {},
        ctx.invoice ? invoiceStatusWhere(ctx.invoice) : {},
      ];
    case "reviews":
      // reviewStatus・itemArrivalStatus はカンマ区切りなので contains で一致を見る。
      // 「未到着」はこの一覧だけの合成値で、どちらの到着ラベルも付いていないもの
      return [
        { reviewStatus: { contains: ctx.status } },
        ctx.arrival === "second_arrived" || ctx.arrival === "final_arrived"
          ? { itemArrivalStatus: { contains: ctx.arrival } }
          : ctx.arrival === "not_arrived"
            ? { itemArrivalStatus: "" }
            : {},
      ];
    case "awards":
      return [{ prizeLevel: ctx.prize ? ctx.prize : { not: "" } }];
  }
}

/**
 * エントリー一覧・審査状況の並び順（回答日の新しい順）。回答日は分までの文字列で同じ値が並ぶことがあるので、
 * id で順番を固定する（固定しないと、ページをまたいだときや「次へ」で順番が入れ替わる）
 */
export const ENTRY_LIST_ORDER: Prisma.EntryOrderByWithRelationInput[] = [{ answeredAt: "desc" }, { id: "desc" }];

const PRIZE_RANK: Record<string, number> = { 最高金賞: 1, 金賞: 2, 銀賞: 3, 銅賞: 4 };

type SortKey = { id: number; answeredAt: string; prizeLevel: string; grandPrix: boolean };

/** 受賞一覧の並び順。賞の順（最高金賞→銅賞）、同じ賞ではグランプリが先、その中は id 順 */
export function compareAwards(a: Omit<SortKey, "answeredAt">, b: Omit<SortKey, "answeredAt">): number {
  return (
    (PRIZE_RANK[a.prizeLevel] ?? 99) - (PRIZE_RANK[b.prizeLevel] ?? 99) ||
    Number(b.grandPrix) - Number(a.grandPrix) ||
    a.id - b.id
  );
}

function compareFor(ctx: EntryListContext): (a: SortKey, b: SortKey) => number {
  if (ctx.list === "awards") return compareAwards;
  // ENTRY_LIST_ORDER と同じ（回答日の新しい順、同じなら id の大きい順）
  return (a, b) => (a.answeredAt < b.answeredAt ? 1 : a.answeredAt > b.answeredAt ? -1 : b.id - a.id);
}

const SORT_KEY_SELECT = {
  id: true,
  answeredAt: true,
  prizeLevel: true,
  titles: { where: { name: GRAND_PRIX_TITLE }, select: { id: true } },
} as const;

async function sortKeys(where: Prisma.EntryWhereInput, ctx: EntryListContext): Promise<SortKey[]> {
  const rows = await prisma.entry.findMany({
    where,
    select: SORT_KEY_SELECT,
    // 受賞一覧は賞の順を DB で付けられないので、取ってから並べる
    orderBy: ctx.list === "awards" ? undefined : ENTRY_LIST_ORDER,
  });
  const keys = rows.map((r) => ({ id: r.id, answeredAt: r.answeredAt, prizeLevel: r.prizeLevel, grandPrix: r.titles.length > 0 }));
  return ctx.list === "awards" ? keys.sort(compareFor(ctx)) : keys;
}

export type EntryNeighbors = {
  prevId: number | null;
  nextId: number | null;
  /** 一覧の中で何番目か（1始まり）。一覧の条件から外れた商品なら null */
  position: number | null;
  total: number;
};

/**
 * 詳細で開いている商品の前後。一覧は商品と同じ年度で組む。
 * 詳細で審査状況や商品到着を変えて一覧の条件から外れても、並び順の上で本来いた場所から前後を決めるので、
 * 「次へ」でそのまま続きを見ていける
 */
export async function entryNeighbors(ctx: EntryListContext, entryId: number, awardId: number): Promise<EntryNeighbors> {
  const keys = await sortKeys({ AND: [{ awardId }, ...entryListWhere(ctx)] }, ctx);
  const index = keys.findIndex((k) => k.id === entryId);
  if (index >= 0) {
    return {
      prevId: keys[index - 1]?.id ?? null,
      nextId: keys[index + 1]?.id ?? null,
      position: index + 1,
      total: keys.length,
    };
  }
  const [self] = await sortKeys({ id: entryId }, ctx);
  if (!self) return { prevId: null, nextId: null, position: null, total: keys.length };
  const compare = compareFor(ctx);
  const after = keys.findIndex((k) => compare(self, k) < 0);
  const insertAt = after < 0 ? keys.length : after;
  return {
    prevId: keys[insertAt - 1]?.id ?? null,
    nextId: keys[insertAt]?.id ?? null,
    position: null,
    total: keys.length,
  };
}

/** 一覧の絞り込みを URL の検索部分にしたもの（年度・ページは含めない） */
function contextParams(ctx: EntryListContext): URLSearchParams {
  const p = new URLSearchParams();
  const set = (k: string, v: string) => v && p.set(k, v);
  switch (ctx.list) {
    case "entries":
      set("q", ctx.q);
      set("category", ctx.category);
      set("invoice", ctx.invoice);
      break;
    case "reviews":
      set("status", ctx.status);
      set("arrival", ctx.arrival);
      break;
    case "awards":
      set("prize", ctx.prize);
      break;
  }
  return p;
}

/** 一覧から詳細へのリンクの検索部分（「?year=…&from=…&…」） */
export function entryDetailQuery(ctx: EntryListContext, year: number | null): string {
  const p = new URLSearchParams();
  if (year) p.set("year", String(year));
  p.set("from", ctx.list);
  for (const [k, v] of contextParams(ctx)) p.set(k, v);
  return `?${p.toString()}`;
}

const LIST_LABEL: Record<EntryListContext["list"], string> = {
  entries: "エントリー一覧",
  reviews: "審査状況",
  awards: "受賞一覧",
};

/** 詳細の「〇〇に戻る」。その商品が載っているページへ戻す（1ページ20件 — 各一覧の PAGE_SIZE と同じ） */
export function entryListBack(ctx: EntryListContext, year: number | null, position: number | null) {
  const p = contextParams(ctx);
  if (year) p.set("year", String(year));
  const page = position ? Math.ceil(position / 20) : 1;
  if (page > 1) p.set("page", String(page));
  const qs = p.toString();
  return { href: `/${ctx.list}${qs ? `?${qs}` : ""}`, label: `${LIST_LABEL[ctx.list]}に戻る` };
}
