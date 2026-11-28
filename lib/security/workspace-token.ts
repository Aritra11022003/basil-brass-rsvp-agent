import { createHash, randomBytes } from "node:crypto";

/**
 * Capability-token primitives. A workspace token is a bearer secret: whoever holds it can act as
 * that workspace. There are no accounts and no proof of ownership. Only the SHA-256 hash is stored.
 */
export const WORKSPACE_COOKIE = "bb_ws";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 256 bits of entropy, base64url, 43 characters. */
export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

export function isWellFormedToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_RE.test(value);
}

export function hashToken(token: string): string {
  if (!isWellFormedToken(token)) throw new Error("malformed workspace token");
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function isTokenHash(value: unknown): value is string {
  return typeof value === "string" && HASH_RE.test(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** HttpOnly, SameSite=Lax, Secure in production, session-scoped (the server enforces expiry). */
export function workspaceCookieOptions(production: boolean) {
  return { httpOnly: true, secure: production, sameSite: "lax" as const, path: "/" };
}

/** Extracts the workspace token from a Cookie header without trusting its shape. */
export function readTokenFromCookieHeader(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() !== WORKSPACE_COOKIE) continue;
    const value = part.slice(idx + 1).trim();
    return isWellFormedToken(value) ? value : null;
  }
  return null;
}

/** True when a cookie with exactly the workspace cookie name is present, whatever its value (so a malformed one can be cleared). */
export function hasWorkspaceCookie(header: string | null): boolean {
  if (!header) return false;
  return header
    .split(";")
    .some((part) => part.slice(0, Math.max(part.indexOf("="), 0)).trim() === WORKSPACE_COOKIE);
}

/** Short, non-reversible reference for responses. Never the workspace id or the token. */
export function workspaceRef(workspaceId: string): string {
  return createHash("sha256").update(workspaceId, "utf8").digest("hex").slice(0, 8);
}
