import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { safeEqual, verifyWebhook, verifyWorkerSecret } from "@/lib/security/signatures";

const SECRET = `whsec_${Buffer.from("a-test-signing-key-0123456789").toString("base64")}`;
const NOW = 1_800_000_000_000;
const sign = (id: string, ts: string, body: string, secret = SECRET) =>
  `v1,${createHmac("sha256", Buffer.from(secret.slice(6), "base64"))
    .update(`${id}.${ts}.${body}`)
    .digest("base64")}`;
const ts = String(NOW / 1000);
const call = (
  over: Partial<Parameters<typeof verifyWebhook>[0]> = {},
  body = '{"type":"email.bounced"}',
) =>
  verifyWebhook({
    secret: SECRET,
    id: "msg_1",
    timestamp: ts,
    signature: sign("msg_1", ts, body),
    rawBody: body,
    nowMs: NOW,
    ...over,
  });

describe("webhook signatures", () => {
  it("accepts a correctly signed, fresh request", () => expect(call()).toEqual({ ok: true }));
  it("accepts when any one of several listed signatures matches (key rotation)", () => {
    const body = "{}";
    expect(call({ signature: `v1,AAAA ${sign("msg_1", ts, body)}`, rawBody: body })).toEqual({
      ok: true,
    });
  });
  it("rejects a tampered body, id, timestamp or signature", () => {
    expect(call({ rawBody: '{"type":"email.delivered"}' })).toEqual({
      ok: false,
      reason: "mismatch",
    });
    expect(call({ id: "msg_2" })).toEqual({ ok: false, reason: "mismatch" });
    expect(call({ signature: sign("msg_1", ts, "other") })).toEqual({
      ok: false,
      reason: "mismatch",
    });
    expect(call({ signature: "v2,abc" })).toEqual({ ok: false, reason: "mismatch" });
  });
  it("rejects a signature made with a different secret", () => {
    const other = `whsec_${Buffer.from("another-key-entirely-0123456").toString("base64")}`;
    expect(call({ signature: sign("msg_1", ts, '{"type":"email.bounced"}', other) })).toEqual({
      ok: false,
      reason: "mismatch",
    });
  });
  it("rejects replays: a stale or future timestamp, even if the signature is valid", () => {
    const old = String(NOW / 1000 - 301);
    expect(
      call({ timestamp: old, signature: sign("msg_1", old, '{"type":"email.bounced"}') }),
    ).toEqual({ ok: false, reason: "stale" });
    const future = String(NOW / 1000 + 301);
    expect(
      call({ timestamp: future, signature: sign("msg_1", future, '{"type":"email.bounced"}') }),
    ).toEqual({ ok: false, reason: "stale" });
    expect(call({ timestamp: "abc" })).toEqual({ ok: false, reason: "stale" });
  });
  it("rejects missing headers and a missing or malformed secret, so an unconfigured deployment authorises nobody", () => {
    expect(call({ id: null })).toEqual({ ok: false, reason: "missing" });
    expect(call({ signature: null })).toEqual({ ok: false, reason: "missing" });
    expect(call({ secret: undefined })).toEqual({ ok: false, reason: "bad_secret" });
    expect(call({ secret: "plain" })).toEqual({ ok: false, reason: "bad_secret" });
    expect(call({ secret: "whsec_" })).toEqual({ ok: false, reason: "bad_secret" });
  });
});

describe("worker secret", () => {
  const S = "w".repeat(32);
  it("accepts the exact secret, with or without Bearer", () => {
    expect(verifyWorkerSecret(S, S)).toBe(true);
    expect(verifyWorkerSecret(`Bearer ${S}`, S)).toBe(true);
  });
  it("rejects wrong, empty, missing and near-miss values", () => {
    expect(verifyWorkerSecret("x".repeat(32), S)).toBe(false);
    expect(verifyWorkerSecret(S.slice(0, -1), S)).toBe(false);
    expect(verifyWorkerSecret(`${S}x`, S)).toBe(false);
    expect(verifyWorkerSecret("", S)).toBe(false);
    expect(verifyWorkerSecret(null, S)).toBe(false);
  });
  it("authorises nobody when no secret, or a short secret, is configured", () => {
    expect(verifyWorkerSecret("anything", undefined)).toBe(false);
    expect(verifyWorkerSecret("", "")).toBe(false);
    expect(verifyWorkerSecret("short", "short")).toBe(false);
  });
  it("safeEqual compares values of different length without throwing", () => {
    expect(safeEqual("a", "abc")).toBe(false);
    expect(safeEqual("same", "same")).toBe(true);
  });
});
