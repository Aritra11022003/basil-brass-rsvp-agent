// Verification of server-to-server callers: provider webhooks (Svix-style signatures, as used by Resend) and the scheduler's shared secret.
// Both compare in constant time. Nothing here reads the environment: secrets are passed in by the one route that needs them.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const sha = (s: string) => createHash("sha256").update(s).digest();

/** Constant-time string equality that does not leak length. */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha(a), sha(b));
}

/** The scheduler tick endpoint accepts only a caller that presents the shared worker secret. A missing or short secret authorises nobody. */
export function verifyWorkerSecret(
  provided: string | null | undefined,
  expected: string | undefined,
): boolean {
  if (!expected || expected.length < 24) return false;
  if (!provided) return false;
  return safeEqual(provided.replace(/^Bearer\s+/i, ""), expected);
}

export type WebhookCheck =
  { ok: true } | { ok: false; reason: "missing" | "bad_secret" | "stale" | "mismatch" };

/**
 * Svix-style verification: signed content is `${id}.${timestamp}.${rawBody}`, HMAC-SHA256 with the base64 secret after the `whsec_` prefix, and the
 * header lists one or more `v1,<base64>` signatures. The timestamp must be within `toleranceSec` of now in either direction, which bounds replay.
 * The caller must pass the RAW request body; a re-serialised body will not verify.
 */
export function verifyWebhook(p: {
  secret: string | undefined;
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  rawBody: string;
  nowMs: number;
  toleranceSec?: number;
}): WebhookCheck {
  if (!p.id || !p.timestamp || !p.signature) return { ok: false, reason: "missing" };
  if (!p.secret || !p.secret.startsWith("whsec_") || p.secret.length < 12)
    return { ok: false, reason: "bad_secret" };
  const ts = Number(p.timestamp);
  if (!Number.isInteger(ts) || Math.abs(p.nowMs / 1000 - ts) > (p.toleranceSec ?? 300))
    return { ok: false, reason: "stale" };
  const key = Buffer.from(p.secret.slice("whsec_".length), "base64");
  if (key.length === 0) return { ok: false, reason: "bad_secret" };
  const expected = createHmac("sha256", key)
    .update(`${p.id}.${p.timestamp}.${p.rawBody}`)
    .digest("base64");
  const ok = p.signature
    .split(" ")
    .map((s) => s.trim())
    .filter((s) => s.startsWith("v1,"))
    .some((s) => safeEqual(s.slice(3), expected));
  return ok ? { ok: true } : { ok: false, reason: "mismatch" };
}
