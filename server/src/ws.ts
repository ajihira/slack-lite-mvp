import type { Server } from "node:http";
import type { WebSocket } from "ws";
import { WebSocketServer } from "ws";
import { db } from "./db.js";
import { verifyToken } from "./lib/auth.js";

type BroadcastEvent = { type: string; payload: unknown };

type ClientState = {
  socket: WebSocket;
  userId: string;
  workspaceIds: Set<string>;
};

function loadWorkspaceIds(userId: string): Set<string> {
  const rows = db
    .prepare("SELECT workspace_id FROM workspace_memberships WHERE user_id = ?")
    .all(userId) as { workspace_id: string }[];
  return new Set(rows.map((r) => r.workspace_id));
}

export function attachWebSocket(
  server: Server,
  subscribers: Set<(evt: BroadcastEvent) => void>
): void {
  const wss = new WebSocketServer({ server, path: "/ws" });

  const clients = new Map<WebSocket, ClientState>();

  const broadcastToWorkspace = (workspaceId: string, data: unknown) => {
    const raw = JSON.stringify(data);
    for (const [, st] of clients) {
      if (st.workspaceIds.has(workspaceId) && st.socket.readyState === 1) {
        st.socket.send(raw);
      }
    }
  };

  const relay: (evt: BroadcastEvent) => void = (evt) => {
    const p = evt.payload as { workspaceId?: string };
    if (!p?.workspaceId) return;
    broadcastToWorkspace(p.workspaceId, evt);
  };

  subscribers.add(relay);

  wss.on("connection", (socket, req) => {
    const url = new URL(req.url ?? "", "http://localhost");
    const token = url.searchParams.get("token");
    if (!token) {
      socket.close(4001, "token required");
      return;
    }
    let userId: string;
    try {
      const payload = verifyToken(token);
      userId = payload.sub;
    } catch {
      socket.close(4002, "invalid token");
      return;
    }

    const state: ClientState = {
      socket,
      userId,
      workspaceIds: loadWorkspaceIds(userId),
    };
    clients.set(socket, state);

    socket.send(JSON.stringify({ type: "hello", payload: { ok: true } }));

    socket.on("message", (raw) => {
      let msg: { type?: string };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.type === "refresh_workspaces") {
        const st = clients.get(socket);
        if (st) {
          st.workspaceIds = loadWorkspaceIds(st.userId);
        }
      }
    });

    socket.on("close", () => {
      clients.delete(socket);
    });
  });

  wss.on("close", () => {
    subscribers.delete(relay);
  });
}
