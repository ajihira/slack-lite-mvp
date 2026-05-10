import { Router } from "express";
import { nanoid } from "nanoid";
import { customAlphabet } from "nanoid";
import { db } from "../db.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { assertMember, getWorkspaceById } from "../lib/workspace.js";

const genCode = customAlphabet("abcdefghijklmnopqrstuvwxyz0123456789", 10);

export const workspacesRouter = Router();
workspacesRouter.use(requireAuth);

workspacesRouter.post("/", (req, res) => {
  const { name, slug } = req.body as { name?: string; slug?: string };
  if (!name || !slug) {
    res.status(400).json({ error: "name and slug required" });
    return;
  }
  const slugNorm = slug.toLowerCase().replace(/[^a-z0-9-]/g, "-");
  const exists = db.prepare("SELECT id FROM workspaces WHERE slug = ?").get(slugNorm);
  if (exists) {
    res.status(409).json({ error: "Slug already taken" });
    return;
  }
  const wsId = nanoid();
  const userId = req.auth!.userId;
  db.transaction(() => {
    db.prepare("INSERT INTO workspaces (id, name, slug) VALUES (?, ?, ?)").run(
      wsId,
      name,
      slugNorm
    );
    db.prepare(
      "INSERT INTO workspace_memberships (user_id, workspace_id, role) VALUES (?, ?, 'owner')"
    ).run(userId, wsId);
    const chId = nanoid();
    db.prepare(
      "INSERT INTO channels (id, workspace_id, name) VALUES (?, ?, ?)"
    ).run(chId, wsId, "general");
    db.prepare("INSERT INTO channel_members (user_id, channel_id) VALUES (?, ?)").run(
      userId,
      chId
    );
  })();
  res.status(201).json({ id: wsId, name, slug: slugNorm });
});

workspacesRouter.get("/", (req, res) => {
  const rows = db
    .prepare(
      `SELECT w.id, w.name, w.slug, m.role
       FROM workspaces w
       INNER JOIN workspace_memberships m ON m.workspace_id = w.id
       WHERE m.user_id = ?
       ORDER BY w.name`
    )
    .all(req.auth!.userId) as { id: string; name: string; slug: string; role: string }[];
  res.json(rows);
});

workspacesRouter.post("/join", (req, res) => {
  const { code } = req.body as { code?: string };
  if (!code) {
    res.status(400).json({ error: "code required" });
    return;
  }
  const inv = db
    .prepare("SELECT workspace_id FROM invite_codes WHERE code = ?")
    .get(code) as { workspace_id: string } | undefined;
  if (!inv) {
    res.status(404).json({ error: "Invalid invite code" });
    return;
  }
  const userId = req.auth!.userId;
  const dup = db
    .prepare("SELECT 1 FROM workspace_memberships WHERE user_id = ? AND workspace_id = ?")
    .get(userId, inv.workspace_id);
  if (!dup) {
    db.prepare(
      "INSERT INTO workspace_memberships (user_id, workspace_id, role) VALUES (?, ?, 'member')"
    ).run(userId, inv.workspace_id);
    const channels = db
      .prepare("SELECT id FROM channels WHERE workspace_id = ?")
      .all(inv.workspace_id) as { id: string }[];
    const ins = db.prepare("INSERT OR IGNORE INTO channel_members (user_id, channel_id) VALUES (?, ?)");
    for (const c of channels) {
      ins.run(userId, c.id);
    }
  }
  const ws = getWorkspaceById(inv.workspace_id);
  res.json(ws);
});

workspacesRouter.post("/:workspaceId/invite", (req, res) => {
  const { workspaceId } = req.params;
  const role = assertMember(req.auth!.userId, workspaceId);
  if (!role) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const code = genCode();
  db.prepare(
    "INSERT INTO invite_codes (code, workspace_id, created_by) VALUES (?, ?, ?)"
  ).run(code, workspaceId, req.auth!.userId);
  res.json({ code });
});

workspacesRouter.get("/:workspaceId/members", (req, res) => {
  const { workspaceId } = req.params;
  if (!assertMember(req.auth!.userId, workspaceId)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const rows = db
    .prepare(
      `SELECT u.id, u.email, u.display_name as displayName, m.role
       FROM users u
       INNER JOIN workspace_memberships m ON m.user_id = u.id
       WHERE m.workspace_id = ?`
    )
    .all(workspaceId) as { id: string; email: string; displayName: string; role: string }[];
  res.json(rows);
});

workspacesRouter.delete("/:workspaceId/members/:userId", (req, res) => {
  const { workspaceId, userId } = req.params;
  const myRole = assertMember(req.auth!.userId, workspaceId);
  if (myRole !== "owner") {
    res.status(403).json({ error: "Only owner can remove members" });
    return;
  }
  if (userId === req.auth!.userId) {
    res.status(400).json({ error: "Cannot remove yourself" });
    return;
  }
  const target = db
    .prepare("SELECT role FROM workspace_memberships WHERE user_id = ? AND workspace_id = ?")
    .get(userId, workspaceId) as { role: string } | undefined;
  if (!target) {
    res.status(404).json({ error: "Member not found" });
    return;
  }
  if (target.role === "owner") {
    res.status(403).json({ error: "Cannot remove owner" });
    return;
  }
  db.prepare("DELETE FROM workspace_memberships WHERE user_id = ? AND workspace_id = ?").run(
    userId,
    workspaceId
  );
  res.json({ ok: true });
});

workspacesRouter.get("/:workspaceId/unread", (req, res) => {
  const { workspaceId } = req.params;
  const userId = req.auth!.userId;
  if (!assertMember(userId, workspaceId)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const channels = db
    .prepare(
      `SELECT c.id FROM channels c
       INNER JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = ?
       WHERE c.workspace_id = ?`
    )
    .all(userId, workspaceId) as { id: string }[];

  const channelUnread: Record<string, number> = {};
  for (const { id: channelId } of channels) {

    const readRow = db
      .prepare(
        "SELECT last_read_message_id FROM user_channel_read WHERE user_id = ? AND channel_id = ?"
      )
      .get(userId, channelId) as { last_read_message_id: string | null } | undefined;

    let afterTime = "1970-01-01";
    if (readRow?.last_read_message_id) {
      const m = db
        .prepare("SELECT created_at FROM messages WHERE id = ?")
        .get(readRow.last_read_message_id) as { created_at: string } | undefined;
      if (m) afterTime = m.created_at;
    }

    const cnt = db
      .prepare(
        `SELECT COUNT(*) as n FROM messages
         WHERE channel_id = ? AND deleted_at IS NULL
         AND user_id != ?
         AND datetime(created_at) > datetime(?)`
      )
      .get(channelId, userId, afterTime) as { n: number };
    channelUnread[channelId] = cnt.n;
  }

  const threads = db
    .prepare(
      `SELECT dt.id FROM direct_threads dt
       INNER JOIN direct_participants p ON p.thread_id = dt.id AND p.user_id = ?
       WHERE dt.workspace_id = ?`
    )
    .all(userId, workspaceId) as { id: string }[];

  const dmUnread: Record<string, number> = {};
  for (const { id: threadId } of threads) {
    const readRow = db
      .prepare(
        "SELECT last_read_message_id FROM user_dm_read WHERE user_id = ? AND thread_id = ?"
      )
      .get(userId, threadId) as { last_read_message_id: string | null } | undefined;

    let afterTime = "1970-01-01";
    if (readRow?.last_read_message_id) {
      const m = db
        .prepare("SELECT created_at FROM messages WHERE id = ?")
        .get(readRow.last_read_message_id) as { created_at: string } | undefined;
      if (m) afterTime = m.created_at;
    }

    const cnt = db
      .prepare(
        `SELECT COUNT(*) as n FROM messages
         WHERE direct_thread_id = ? AND deleted_at IS NULL
         AND user_id != ?
         AND datetime(created_at) > datetime(?)`
      )
      .get(threadId, userId, afterTime) as { n: number };
    dmUnread[threadId] = cnt.n;
  }

  res.json({ channels: channelUnread, dm: dmUnread });
});
