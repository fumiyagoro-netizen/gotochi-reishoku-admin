"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Cloudflare Turnstile（「ロボットではありません」の確認）のウィジェット。公開フォームで使う。
 * サイトキーが未設定なら何も出さない（サーバー側も確認を求めない — src/lib/turnstile.ts）。
 *
 * 公開サイトではフォームがモーダルの中に出て、開閉のたびに作り直されるので、
 * スクリプトの読み込みは1回だけにし、消えるときはウィジェットも remove する。
 */

export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type Turnstile = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let scriptPromise: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = SCRIPT_URL;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        scriptPromise = null; // 次に開いたときに読み込み直せるように
        reject(new Error("turnstile script failed to load"));
      };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

export function TurnstileWidget({
  onToken,
  resetKey,
}: {
  /** 確認が済んだらトークン、期限切れ・失敗なら空文字 */
  onToken: (token: string) => void;
  /** 値が変わるたびにウィジェットをやり直す（送信に失敗したとき。トークンは使い捨て） */
  resetKey: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: TURNSTILE_SITE_KEY,
          language: "ja",
          size: "flexible",
          theme: "light",
          callback: (token: string) => onTokenRef.current(token),
          "expired-callback": () => onTokenRef.current(""),
          "error-callback": () => onTokenRef.current(""),
        });
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
      }
      widgetIdRef.current = null;
    };
  }, []);

  // 送信に失敗したら新しいトークンを取り直す
  useEffect(() => {
    if (resetKey === 0) return;
    onTokenRef.current("");
    if (widgetIdRef.current && window.turnstile) window.turnstile.reset(widgetIdRef.current);
  }, [resetKey]);

  if (!TURNSTILE_SITE_KEY) return null;

  return (
    <div>
      <div ref={containerRef} />
      {loadError && (
        <p className="text-red-500 text-xs mt-1">
          「ロボットではありません」の確認を読み込めませんでした。通信環境をご確認のうえ、ページを再読み込みしてください。
        </p>
      )}
    </div>
  );
}
