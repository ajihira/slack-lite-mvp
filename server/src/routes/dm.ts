import { Router } from "express";
import { nanoid } from "nanoid";
import { db } from "../db.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { assertMember } from "../lib/workspace.js";

export const dmRouter = Router();
dmRouter.use(requireAuth);

function pairKey(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function rowUser(id: string) {
  return db.prepare("SELECT id, display_name as displayName FROM users WHERE id = ?").get(id) as {
    id: string;
    displayName: string;
  };
}

dmRouter.get("/workspace/:workspaceId", (req, res) => {
  const { workspaceId } = req.params;
  const userId = req.auth!.userId;
  if (!assertMember(userId, workspaceId)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const threads = db
    .prepare(
      `SELECT dt.id FROM direct_threads dt
       INNER JOIN direct_participants p ON p.thread_id = dt.id AND p.user_id = ?
       WHERE dt.workspace_id = ?`
    )
    .all(userId, workspaceId) as { id: string }[];

  const out: {
    id: string;
    peer: { id: string; displayName: string };
    lastMessageAt: string | null;
  }[] = [];

  for (const { id: threadId } of threads) {
    const peers = db
      .prepare(
        `SELECT u.id, u.display_name as displayName FROM users u
         INNER JOIN direct_participants p ON p.user_id = u.id
         WHERE p.thread_id = ? AND u.id != ?`
      )
      .all(threadId, userId) as { id: string; displayName: string }[];
    const peer = peers[0];
    if (!peer) continue;

    const last = db
      .prepare(
        `SELECT created_at FROM messages WHERE direct_thread_id = ? AND deleted_at IS NULL
         ORDER BY datetime(created_at) DESC LIMIT 1`
      )
      .get(threadId) as { created_at: string } | undefined;

    out.push({
      id: threadId,
      peer: { id: peer.id, displayName: peer.displayName },
      lastMessageAt: last?.created_at ?? null,
    });
  }

  out.sort((a, b) => {
    const ta = a.lastMessageAt ?? "";
    const tb = b.lastMessageAt ?? "";
    return tb.localeCompare(ta);
  });

  res.json(out);
});

dmRouter.post("/workspace/:workspaceId/open", (req, res) => {
  const { workspaceId } = req.params;
  const userId = req.auth!.userId;
  if (!assertMember(userId, workspaceId)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const { peerUserId } = req.body as { peerUserId?: string };
  if (!peerUserId || peerUserId === userId) {
    res.status(400).json({ error: "peerUserId required" });
    return;
  }
  if (!assertMember(peerUserId, workspaceId)) {
    res.status(400).json({ error: "Peer not in workspace" });
    return;
  }

  const pk = pairKey(userId, peerUserId);
  let thread = db
    .prepare(
      "SELECT id FROM direct_threads WHERE workspace_id = ? AND pair_key = ?"
    )
    .get(workspaceId, pk) as { id: string } | undefined;

  if (!thread) {
    const id = nanoid();
    db.transaction(() => {
      db.prepare(
        "INSERT INTO direct_threads (id, workspace_id, pair_key) VALUES (?, ?, ?)"
      ).run(id, workspaceId, pk);
      db.prepare(
        "INSERT INTO direct_participants (thread_id, user_id) VALUES (?, ?)"
      ).run(id, userId);
      db.prepare(
        "INSERT INTO direct_participants (thread_id, user_id) VALUES (?, ?)"
      ).run(id, peerUserId);
    })();
    thread = { id };
  }

  const peer = rowUser(peerUserId);
  res.json({ threadId: thread.id, peer });
});

dmRouter.get("/:threadId/messages", (req, res) => {
  const { threadId } = req.params;
  const limit = Math.min(Number(req.query.limit) || 50, 100);
  const before = req.query.before as string | undefined;

  const t = db
    .prepare("SELECT workspace_id FROM direct_threads WHERE id = ?")
    .get(threadId) as { workspace_id: string } | undefined;
  if (!t) {
    res.status(404).json({ error: "Thread not found" });
    return;
  }
  const userId = req.auth!.userId;
  if (!assertMember(userId, t.workspace_id)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const part = db
    .prepare("SELECT 1 FROM direct_participants WHERE thread_id = ? AND user_id = ?")
    .get(threadId, userId);
  if (!part) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  let query = `
    SELECT m.id, m.user_id as userId, m.body, m.created_at as createdAt, m.updated_at as updatedAt, m.deleted_at as deletedAt
    FROM messages m
    WHERE m.direct_thread_id = ?`;
  const params: unknown[] = [threadId];
  if (before) {
    const bt = db
      .prepare("SELECT created_at FROM messages WHERE id = ? AND direct_thread_id = ?")
      .get(before, threadId) as { created_at: string } | undefined;
    if (bt) {
      query += ` AND datetime(m.created_at) < datetime(?)`;
      params.push(bt.created_at);
    }
  }
  query += ` ORDER BY datetime(m.created_at) DESC LIMIT ?`;
  params.push(limit);

  const rows = db.prepare(query).all(...params) as {
    id: string;
    userId: string;
    body: string;
    createdAt: string;
    updatedAt: string | null;
    deletedAt: string | null;
  }[];

  const withUsers = rows.reverse().map((m) => ({
    ...m,
    user: rowUser(m.userId),
  }));
  res.json(withUsers);
});

dmRouter.post("/:threadId/messages", (req, res) => {
  const { threadId } = req.params;
  const { body } = req.body as { body?: string };
  if (!body || typeof body !== "string" || !body.trim()) {
    res.status(400).json({ error: "body required" });
    return;
  }

  const t = db
    .prepare("SELECT workspace_id FROM direct_threads WHERE id = ?")
    .get(threadId) as { workspace_id: string } | undefined;
  if (!t) {
    res.status(404).json({ error: "Thread not found" });
    return;
  }
  const userId = req.auth!.userId;
  if (!assertMember(userId, t.workspace_id)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const part = db
    .prepare("SELECT 1 FROM direct_participants WHERE thread_id = ? AND user_id = ?")
    .get(threadId, userId);
  if (!part) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const id = nanoid();
  db.prepare(
    `INSERT INTO messages (id, user_id, body, direct_thread_id) VALUES (?, ?, ?, ?)`
  ).run(id, userId, body.trim(), threadId);

  const msg = db
    .prepare(
      `SELECT id, user_id as userId, body, created_at as createdAt FROM messages WHERE id = ?`
    )
    .get(id) as { id: string; userId: string; body: string; createdAt: string };

  const payload = {
    ...msg,
    user: rowUser(msg.userId),
    directThreadId: threadId,
    workspaceId: t.workspace_id,
  };

  req.app.get("broadcast")({
    type: "message.created",
    payload,
  });

  res.status(201).json(payload);
});

dmRouter.post("/:threadId/read", (req, res) => {
  const { threadId } = req.params;
  const userId = req.auth!.userId;

  const t = db
    .prepare("SELECT workspace_id FROM direct_threads WHERE id = ?")
    .get(threadId) as { workspace_id: string } | undefined;
  if (!t) {
    res.status(404).json({ error: "Thread not found" });
    return;
  }
  if (!assertMember(userId, t.workspace_id)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const part = db
    .prepare("SELECT 1 FROM direct_participants WHERE thread_id = ? AND user_id = ?")
    .get(threadId, userId);
  if (!part) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const last = db
    .prepare(
      `SELECT id FROM messages WHERE direct_thread_id = ? AND deleted_at IS NULL
       ORDER BY datetime(created_at) DESC LIMIT 1`
    )
    .get(threadId) as { id: string } | undefined;

  db.prepare(
    `INSERT INTO user_dm_read (user_id, thread_id, last_read_message_id)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id, thread_id) DO UPDATE SET last_read_message_id = excluded.last_read_message_id`
  ).run(userId, threadId, last?.id ?? null);

  res.json({ ok: true });
});

dmRouter.get("/:threadId/search", (req, res) => {
  const { threadId } = req.params;
  const q = (req.query.q as string)?.trim();
  if (!q) {
    res.status(400).json({ error: "q required" });
    return;
  }

  const t = db
    .prepare("SELECT workspace_id FROM direct_threads WHERE id = ?")
    .get(threadId) as { workspace_id: string } | undefined;
  if (!t) {
    res.status(404).json({ error: "Thread not found" });
    return;
  }
  const userId = req.auth!.userId;
  if (!assertMember(userId, t.workspace_id)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const part = db
    .prepare("SELECT 1 FROM direct_participants WHERE thread_id = ? AND user_id = ?")
    .get(threadId, userId);
  if (!part) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const pattern = `%${q.replace(/%/g, "\\%").replace(/_/g, "\\_")}%`;
  const rows = db
    .prepare(
      `SELECT m.id, m.user_id as userId, m.body, m.created_at as createdAt
       FROM messages m
       WHERE m.direct_thread_id = ? AND m.deleted_at IS NULL AND m.body LIKE ? ESCAPE '\\'
       ORDER BY datetime(m.created_at) DESC
       LIMIT 50`
    )
    .all(threadId, pattern) as {
    id: string;
    userId: string;
    body: string;
    createdAt: string;
  }[];

  res.json(
    rows.map((m) => ({
      ...m,
      user: rowUser(m.userId),
    }))
  );
});
