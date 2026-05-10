import { Router } from "express";
import { nanoid } from "nanoid";
import { db } from "../db.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { assertMember } from "../lib/workspace.js";

export const messagesRouter = Router();
messagesRouter.use(requireAuth);

function rowUser(id: string) {
  return db.prepare("SELECT id, display_name as displayName FROM users WHERE id = ?").get(id) as {
    id: string;
    displayName: string;
  };
}

messagesRouter.get("/channel/:channelId", (req, res) => {
  const { channelId } = req.params;
  const limit = Math.min(Number(req.query.limit) || 50, 100);
  const before = req.query.before as string | undefined;

  const ch = db
    .prepare("SELECT workspace_id FROM channels WHERE id = ?")
    .get(channelId) as { workspace_id: string } | undefined;
  if (!ch) {
    res.status(404).json({ error: "Channel not found" });
    return;
  }
  const userId = req.auth!.userId;
  if (!assertMember(userId, ch.workspace_id)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const member = db
    .prepare("SELECT 1 FROM channel_members WHERE user_id = ? AND channel_id = ?")
    .get(userId, channelId);
  if (!member) {
    res.status(403).json({ error: "Join channel to view messages" });
    return;
  }

  let query = `
    SELECT m.id, m.user_id as userId, m.body, m.created_at as createdAt, m.updated_at as updatedAt, m.deleted_at as deletedAt
    FROM messages m
    WHERE m.channel_id = ?`;
  const params: unknown[] = [channelId];
  if (before) {
    const bt = db
      .prepare("SELECT created_at FROM messages WHERE id = ? AND channel_id = ?")
      .get(before, channelId) as { created_at: string } | undefined;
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

messagesRouter.post("/channel/:channelId", (req, res) => {
  const { channelId } = req.params;
  const { body } = req.body as { body?: string };
  if (!body || typeof body !== "string" || !body.trim()) {
    res.status(400).json({ error: "body required" });
    return;
  }

  const ch = db
    .prepare("SELECT workspace_id FROM channels WHERE id = ?")
    .get(channelId) as { workspace_id: string } | undefined;
  if (!ch) {
    res.status(404).json({ error: "Channel not found" });
    return;
  }
  const userId = req.auth!.userId;
  if (!assertMember(userId, ch.workspace_id)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const member = db
    .prepare("SELECT 1 FROM channel_members WHERE user_id = ? AND channel_id = ?")
    .get(userId, channelId);
  if (!member) {
    res.status(403).json({ error: "Join channel to post" });
    return;
  }

  const id = nanoid();
  db.prepare(
    `INSERT INTO messages (id, user_id, body, channel_id) VALUES (?, ?, ?, ?)`
  ).run(id, userId, body.trim(), channelId);

  const msg = db
    .prepare(
      `SELECT id, user_id as userId, body, created_at as createdAt FROM messages WHERE id = ?`
    )
    .get(id) as { id: string; userId: string; body: string; createdAt: string };

  const payload = {
    ...msg,
    user: rowUser(msg.userId),
    channelId,
    workspaceId: ch.workspace_id,
  };

  req.app.get("broadcast")({
    type: "message.created",
    payload,
  });

  res.status(201).json(payload);
});

messagesRouter.patch("/:messageId", (req, res) => {
  const { messageId } = req.params;
  const { body } = req.body as { body?: string };
  if (!body || typeof body !== "string" || !body.trim()) {
    res.status(400).json({ error: "body required" });
    return;
  }

  const msg = db
    .prepare(
      "SELECT id, user_id, channel_id, direct_thread_id FROM messages WHERE id = ? AND deleted_at IS NULL"
    )
    .get(messageId) as
    | { id: string; user_id: string; channel_id: string | null; direct_thread_id: string | null }
    | undefined;
  if (!msg) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (msg.user_id !== req.auth!.userId) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  let workspaceId: string | null = null;
  if (msg.channel_id) {
    const ch = db
      .prepare("SELECT workspace_id FROM channels WHERE id = ?")
      .get(msg.channel_id) as { workspace_id: string };
    workspaceId = ch.workspace_id;
    if (!assertMember(req.auth!.userId, workspaceId)) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
  } else if (msg.direct_thread_id) {
    const t = db
      .prepare("SELECT workspace_id FROM direct_threads WHERE id = ?")
      .get(msg.direct_thread_id) as { workspace_id: string };
    workspaceId = t.workspace_id;
    if (!assertMember(req.auth!.userId, workspaceId)) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
  }

  db.prepare(
    "UPDATE messages SET body = ?, updated_at = datetime('now') WHERE id = ?"
  ).run(body.trim(), messageId);

  const updated = db
    .prepare(
      `SELECT id, user_id as userId, body, created_at as createdAt, updated_at as updatedAt, deleted_at as deletedAt
       FROM messages WHERE id = ?`
    )
    .get(messageId) as {
    id: string;
    userId: string;
    body: string;
    createdAt: string;
    updatedAt: string | null;
    deletedAt: string | null;
  };

  const out = {
    ...updated,
    user: rowUser(updated.userId),
    channelId: msg.channel_id,
    directThreadId: msg.direct_thread_id,
    workspaceId,
  };

  req.app.get("broadcast")({
    type: "message.updated",
    payload: out,
  });

  res.json(out);
});

messagesRouter.delete("/:messageId", (req, res) => {
  const { messageId } = req.params;
  const msg = db
    .prepare(
      "SELECT id, user_id, channel_id, direct_thread_id FROM messages WHERE id = ? AND deleted_at IS NULL"
    )
    .get(messageId) as
    | { id: string; user_id: string; channel_id: string | null; direct_thread_id: string | null }
    | undefined;
  if (!msg) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (msg.user_id !== req.auth!.userId) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  let workspaceId: string | null = null;
  if (msg.channel_id) {
    const ch = db
      .prepare("SELECT workspace_id FROM channels WHERE id = ?")
      .get(msg.channel_id) as { workspace_id: string };
    workspaceId = ch.workspace_id;
  } else if (msg.direct_thread_id) {
    const t = db
      .prepare("SELECT workspace_id FROM direct_threads WHERE id = ?")
      .get(msg.direct_thread_id) as { workspace_id: string };
    workspaceId = t.workspace_id;
  }

  db.prepare("UPDATE messages SET deleted_at = datetime('now') WHERE id = ?").run(messageId);

  req.app.get("broadcast")({
    type: "message.deleted",
    payload: {
      id: messageId,
      channelId: msg.channel_id,
      directThreadId: msg.direct_thread_id,
      workspaceId,
    },
  });

  res.json({ ok: true });
});

messagesRouter.get("/channel/:channelId/search", (req, res) => {
  const { channelId } = req.params;
  const q = (req.query.q as string)?.trim();
  if (!q) {
    res.status(400).json({ error: "q required" });
    return;
  }

  const ch = db
    .prepare("SELECT workspace_id FROM channels WHERE id = ?")
    .get(channelId) as { workspace_id: string } | undefined;
  if (!ch) {
    res.status(404).json({ error: "Channel not found" });
    return;
  }
  const userId = req.auth!.userId;
  if (!assertMember(userId, ch.workspace_id)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const member = db
    .prepare("SELECT 1 FROM channel_members WHERE user_id = ? AND channel_id = ?")
    .get(userId, channelId);
  if (!member) {
    res.status(403).json({ error: "Join channel to search" });
    return;
  }

  const pattern = `%${q.replace(/%/g, "\\%").replace(/_/g, "\\_")}%`;
  const rows = db
    .prepare(
      `SELECT m.id, m.user_id as userId, m.body, m.created_at as createdAt
       FROM messages m
       WHERE m.channel_id = ? AND m.deleted_at IS NULL AND m.body LIKE ? ESCAPE '\\'
       ORDER BY datetime(m.created_at) DESC
       LIMIT 50`
    )
    .all(channelId, pattern) as {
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
