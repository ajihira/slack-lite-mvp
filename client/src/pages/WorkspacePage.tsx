import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { useRealtime } from "../useRealtime";

type Authed = Extract<ReturnType<typeof useAuth>, { status: "authenticated" }>;

type WorkspaceRow = { id: string; name: string; slug: string; role: string };
type ChannelRow = { id: string; name: string };
type DmRow = {
  id: string;
  peer: { id: string; displayName: string };
  lastMessageAt: string | null;
};
type Msg = {
  id: string;
  userId: string;
  body: string;
  createdAt: string;
  updatedAt?: string | null;
  deletedAt?: string | null;
  user: { id: string; displayName: string };
};

function renderBody(body: string, selfName: string) {
  const parts = body.split(/(@[^\s@]+)/g);
  return parts.map((p, i) => {
    if (p.startsWith("@")) {
      const rest = p.slice(1);
      const isSelf =
        selfName &&
        (rest.toLowerCase() === selfName.toLowerCase() ||
          p.toLowerCase() === `@${selfName.toLowerCase()}`);
      return (
        <span key={i} className={isSelf ? "mention" : undefined}>
          {p}
        </span>
      );
    }
    return <span key={i}>{p}</span>;
  });
}

export function WorkspacePage() {
  const auth = useAuth();
  if (auth.status !== "authenticated") return null;
  const { user, logout, updateDisplayName } = auth as Authed;

  const [workspaces, setWorkspaces] = useState<WorkspaceRow[]>([]);
  const [wsId, setWsId] = useState<string | null>(null);
  const [channels, setChannels] = useState<ChannelRow[]>([]);
  const [dms, setDms] = useState<DmRow[]>([]);
  const [members, setMembers] = useState<
    { id: string; email: string; displayName: string; role: string }[]
  >([]);

  const [view, setView] = useState<{ kind: "channel" | "dm"; id: string } | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [composer, setComposer] = useState("");
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<Msg[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [unreadCh, setUnreadCh] = useState<Record<string, number>>({});
  const [unreadDm, setUnreadDm] = useState<Record<string, number>>({});

  const [newWsName, setNewWsName] = useState("");
  const [newWsSlug, setNewWsSlug] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [createChName, setCreateChName] = useState("");
  const [dmPeerId, setDmPeerId] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileName, setProfileName] = useState(user.displayName);

  const refreshUnread = useCallback(async () => {
    if (!wsId) return;
    const u = await api<{ channels: Record<string, number>; dm: Record<string, number> }>(
      `/api/workspaces/${wsId}/unread`
    );
    setUnreadCh(u.channels);
    setUnreadDm(u.dm);
  }, [wsId]);

  const loadWorkspaces = useCallback(async () => {
    const rows = await api<WorkspaceRow[]>("/api/workspaces");
    setWorkspaces(rows);
    if (!wsId && rows.length > 0) {
      setWsId(rows[0].id);
    }
  }, [wsId]);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  useEffect(() => {
    if (!wsId) return;
    void (async () => {
      const ch = await api<ChannelRow[]>(`/api/channels/workspace/${wsId}`);
      setChannels(ch);
      const dm = await api<DmRow[]>(`/api/dm/workspace/${wsId}`);
      setDms(dm);
      const mem = await api<typeof members>(`/api/workspaces/${wsId}/members`);
      setMembers(mem);
      void refreshUnread();
    })();
  }, [wsId, refreshUnread]);

  useEffect(() => {
    const id = window.setInterval(() => void refreshUnread(), 15000);
    return () => window.clearInterval(id);
  }, [refreshUnread]);

  const loadChannelMessages = useCallback(
    async (channelId: string, appendBefore?: string) => {
      const qs = new URLSearchParams({ limit: "50" });
      if (appendBefore) qs.set("before", appendBefore);
      const rows = await api<Msg[]>(`/api/messages/channel/${channelId}?${qs}`);
      if (appendBefore) {
        setMessages((prev) => [...rows.filter((r) => !prev.some((p) => p.id === r.id)), ...prev]);
      } else {
        setMessages(rows);
      }
      setHasMore(rows.length >= 50);
      await api(`/api/channels/${channelId}/read`, { method: "POST" });
      void refreshUnread();
    },
    [refreshUnread]
  );

  const loadDmMessages = useCallback(
    async (threadId: string, appendBefore?: string) => {
      const qs = new URLSearchParams({ limit: "50" });
      if (appendBefore) qs.set("before", appendBefore);
      const rows = await api<Msg[]>(`/api/dm/${threadId}/messages?${qs}`);
      if (appendBefore) {
        setMessages((prev) => [...rows.filter((r) => !prev.some((p) => p.id === r.id)), ...prev]);
      } else {
        setMessages(rows);
      }
      setHasMore(rows.length >= 50);
      await api(`/api/dm/${threadId}/read`, { method: "POST" });
      void refreshUnread();
    },
    [refreshUnread]
  );

  useEffect(() => {
    if (!view) return;
    setSearch("");
    setSearchResults(null);
    setComposer("");
    if (view.kind === "channel") void loadChannelMessages(view.id);
    else void loadDmMessages(view.id);
  }, [view, loadChannelMessages, loadDmMessages]);

  useRealtime(
    useCallback(
      (evt) => {
        if (evt.type === "message.created") {
          const p = evt.payload as {
            channelId?: string;
            directThreadId?: string;
            id: string;
          };
          if (
            view?.kind === "channel" &&
            p.channelId &&
            p.channelId === view.id
          ) {
            void loadChannelMessages(view.id);
          } else if (
            view?.kind === "dm" &&
            p.directThreadId &&
            p.directThreadId === view.id
          ) {
            void loadDmMessages(view.id);
          }
          void refreshUnread();
          if (wsId) {
            void api<DmRow[]>(`/api/dm/workspace/${wsId}`).then(setDms);
          }
        }
        if (evt.type === "message.updated" || evt.type === "message.deleted") {
          const p = evt.payload as { channelId?: string | null; directThreadId?: string | null };
          const matchChannel =
            view?.kind === "channel" && p.channelId === view.id;
          const matchDm = view?.kind === "dm" && p.directThreadId === view.id;
          if (matchChannel && view) void loadChannelMessages(view.id);
          if (matchDm && view) void loadDmMessages(view.id);
        }
      },
      [view, wsId, loadChannelMessages, loadDmMessages, refreshUnread]
    )
  );

  const title = useMemo(() => {
    if (!view) return "チャンネルまたは DM を選択";
    if (view.kind === "channel") {
      const ch = channels.find((c) => c.id === view.id);
      return `#${ch?.name ?? ""}`;
    }
    const d = dms.find((x) => x.id === view.id);
    return d ? `@${d.peer.displayName}` : "DM";
  }, [view, channels, dms]);

  async function sendMessage() {
    if (!view || !composer.trim()) return;
    setError(null);
    try {
      if (view.kind === "channel") {
        await api(`/api/messages/channel/${view.id}`, {
          method: "POST",
          json: { body: composer.trim() },
        });
      } else {
        await api(`/api/dm/${view.id}/messages`, {
          method: "POST",
          json: { body: composer.trim() },
        });
      }
      setComposer("");
      if (view.kind === "channel") await loadChannelMessages(view.id);
      else await loadDmMessages(view.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "送信に失敗しました");
    }
  }

  async function runSearch() {
    if (!view || !search.trim()) {
      setSearchResults(null);
      return;
    }
    const q = encodeURIComponent(search.trim());
    if (view.kind === "channel") {
      const rows = await api<Msg[]>(`/api/messages/channel/${view.id}/search?q=${q}`);
      setSearchResults(rows);
    } else {
      const rows = await api<Msg[]>(`/api/dm/${view.id}/search?q=${q}`);
      setSearchResults(rows);
    }
  }

  async function createWorkspace(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const w = await api<{ id: string }>("/api/workspaces", {
        method: "POST",
        json: { name: newWsName, slug: newWsSlug },
      });
      setNewWsName("");
      setNewWsSlug("");
      await loadWorkspaces();
      setWsId(w.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "作成に失敗");
    }
  }

  async function joinWorkspace(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const w = await api<{ id: string }>("/api/workspaces/join", {
        method: "POST",
        json: { code: inviteCode.trim() },
      });
      setInviteCode("");
      await loadWorkspaces();
      setWsId(w.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "参加に失敗");
    }
  }

  async function createChannel(e: React.FormEvent) {
    e.preventDefault();
    if (!wsId) return;
    setError(null);
    try {
      await api(`/api/channels/workspace/${wsId}`, {
        method: "POST",
        json: { name: createChName },
      });
      setCreateChName("");
      const ch = await api<ChannelRow[]>(`/api/channels/workspace/${wsId}`);
      setChannels(ch);
    } catch (err) {
      setError(err instanceof Error ? err.message : "作成に失敗");
    }
  }

  async function openDm(e: React.FormEvent) {
    e.preventDefault();
    if (!wsId || !dmPeerId) return;
    setError(null);
    try {
      const r = await api<{ threadId: string }>(`/api/dm/workspace/${wsId}/open`, {
        method: "POST",
        json: { peerUserId: dmPeerId },
      });
      setDmPeerId("");
      const dm = await api<DmRow[]>(`/api/dm/workspace/${wsId}`);
      setDms(dm);
      setView({ kind: "dm", id: r.threadId });
    } catch (err) {
      setError(err instanceof Error ? err.message : "DM を開けませんでした");
    }
  }

  async function genInvite() {
    if (!wsId) return;
    const r = await api<{ code: string }>(`/api/workspaces/${wsId}/invite`, {
      method: "POST",
    });
    await navigator.clipboard.writeText(r.code);
    alert(`招待コードをコピーしました: ${r.code}`);
  }

  async function kickMember(uid: string) {
    if (!wsId) return;
    if (!confirm("このメンバーをワークスペースから削除しますか？")) return;
    await api(`/api/workspaces/${wsId}/members/${uid}`, { method: "DELETE" });
    const mem = await api<typeof members>(`/api/workspaces/${wsId}/members`);
    setMembers(mem);
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    await updateDisplayName(profileName.trim());
    setSettingsOpen(false);
  }

  const oldestId = messages[0]?.id;

  return (
    <div className="layout">
      <aside className="sidebar">
        <div>
          <h2>ワークスペース</h2>
          <div className="workspace-switch">
            {workspaces.map((w) => (
              <button
                key={w.id}
                type="button"
                className={`pill${w.id === wsId ? " active" : ""}`}
                onClick={() => {
                  setWsId(w.id);
                  setView(null);
                }}
              >
                {w.name}
              </button>
            ))}
          </div>
          <form onSubmit={createWorkspace} style={{ marginTop: 8 }}>
            <div className="field">
              <label>新規 WS 名</label>
              <input value={newWsName} onChange={(e) => setNewWsName(e.target.value)} />
            </div>
            <div className="field">
              <label>スラッグ（英小文字・数字・-）</label>
              <input value={newWsSlug} onChange={(e) => setNewWsSlug(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-primary">
              ワークスペース作成
            </button>
          </form>
          <form onSubmit={joinWorkspace} style={{ marginTop: 12 }}>
            <div className="field">
              <label>招待コードで参加</label>
              <input
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="コードを貼り付け"
              />
            </div>
            <button type="submit" className="btn">参加</button>
          </form>
        </div>

        {wsId && (
          <>
            <div>
              <h2>チャンネル</h2>
              <ul className="channel-list">
                {channels.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className={`channel-btn${
                        view?.kind === "channel" && view.id === c.id ? " active" : ""
                      }`}
                      onClick={() => setView({ kind: "channel", id: c.id })}
                    >
                      #{c.name}
                      {(unreadCh[c.id] ?? 0) > 0 && (
                        <span className="badge">{unreadCh[c.id]}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              <form onSubmit={createChannel}>
                <div className="field">
                  <input
                    value={createChName}
                    onChange={(e) => setCreateChName(e.target.value)}
                    placeholder="新規チャンネル名"
                  />
                </div>
                <button type="submit" className="btn">作成</button>
              </form>
            </div>

            <div>
              <h2>DM</h2>
              <form onSubmit={openDm}>
                <div className="field">
                  <label>相手のユーザー ID</label>
                  <input
                    value={dmPeerId}
                    onChange={(e) => setDmPeerId(e.target.value)}
                    placeholder="メンバー一覧からコピー"
                  />
                </div>
                <button type="submit" className="btn">DM を開く</button>
              </form>
              <ul className="dm-list" style={{ marginTop: 8 }}>
                {dms.map((d) => (
                  <li key={d.id}>
                    <button
                      type="button"
                      className={`channel-btn${
                        view?.kind === "dm" && view.id === d.id ? " active" : ""
                      }`}
                      onClick={() => setView({ kind: "dm", id: d.id })}
                    >
                      @{d.peer.displayName}
                      {(unreadDm[d.id] ?? 0) > 0 && (
                        <span className="badge">{unreadDm[d.id]}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h2>メンバー</h2>
              <button type="button" className="btn" onClick={genInvite}>
                招待コードを発行（コピー）
              </button>
              <ul style={{ paddingLeft: 16 }}>
                {members.map((m) => (
                  <li key={m.id}>
                    {m.displayName}{" "}
                    <small style={{ color: "#9aa0a6" }}>({m.id.slice(0, 8)}…)</small>
                    {m.role !== "owner" && (
                      <button
                        type="button"
                        className="btn"
                        style={{ marginLeft: 8, padding: "2px 8px", fontSize: "0.8rem" }}
                        onClick={() => void kickMember(m.id)}
                      >
                        削除
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}

        <div style={{ marginTop: "auto" }}>
          <button type="button" className="btn" onClick={() => setSettingsOpen(true)}>
            設定
          </button>{" "}
          <button type="button" className="btn" onClick={logout}>
            ログアウト
          </button>
        </div>
      </aside>

      <section className="main">
        <div className="toolbar">
          <h1>{title}</h1>
          {view && (
            <div className="search-row">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="この会話内を検索"
              />
              <button type="button" className="btn" onClick={() => void runSearch()}>
                検索
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setSearch("");
                  setSearchResults(null);
                }}
              >
                クリア
              </button>
            </div>
          )}
        </div>

        {error && <div className="error" style={{ padding: "0 16px" }}>{error}</div>}

        <div className="messages">
          {searchResults ? (
            <>
              <p style={{ color: "#9aa0a6" }}>検索結果 {searchResults.length} 件</p>
              {searchResults.map((m) => (
                <div key={m.id} className="msg">
                  <div className="msg-meta">
                    {m.user.displayName} · {new Date(m.createdAt).toLocaleString()}
                  </div>
                  <div className="msg-body">{renderBody(m.body, user.displayName)}</div>
                </div>
              ))}
            </>
          ) : (
            <>
              {view && hasMore && oldestId && (
                <button
                  type="button"
                  className="btn"
                  style={{ alignSelf: "center" }}
                  onClick={() => {
                    if (view.kind === "channel") void loadChannelMessages(view.id, oldestId);
                    else void loadDmMessages(view.id, oldestId);
                  }}
                >
                  さらに読み込む
                </button>
              )}
              {messages.map((m) => (
                <MessageRow
                  key={m.id}
                  m={m}
                  selfId={user.id}
                  selfName={user.displayName}
                  onEdited={async () => {
                    if (!view) return;
                    if (view.kind === "channel") await loadChannelMessages(view.id);
                    else await loadDmMessages(view.id);
                  }}
                />
              ))}
            </>
          )}
        </div>

        {view && !searchResults && (
          <div className="composer">
            <textarea
              value={composer}
              onChange={(e) => setComposer(e.target.value)}
              placeholder="メッセージを入力（@表示名 で強調）"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
            />
            <button type="button" className="btn btn-primary" onClick={() => void sendMessage()}>
              送信
            </button>
          </div>
        )}
      </section>

      {settingsOpen && (
        <dialog open className="panel" style={{ position: "fixed", inset: 0, margin: "auto" }}>
          <h2>設定</h2>
          <form onSubmit={(e) => void saveProfile(e)}>
            <div className="field">
              <label>表示名</label>
              <input
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary">
              保存
            </button>{" "}
            <button type="button" className="btn" onClick={() => setSettingsOpen(false)}>
              閉じる
            </button>
          </form>
        </dialog>
      )}
    </div>
  );
}

function MessageRow({
  m,
  selfId,
  selfName,
  onEdited,
}: {
  m: Msg;
  selfId: string;
  selfName: string;
  onEdited: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.body);

  useEffect(() => {
    setDraft(m.body);
  }, [m.body]);

  if (m.deletedAt) {
    return (
      <div className="msg deleted">
        <div className="msg-meta">（削除されました）</div>
      </div>
    );
  }

  return (
    <div className="msg">
      <div className="msg-meta">
        {m.user.displayName} · {new Date(m.createdAt).toLocaleString()}
        {m.updatedAt && <span> · 編集済み</span>}
        {m.userId === selfId && !editing && (
          <span style={{ marginLeft: 8 }}>
            <button type="button" className="btn" style={{ padding: "2px 8px" }} onClick={() => setEditing(true)}>
              編集
            </button>{" "}
            <button
              type="button"
              className="btn"
              style={{ padding: "2px 8px" }}
              onClick={async () => {
                if (!confirm("このメッセージを削除しますか？")) return;
                await api(`/api/messages/${m.id}`, { method: "DELETE" });
                await onEdited();
              }}
            >
              削除
            </button>
          </span>
        )}
      </div>
      {editing ? (
        <div>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            style={{ width: "100%", minHeight: 60 }}
          />
          <button
            type="button"
            className="btn btn-primary"
            onClick={async () => {
              await api(`/api/messages/${m.id}`, {
                method: "PATCH",
                json: { body: draft },
              });
              setEditing(false);
              await onEdited();
            }}
          >
            保存
          </button>{" "}
          <button type="button" className="btn" onClick={() => setEditing(false)}>
            キャンセル
          </button>
        </div>
      ) : (
        <div className="msg-body">{renderBody(m.body, selfName)}</div>
      )}
    </div>
  );
}
