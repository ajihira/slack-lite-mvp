import jwt from "jsonwebtoken";

const JWT_SECRET = process.env.JWT_SECRET ?? "dev-secret-change-in-production";

export type JwtPayload = { sub: string; email: string };

const WEEK_SEC = 7 * 24 * 60 * 60;

export function signToken(payload: JwtPayload, expiresInSeconds = WEEK_SEC): string {
  const options: jwt.SignOptions = { expiresIn: expiresInSeconds };
  return jwt.sign(payload, JWT_SECRET, options);
}

export function verifyToken(token: string): JwtPayload {
  return jwt.verify(token, JWT_SECRET) as JwtPayload;
}
