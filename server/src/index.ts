import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import { db, migrate } from "./db.js";
import { authRouter } from "./routes/auth.js";
import { workspacesRouter } from "./routes/workspaces.js";
import { channelsRouter } from "./routes/channels.js";
import { messagesRouter } from "./routes/messages.js";
import { dmRouter } from "./routes/dm.js";
import { attachWebSocket } from "./ws.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

migrate();

const app = express();
const server = http.createServer(app);
const clientDist = path.join(__dirname, "..", "..", "client", "dist");

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "1mb" }));

type BroadcastEvent = { type: string; payload: unknown };
const subscribers = new Set<(evt: BroadcastEvent) => void>();

app.set("broadcast", (evt: BroadcastEvent) => {
  for (const fn of subscribers) {
    try {
      fn(evt);
    } catch {
      /* ignore */
    }
  }
});

app.use("/api/auth", authRouter);
app.use("/api/workspaces", workspacesRouter);
app.use("/api/channels", channelsRouter);
app.use("/api/messages", messagesRouter);
app.use("/api/dm", dmRouter);

/* Express 5 / path-to-regexp v8 では app.get('*') が無効なため、SPA フォールバックは middleware で処理する */
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.use((req, res, next) => {
    if (req.path.startsWith("/api")) {
      return next();
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      return next();
    }
    res.sendFile(path.join(clientDist, "index.html"), (err) => {
      if (err) next(err);
    });
  });
}

attachWebSocket(server, subscribers);

const PORT = Number(process.env.PORT) || 3000;
server.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});

process.on("SIGINT", () => {
  db.close();
  process.exit(0);
});
