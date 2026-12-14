"use client";

// 一斉配信に付けるファイルの欄と、添付ありの配信を分けて送る仕組み。
// メール配信リストの配信（src/app/contacts/page.tsx の SendModal）と
// 応募者へメール配信（src/components/entry-email-composer.tsx）で共通。

import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Paperclip, X } from "@/components/ui/icons";
import {
  ALLOWED_ATTACHMENT_EXTENSIONS,
  ATTACHMENT_SEND_CHUNK_SIZE,
  MAX_ATTACHMENT_FILES,
  MAX_ATTACHMENT_TOTAL_BYTES,
  formatBytes,
  validateAttachments,
} from "@/lib/mail-attachments-shared";

/* ------------------------------------------------------------ 送り方 */

// 添付があるときは multipart で送る（payload に JSON、files にファイル）
export function buildMailRequestInit(payload: Record<string, unknown>, files: File[]): RequestInit {
  if (files.length === 0) {
    return {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    };
  }
  const form = new FormData();
  form.append("payload", JSON.stringify(payload));
  files.forEach((f) => form.append("files", f));
  return { method: "POST", body: form };
}

export type MailSendResponse = {
  success: boolean;
  message: string;
  result?: { sent?: number; failed?: number; skipped?: number; alreadySent?: number };
  /** 添付ありの分割送信で、サーバが時間の都合で送り残した宛先 */
  remaining?: (number | string)[];
  [key: string]: unknown;
};

// サーバより手前（Vercel）で大きすぎると断られた場合は JSON が返らないので、ここで読み替える
export async function readMailJson(res: Response): Promise<MailSendResponse> {
  try {
    return await res.json();
  } catch {
    if (res.status === 413) {
      return { success: false, message: "ファイルが大きすぎて送れませんでした。添付ファイルを小さくしてください" };
    }
    return { success: false, message: `サーバからの応答を読めませんでした（${res.status}）` };
  }
}

/* ------------------------------------------------------------ 添付ファイル欄 */

export function useAttachmentFiles() {
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState("");

  function addFiles(picked: FileList | null) {
    if (!picked || picked.length === 0) return;
    const next = [...files, ...Array.from(picked)];
    const problem = validateAttachments(next.map((f) => ({ name: f.name, size: f.size })));
    if (problem) {
      setFileError(problem);
    } else {
      setFileError("");
      setFiles(next);
    }
  }

  function removeFile(index: number) {
    setFiles((prev) => prev.filter((_, i) => i !== index));
    setFileError("");
  }

  return { files, fileError, addFiles, removeFile };
}

export function AttachmentField({
  files,
  fileError,
  onAdd,
  onRemove,
  disabled,
}: {
  files: File[];
  fileError: string;
  onAdd: (picked: FileList | null) => void;
  onRemove: (index: number) => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const full = files.length >= MAX_ATTACHMENT_FILES;
  return (
    <Field
      label="添付ファイル（任意）"
      hint={`${MAX_ATTACHMENT_FILES}個まで・合計${formatBytes(MAX_ATTACHMENT_TOTAL_BYTES)}まで。PDF・画像・Word・Excel・PowerPoint・CSV・テキスト・ZIP が使えます。付けると1通ずつ送るため、送り終わるまで数分かかることがあります。`}
    >
      <div className="flex flex-col gap-2">
        <label
          className={
            "flex items-center gap-3 rounded-md border border-dashed border-line-strong bg-surface-muted/60 px-4 py-3 " +
            (disabled || full
              ? "cursor-not-allowed opacity-60"
              : "cursor-pointer hover:border-ink focus-within:ring-2 focus-within:ring-accent/40")
          }
        >
          <Paperclip className="size-4 text-ink-subtle" aria-hidden="true" />
          <span className="text-sm text-ink">ファイルを追加</span>
          <input
            ref={inputRef}
            type="file"
            multiple
            className="sr-only"
            disabled={disabled || full}
            accept={ALLOWED_ATTACHMENT_EXTENSIONS.map((ext) => `.${ext}`).join(",")}
            onChange={(e) => {
              onAdd(e.target.files);
              // 同じファイルを外して付け直せるよう、選択をリセットする
              if (inputRef.current) inputRef.current.value = "";
            }}
          />
        </label>
        {fileError && (
          <Alert tone="danger" compact>
            {fileError}
          </Alert>
        )}
        {files.length > 0 && (
          <ul className="flex flex-col divide-y divide-line rounded-md border border-line">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-2 px-3 py-2 text-sm text-ink">
                <Paperclip className="size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate" title={f.name}>
                  {f.name}
                </span>
                <span className="shrink-0 text-caption text-ink-subtle tabular-nums">{formatBytes(f.size)}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onRemove(i)}
                  disabled={disabled}
                  aria-label={`${f.name} を外す`}
                  icon={<X />}
                >
                  外す
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Field>
  );
}

/* ------------------------------------------------------------ 分けて送る */

export type SendTotals = { sent: number; failed: number; skipped: number };
type ChunkMeta = { sendId: string; index: number; total: number };

/**
 * 添付ありの配信: 宛先を ATTACHMENT_SEND_CHUNK_SIZE 件ずつに分けて API を順に呼び、
 * 進み具合を出す。途中で止まったら「続き」の情報を持っておき、同じ sendId で
 * 続きから送れるようにする（サーバ側の Idempotency-Key で、すでに届いた人には
 * 二重に送られない）。続きは、始めたときと同じ内容（snapshot）で送る。
 */
export function useChunkedMailSend<Id extends number | string, S extends { files: File[] }>(opts: {
  endpoint: string;
  buildPayload: (ids: Id[], snapshot: S, chunk: ChunkMeta) => Record<string, unknown>;
  onError: (message: string) => void;
  onDone: (totals: SendTotals, snapshot: S) => void;
}) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [resume, setResume] = useState<{
    sendId: string;
    chunks: Id[][];
    nextIndex: number;
    totals: SendTotals;
    recipientCount: number;
    snapshot: S;
  } | null>(null);

  // 送信中にタブを閉じる・再読み込みすると、残りの宛先には送られないので止める
  useEffect(() => {
    if (!sending) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [sending]);

  async function run(
    sendId: string,
    chunksIn: Id[][],
    startIndex: number,
    startTotals: SendTotals,
    recipientCount: number,
    snapshot: S
  ) {
    const { endpoint, buildPayload, onError, onDone } = optsRef.current;
    // サーバが時間の都合で送り残した宛先は、すぐ次の回として差し込む
    const chunks = chunksIn.map((c) => [...c]);
    const totals = { ...startTotals };
    setProgress({ done: totals.sent + totals.failed + totals.skipped, total: recipientCount });
    for (let i = startIndex; i < chunks.length; i++) {
      let data: MailSendResponse;
      try {
        const res = await fetch(
          endpoint,
          buildMailRequestInit(
            buildPayload(chunks[i], snapshot, { sendId, index: i + 1, total: chunks.length }),
            snapshot.files
          )
        );
        data = await readMailJson(res);
      } catch {
        data = { success: false, message: "通信に失敗しました" };
      }
      if (!data.success) {
        // 続きはこの回の頭から送り直す。この回ですでに届いていた人には二重に送られず
        // （同じ鍵）、続きの応答で「前の回で送信済み」として返ってくるので、そこで数える。
        // 応答が届かなかった場合も同じ扱いになるので、ここでは合計に足さない（表示だけ足す）。
        setResume({ sendId, chunks, nextIndex: i, totals, recipientCount, snapshot });
        const sentSoFar = totals.sent + (data.result?.sent ?? 0) + (data.result?.alreadySent ?? 0);
        onError(
          `途中で止まりました: ${data.message}。ここまでに${sentSoFar}件送信しました（全${recipientCount}件）。` +
            `「続きを送る」で残りを送れます（止まったときと同じ内容で送ります。すでに届いた人には二重に送られません）。`
        );
        return;
      }
      const r = data.result ?? {};
      totals.sent += (r.sent ?? 0) + (r.alreadySent ?? 0);
      totals.failed += r.failed ?? 0;
      totals.skipped += r.skipped ?? 0;
      const remaining = (data.remaining ?? []) as Id[];
      if (remaining.length > 0) chunks.splice(i + 1, 0, remaining);
      setProgress({ done: totals.sent + totals.failed + totals.skipped, total: recipientCount });
    }
    setResume(null);
    onDone(totals, snapshot);
  }

  async function start(ids: Id[], snapshot: S) {
    const chunks: Id[][] = [];
    for (let i = 0; i < ids.length; i += ATTACHMENT_SEND_CHUNK_SIZE) {
      chunks.push(ids.slice(i, i + ATTACHMENT_SEND_CHUNK_SIZE));
    }
    setSending(true);
    try {
      await run(crypto.randomUUID(), chunks, 0, { sent: 0, failed: 0, skipped: 0 }, ids.length, snapshot);
    } finally {
      setSending(false);
      setProgress(null);
    }
  }

  async function continueSend() {
    if (!resume) return;
    setSending(true);
    try {
      await run(resume.sendId, resume.chunks, resume.nextIndex, resume.totals, resume.recipientCount, resume.snapshot);
    } finally {
      setSending(false);
      setProgress(null);
    }
  }

  return { sending, progress, hasResume: !!resume, start, continueSend };
}

export function sendButtonLabel(
  sending: boolean,
  progress: { done: number; total: number } | null,
  hasResume: boolean
): string {
  if (sending) return progress ? `送信中... ${progress.done} / ${progress.total}件` : "送信中...";
  return hasResume ? "続きを送る" : "送信する";
}

export function SendingProgressNote({ progress }: { progress: { done: number; total: number } }) {
  return (
    <Alert tone="info">
      添付ファイル付きで1通ずつ送っています（{progress.done} / {progress.total}件）。終わるまでこの画面を閉じないでください。
    </Alert>
  );
}

export function attachmentConfirmMessage(count: number, files: File[]): string {
  return (
    `${count}件に、添付ファイル（${files.map((f) => f.name).join("、")}）を付けて送信します。` +
    `\n1通ずつ送るため、終わるまで数分かかることがあります。送信中はこの画面を閉じないでください。`
  );
}
