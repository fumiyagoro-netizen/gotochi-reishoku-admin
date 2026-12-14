// メール配信（メール配信リストの一斉配信）に付けるファイルの決まり。
// 画面（src/app/contacts/page.tsx）と API（src/app/api/contacts/send/route.ts）の
// 両方で同じ判定をするため、ここにまとめる。

/** 1 回の配信に付けられるファイルの数 */
export const MAX_ATTACHMENT_FILES = 5;

/**
 * 付けられるファイルの合計サイズ（4MB）。
 * ファイルは画面からサーバへ一度送ってからメールに付ける。Vercel のサーバが
 * 1 回で受け取れる大きさは約 4.5MB なので、本文などの分を残してこの値にしている。
 */
export const MAX_ATTACHMENT_TOTAL_BYTES = 4 * 1024 * 1024;

/** 付けられるファイルの種類（拡張子）。実行ファイルなど、迷惑メール扱いされやすいものは除く */
export const ALLOWED_ATTACHMENT_EXTENSIONS = [
  "pdf",
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "csv",
  "txt",
  "zip",
] as const;

/**
 * 添付ありの配信で、1 回のリクエストで送る宛先の数。添付があると 1 通ずつ送るので、
 * 全員分を 1 回で送るとサーバの処理時間の上限（60 秒）を超えてしまう。
 * 画面側がこの数ずつに分けて送り、進み具合を表示する。
 */
export const ATTACHMENT_SEND_CHUNK_SIZE = 20;

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** 問題があれば画面に出す文言を返す。問題なければ null */
export function validateAttachments(files: { name: string; size: number }[]): string | null {
  if (files.length > MAX_ATTACHMENT_FILES) {
    return `添付できるファイルは${MAX_ATTACHMENT_FILES}個までです`;
  }
  for (const f of files) {
    if (!f.name.trim()) return "ファイル名のないファイルは添付できません";
    if (f.size === 0) return `「${f.name}」は中身が空です`;
    const ext = extensionOf(f.name);
    if (!(ALLOWED_ATTACHMENT_EXTENSIONS as readonly string[]).includes(ext)) {
      return `「${f.name}」は添付できない種類のファイルです（PDF・画像・Word・Excel・PowerPoint・CSV・テキスト・ZIP が使えます）`;
    }
  }
  const total = files.reduce((sum, f) => sum + f.size, 0);
  if (total > MAX_ATTACHMENT_TOTAL_BYTES) {
    return `添付ファイルは合計${formatBytes(MAX_ATTACHMENT_TOTAL_BYTES)}までです（いまは${formatBytes(total)}）`;
  }
  return null;
}
