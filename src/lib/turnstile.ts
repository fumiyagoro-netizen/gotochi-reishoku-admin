/**
 * Cloudflare Turnstile（「ロボットではありません」の確認）のサーバー側の照合。
 * 公開フォーム（/api/forms/[slug]/submit）で、機械的な送信を受け付けないために使う。
 *
 * 鍵は環境変数で渡す（リポジトリは public なので、鍵をコードに書かないこと）:
 * - NEXT_PUBLIC_TURNSTILE_SITE_KEY … 画面に出すウィジェットの鍵（公開してよい値。ビルド時に画面へ埋め込まれる）
 * - TURNSTILE_SECRET_KEY           … サーバーだけが持つ秘密鍵
 *
 * 2つとも揃っているときだけ確認を求める。片方だけだと「画面にウィジェットが出ないのに
 * サーバーが確認を要求する」状態になり、本物の申込者まで送信できなくなるため。
 * Vercel に2つとも入れてからデプロイすること（NEXT_PUBLIC_ はビルド時に埋め込まれる）。
 */

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export function turnstileEnabled(): boolean {
  return !!(process.env.TURNSTILE_SECRET_KEY && process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
}

export const TURNSTILE_FAILED_MESSAGE =
  "「ロボットではありません」の確認ができませんでした。お手数ですが、ページを再読み込みしてもう一度送信してください。";

/**
 * 送られてきたトークンを Cloudflare に照合する。
 * - Cloudflare が「不合格」と答えたら false（トークン無し・期限切れ・使い回しも含む）
 * - Cloudflare に問い合わせられなかった（通信障害・5xx）ときは通す。Cloudflare 側の障害で
 *   本物の申込者まで受け付けられなくなるのを避けるため。ログには残す。
 */
export async function verifyTurnstile(token: unknown, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (typeof token !== "string" || !token || token.length > 2048) return false;

  try {
    const res = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, response: token, ...(ip ? { remoteip: ip } : {}) }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.error("Turnstile siteverify HTTP error:", res.status);
      return true;
    }
    const data = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (!data.success) {
      console.warn("Turnstile rejected a form submission:", data["error-codes"]?.join(",") || "unknown");
      // 秘密鍵の設定ミスは申込者のせいではないが、黙って通すと防御が効かないまま
      // 気づけないので、拒否したうえでログで分かるようにしておく
      if (data["error-codes"]?.some((c) => c === "invalid-input-secret" || c === "missing-input-secret")) {
        console.error("Turnstile secret key is invalid — check TURNSTILE_SECRET_KEY in Vercel");
      }
      return false;
    }
    return true;
  } catch (error) {
    console.error("Turnstile siteverify request failed:", error);
    return true;
  }
}
