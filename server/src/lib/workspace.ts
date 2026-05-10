import { db } from "../db.js";

export function assertMember(userId: string, workspaceId: string): "owner" | "member" | null {
  const row = db
    .prepare(
      "SELECT role FROM workspace_memberships WHERE user_id = ? AND workspace_id = ?"
    )
    .get(userId, workspaceId) as { role: string } | undefined;
  if (!row) return null;
  return row.role === "owner" ? "owner" : "member";
}

export function getWorkspaceById(id: string): { id: string; name: string; slug: string } | undefined {
  return db.prepare("SELECT id, name, slug FROM workspaces WHERE id = ?").get(id) as
    | { id: string; name: string; slug: string }
    | undefined;
}
