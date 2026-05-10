import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";

export function LoginPage() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "login") await login(email, password);
      else
        await register(
          email,
          password,
          displayName || (email.split("@")[0] ?? "user")
        );
    } catch (err) {
      setError(err instanceof Error ? err.message : "エラー");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <h1>Slack Lite MVP</h1>
      <p>ワークスペースでチャンネル／DMのテキストチャットができます。</p>
      {error && <div className="error">{error}</div>}
      <form onSubmit={onSubmit}>
        <div className="field">
          <label htmlFor="email">メール</label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="password">パスワード</label>
          <input
            id="password"
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={6}
          />
        </div>
        {mode === "register" && (
          <div className="field">
            <label htmlFor="dn">表示名</label>
            <input
              id="dn"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="省略時はメールのローカル部"
            />
          </div>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {mode === "login" ? "ログイン" : "登録"}
        </button>
      </form>
      <div className="link-row">
        {mode === "login" ? (
          <>
            アカウントがない方は{" "}
            <Link to="#" onClick={() => setMode("register")}>
              新規登録
            </Link>
          </>
        ) : (
          <>
            すでにアカウントがある方は{" "}
            <Link to="#" onClick={() => setMode("login")}>
              ログイン
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
