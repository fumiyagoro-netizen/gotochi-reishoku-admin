import type { NextRequest } from "next/server";
import type { EmailAttachment } from "./email";
import { ATTACHMENT_SEND_CHUNK_SIZE, validateAttachments } from "./mail-attachments-shared";

// 一斉配信の API（メール配信リスト: /api/contacts/send、応募者へ: /api/entries/send）で
// 共通の、リクエストの読み方と添付ありの分割送信の決まり。

// 添付ありの 1 回の送信に使う時間の目安。これを過ぎたら残りの宛先は画面に返し、
// 次の回で送ってもらう（route の maxDuration = 60 秒に余裕を残す。大きいファイルは
// 1 通ごとに時間がかかる）。
export const ONE_BY_ONE_TIME_BUDGET_MS = 40_000;

const SEND_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

// 本文はこれまでどおり JSON で受ける。ファイルを付けるときだけ multipart/form-data で、
// "payload" に同じ JSON、"files" にファイルが入る（base64 にして JSON に載せると
// 3 割増しになり、サーバが受け取れる大きさの上限に早く届いてしまうため）。
export async function readMailSendRequest(
  request: NextRequest
): Promise<{ body: Record<string, unknown>; files: File[] }> {
  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const payload = form.get("payload");
    const body = typeof payload === "string" ? (JSON.parse(payload) as Record<string, unknown>) : {};
    const files = form.getAll("files").filter((v): v is File => typeof v !== "string");
    return { body, files };
  }
  return { body: (await request.json()) as Record<string, unknown>, files: [] };
}

/** 添付ファイルを確かめてメール用に読み込む。問題があれば error に画面向けの文言が入る */
export async function readAttachments(
  files: File[]
): Promise<{ attachments: EmailAttachment[]; names: string; error: string | null }> {
  const error = validateAttachments(files.map((f) => ({ name: f.name, size: f.size })));
  if (error) return { attachments: [], names: "", error };
  const attachments = await Promise.all(
    files.map(async (f) => ({ filename: f.name, content: Buffer.from(await f.arrayBuffer()) }))
  );
  return { attachments, names: attachments.map((a) => a.filename).join("、"), error: null };
}

export interface ChunkInfo {
  /** 1 回の配信で共通の値。二重送信を防ぐ鍵と操作履歴に使う */
  sendId: string;
  index: number;
  total: number;
}

/**
 * 添付ありの配信は、画面が宛先を ATTACHMENT_SEND_CHUNK_SIZE 件ずつに分けて何回かに分けて
 * 呼ぶ（1 通ずつ送るので、全員分を 1 回で送ると時間切れになる）。その回の指定を読む。
 * 正しくなければ null。
 */
export function parseChunk(chunk: unknown, recipientsInChunk: unknown): ChunkInfo | null {
  const c = (chunk ?? {}) as { sendId?: unknown; index?: unknown; total?: unknown };
  const sendId = typeof c.sendId === "string" ? c.sendId : "";
  const index = Number(c.index);
  const total = Number(c.total);
  if (
    !SEND_ID_PATTERN.test(sendId) ||
    !Number.isInteger(index) ||
    !Number.isInteger(total) ||
    index < 1 ||
    index > total ||
    !Array.isArray(recipientsInChunk) ||
    recipientsInChunk.length > ATTACHMENT_SEND_CHUNK_SIZE
  ) {
    return null;
  }
  return { sendId, index, total };
}

export const INVALID_CHUNK_MESSAGE =
  "添付ファイル付きの配信の指定が正しくありません。画面を開き直してお試しください";

export function chunkAuditNote(chunk: ChunkInfo, attachmentNames: string): string {
  return `（添付: ${attachmentNames} / 配信ID ${chunk.sendId.slice(0, 8)} の${chunk.index}/${chunk.total}回目）`;
}
