"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { browserSupportsWebAuthn, startAuthentication, startRegistration, WebAuthnError } from "@simplewebauthn/browser";
import { Brand } from "@/components/ui/brand";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/field-controls";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Fingerprint } from "@/components/ui/icons";

// 「今後表示しない」を押した人。この端末（ブラウザ）だけに覚え、ユーザーごとに分ける
const PROMPT_OFF_KEY = (userId: number) => `aelle:passkey-prompt-off:${userId}`;

function promptTurnedOff(userId: number) {
  try {
    return window.localStorage.getItem(PROMPT_OFF_KEY(userId)) === "1";
  } catch {
    return false;
  }
}

function goHome() {
  window.location.href = "/";
}

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  // パスキーに対応していないブラウザではボタンを出さない（サーバー描画とずれないよう表示後に判定）
  const [passkeySupported, setPasskeySupported] = useState(false);
  const router = useRouter();
  // パスワードでログインした直後、パスキーが1つもない人に登録をすすめる（ログインは済んでいる）
  const [promptUserId, setPromptUserId] = useState<number | null>(null);

  useEffect(() => {
    setPasskeySupported(browserSupportsWebAuthn());
  }, []);

  async function handlePasskeyLogin() {
    setError("");
    setPasskeyLoading(true);
    try {
      const optionsRes = await fetch("/api/auth/passkey/options", { method: "POST" });
      const optionsData = await optionsRes.json();
      if (!optionsData.success) {
        setError(optionsData.message);
        return;
      }

      let assertion;
      try {
        assertion = await startAuthentication({ optionsJSON: optionsData.options });
      } catch {
        // 本人確認の画面を閉じた・時間切れ（ブラウザはどちらも同じエラーにする）
        setError("パスキーでのログインを中止しました。もう一度お試しいただくか、パスワードでログインしてください");
        return;
      }

      const res = await fetch("/api/auth/passkey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(assertion),
      });
      const data = await res.json();
      if (data.success) {
        window.location.href = "/";
        return;
      }
      setError(data.message);
    } catch {
      setError("ログインに失敗しました");
    } finally {
      setPasskeyLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();

      if (data.success) {
        if (!data.hasPasskey && browserSupportsWebAuthn() && !promptTurnedOff(data.user.id)) {
          setPromptUserId(data.user.id);
          return;
        }
        goHome();
        return;
      } else {
        setError(data.message);
      }
    } catch {
      setError("ログインに失敗しました");
    } finally {
      setLoading(false);
    }
  }

  // API はどの欄の誤りか返さないので、エラー時は両方の欄を invalid にする
  const invalid = Boolean(error);

  return (
    <div className="admin-shell min-h-screen bg-canvas flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex justify-center">
          <Brand size="lg" />
        </div>

        <Card padding="none" className="p-8">
          <h2 className="mb-5 text-sm font-medium text-ink-subtle">ログイン</h2>

          {error && (
            <div className="mb-4">
              <Alert tone="danger">{error}</Alert>
            </div>
          )}

          {/* パスキーを上に置く（登録済みの人はボタン1つで入れる）。対応していないブラウザではパスワードだけ */}
          {passkeySupported && (
            <>
              <Button
                variant="primary"
                size="md"
                className="w-full"
                icon={<Fingerprint />}
                onClick={handlePasskeyLogin}
                loading={passkeyLoading}
                disabled={passkeyLoading || loading}
              >
                {passkeyLoading ? "確認中..." : "パスキーでログイン"}
              </Button>
              <p className="mt-2 text-center text-caption text-ink-faint">
                パスキーは「アカウント」画面で登録できます
              </p>
              <div className="my-5 flex items-center gap-3 text-caption text-ink-faint">
                <span className="h-px flex-1 bg-line" />
                またはパスワードで
                <span className="h-px flex-1 bg-line" />
              </div>
            </>
          )}

          <form onSubmit={handleSubmit}>
            <div className="space-y-4">
              <Field label="メールアドレス">
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                  placeholder="example@email.com"
                  invalid={invalid}
                />
              </Field>

              <Field label="パスワード">
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  placeholder="パスワードを入力"
                  invalid={invalid}
                />
              </Field>
            </div>

            <Button
              variant={passkeySupported ? "secondary" : "primary"}
              size="md"
              type="submit"
              className="mt-6 w-full"
              loading={loading}
              disabled={loading || passkeyLoading}
            >
              {loading ? "ログイン中..." : "ログイン"}
            </Button>
          </form>
        </Card>
      </div>

      {promptUserId !== null && <PasskeyPrompt userId={promptUserId} />}
    </div>
  );
}

function PasskeyPrompt({ userId }: { userId: number }) {
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState("");
  const [registeredName, setRegisteredName] = useState<string | null>(null);

  async function handleRegister() {
    setError("");
    setRegistering(true);
    try {
      const optionsRes = await fetch("/api/account/passkeys/options", { method: "POST" });
      const optionsData = await optionsRes.json();
      if (!optionsData.success) {
        setError(optionsData.message);
        return;
      }

      let attestation;
      try {
        attestation = await startRegistration({ optionsJSON: optionsData.options });
      } catch (e) {
        // 本人確認の画面を閉じた・時間切れ。ブラウザはどちらも同じエラーにするので区別しない
        if (e instanceof WebAuthnError && e.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") {
          setError("この端末のパスキーはすでに登録されています。");
        } else {
          setError("登録を中止しました。もう一度お試しいただくか、「あとで」を押してください。");
        }
        return;
      }

      const res = await fetch("/api/account/passkeys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(attestation),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.message);
        return;
      }
      setRegisteredName(data.passkey.name);
    } catch {
      setError("パスキーを登録できませんでした");
    } finally {
      setRegistering(false);
    }
  }

  function handleTurnOff() {
    try {
      window.localStorage.setItem(PROMPT_OFF_KEY(userId), "1");
    } catch {
      // 覚えられないブラウザでは、次のログインでまた出る
    }
    goHome();
  }

  if (registeredName !== null) {
    return (
      <Modal
        open
        onClose={goHome}
        title="パスキーを登録しました"
        size="sm"
        footer={
          <Button variant="primary" onClick={goHome}>
            はじめる
          </Button>
        }
      >
        <Alert tone="success">
          {registeredName}を登録しました。次回からログイン画面の「パスキーでログイン」で入れます。
        </Alert>
      </Modal>
    );
  }

  return (
    <Modal
      open
      onClose={goHome}
      title="パスキーを登録しますか？"
      description="次回から、指紋・顔認証・パソコンのPINだけでログインできます。パスワードでのログインもこれまでどおり使えます。生体認証にすることでログインもスムーズに、セキュリティが強化されます。"
      size="sm"
      footerStart={
        <Button variant="ghost" size="sm" onClick={handleTurnOff} disabled={registering}>
          今後表示しない
        </Button>
      }
      footer={
        <>
          <Button variant="secondary" onClick={goHome} disabled={registering}>
            あとで
          </Button>
          <Button
            variant="primary"
            icon={<Fingerprint />}
            onClick={handleRegister}
            loading={registering}
            disabled={registering}
          >
            {registering ? "登録中..." : "登録する"}
          </Button>
        </>
      }
    >
      {error && <Alert tone="danger">{error}</Alert>}
      <p className="text-caption text-ink-subtle">
        あとからでも、左下のお名前 →「アカウント」で登録できます。「今後表示しない」はこの端末でだけ有効です。
      </p>
    </Modal>
  );
}
