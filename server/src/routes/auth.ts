import { Router } from "express";
import bcrypt from "bcryptjs";
import { nanoid } from "nanoid";
import { db } from "../db.js";
import { signToken } from "../lib/auth.js";
import { requireAuth } from "../middleware/requireAuth.js";

export const authRouter = Router();

authRouter.post("/register", (req, res) => {
  const { email, password, displayName } = req.body as Record<string, string>;
  if (!email || !password || !displayName) {
    res.status(400).json({ error: "email, password, displayName required" });
    return;
  }
  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email.toLowerCase()) as
    | { id: string }
    | undefined;
  if (existing) {
    res.status(409).json({ error: "Email already registered" });
    return;
  }
  const id = nanoid();
  const password_hash = bcrypt.hashSync(password, 10);
  db.prepare(
    "INSERT INTO users (id, email, password_hash, display_name) VALUES (?, ?, ?, ?)"
  ).run(id, email.toLowerCase(), password_hash, displayName);
  const token = signToken({ sub: id, email: email.toLowerCase() });
  res.status(201).json({
    token,
    user: { id, email: email.toLowerCase(), displayName },
  });
});

authRouter.post("/login", (req, res) => {
  const { email, password } = req.body as Record<string, string>;
  if (!email || !password) {
    res.status(400).json({ error: "email and password required" });
    return;
  }
  const row = db
    .prepare("SELECT id, email, password_hash, display_name FROM users WHERE email = ?")
    .get(email.toLowerCase()) as
    | { id: string; email: string; password_hash: string; display_name: string }
    | undefined;
  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }
  const token = signToken({ sub: row.id, email: row.email });
  res.json({
    token,
    user: { id: row.id, email: row.email, displayName: row.display_name },
  });
});

authRouter.get("/me", requireAuth, (req, res) => {
  const row = db
    .prepare("SELECT id, email, display_name FROM users WHERE id = ?")
    .get(req.auth!.userId) as { id: string; email: string; display_name: string } | undefined;
  if (!row) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  res.json({
    id: row.id,
    email: row.email,
    displayName: row.display_name,
  });
});

authRouter.patch("/me", requireAuth, (req, res) => {
  const { displayName } = req.body as { displayName?: string };
  if (!displayName || typeof displayName !== "string") {
    res.status(400).json({ error: "displayName required" });
    return;
  }
  db.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(displayName, req.auth!.userId);
  res.json({ ok: true });
});
