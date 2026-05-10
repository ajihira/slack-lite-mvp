import { Router } from "express";
import { nanoid } from "nanoid";
import { db } from "../db.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { assertMember } from "../lib/workspace.js";

export const channelsRouter = Router();
channelsRouter.use(requireAuth);

channelsRouter.get("/workspace/:workspaceId", (req, res) => {
  const { workspaceId } = req.params;
  if (!assertMember(req.auth!.userId, workspaceId)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const rows = db
    .prepare(
      `SELECT c.id, c.name, c.created_at as createdAt
       FROM channels c
       WHERE c.workspace_id = ?
       ORDER BY c.name`
    )
    .all(workspaceId) as { id: string; name: string; createdAt: string }[];
  res.json(rows);
});

channelsRouter.post("/workspace/:workspaceId", (req, res) => {
  const { workspaceId } = req.params;
  const userId = req.auth!.userId;
  if (!assertMember(userId, workspaceId)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const { name } = req.body as { name?: string };
  if (!name || typeof name !== "string") {
    res.status(400).json({ error: "name required" });
    return;
  }
  const norm = name.trim().toLowerCase().replace(/\s+/g, "-");
  if (!norm) {
    res.status(400).json({ error: "invalid name" });
    return;
  }
  try {
    const id = nanoid();
    db.prepare(
      "INSERT INTO channels (id, workspace_id, name) VALUES (?, ?, ?)"
    ).run(id, workspaceId, norm);
    db.prepare("INSERT INTO channel_members (user_id, channel_id) VALUES (?, ?)").run(
      userId,
      id
    );
    res.status(201).json({ id, name: norm });
  } catch {
    res.status(409).json({ error: "Channel name already exists in workspace" });
  }
});

channelsRouter.post("/:channelId/join", (req, res) => {
  const { channelId } = req.params;
  const userId = req.auth!.userId;
  const ch = db
    .prepare("SELECT workspace_id FROM channels WHERE id = ?")
    .get(channelId) as { workspace_id: string } | undefined;
  if (!ch) {
    res.status(404).json({ error: "Channel not found" });
    return;
  }
  if (!assertMember(userId, ch.workspace_id)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  db.prepare("INSERT OR IGNORE INTO channel_members (user_id, channel_id) VALUES (?, ?)").run(
    userId,
    channelId
  );
  res.json({ ok: true });
});

channelsRouter.post("/:channelId/leave", (req, res) => {
  const { channelId } = req.params;
  const userId = req.auth!.userId;
  const ch = db
    .prepare("SELECT workspace_id, name FROM channels WHERE id = ?")
    .get(channelId) as { workspace_id: string; name: string } | undefined;
  if (!ch) {
    res.status(404).json({ error: "Channel not found" });
    return;
  }
  if (!assertMember(userId, ch.workspace_id)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  if (ch.name === "general") {
    res.status(400).json({ error: "Cannot leave general" });
    return;
  }
  db.prepare("DELETE FROM channel_members WHERE user_id = ? AND channel_id = ?").run(
    userId,
    channelId
  );
  res.json({ ok: true });
});

channelsRouter.post("/:channelId/read", (req, res) => {
  const { channelId } = req.params;
  const userId = req.auth!.userId;
  const ch = db
    .prepare("SELECT workspace_id FROM channels WHERE id = ?")
    .get(channelId) as { workspace_id: string } | undefined;
  if (!ch) {
    res.status(404).json({ error: "Channel not found" });
    return;
  }
  if (!assertMember(userId, ch.workspace_id)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const member = db
    .prepare("SELECT 1 FROM channel_members WHERE user_id = ? AND channel_id = ?")
    .get(userId, channelId);
  if (!member) {
    res.status(403).json({ error: "Join channel first" });
    return;
  }
  const last = db
    .prepare(
      `SELECT id FROM messages WHERE channel_id = ? AND deleted_at IS NULL
       ORDER BY datetime(created_at) DESC LIMIT 1`
    )
    .get(channelId) as { id: string } | undefined;

  db.prepare(
    `INSERT INTO user_channel_read (user_id, channel_id, last_read_message_id)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id, channel_id) DO UPDATE SET last_read_message_id = excluded.last_read_message_id`
  ).run(userId, channelId, last?.id ?? null);
  res.json({ ok: true });
});
