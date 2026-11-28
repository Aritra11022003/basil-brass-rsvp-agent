import { describe, expect, it } from "vitest";
import { fail, newRequestId, ok } from "@/lib/errors/envelope";
import { isSameOriginRequest } from "@/lib/security/origin-check";
import { isPocEnabled } from "@/lib/security/poc-flag";
import { appConnectionOptions, parseAppPoolerUrl } from "@/lib/security/pooler-url";
import { checkTestTarget } from "@/lib/security/test-target-guard";
import {
  WORKSPACE_COOKIE,
  generateToken,
  hashToken,
  isTokenHash,
  isUuid,
  isWellFormedToken,
  readTokenFromCookieHeader,
  workspaceCookieOptions,
  workspaceRef,
} from "@/lib/security/workspace-token";

const REF = "abcdefghijklmnopqrst";
const HOST = "aws-0-ap-south-1.pooler.supabase.com";
const url = (
  over: Partial<{
    user: string;
    pw: string;
    host: string;
    port: string;
    query: string;
    proto: string;
  }> = {},
) =>
  `${over.proto ?? "postgresql"}://${over.user ?? `bb_app.${REF}`}:${over.pw ?? "s3cretPassw0rd"}@${over.host ?? HOST}:${over.port ?? "6543"}/postgres${over.query ?? ""}`;

const headers = (h: Record<string, string>) => ({ get: (n: string) => h[n.toLowerCase()] ?? null });

describe("capability tokens", () => {
  it("generates 256-bit base64url tokens that are all distinct", () => {
    const tokens = new Set(Array.from({ length: 1000 }, generateToken));
    expect(tokens.size).toBe(1000);
    for (const t of tokens) {
      expect(t).toHaveLength(43);
      expect(isWellFormedToken(t)).toBe(true);
    }
  });

  it("hashes deterministically to 64 hex characters and refuses malformed tokens", () => {
    const t = generateToken();
    expect(hashToken(t)).toBe(hashToken(t));
    expect(isTokenHash(hashToken(t))).toBe(true);
    expect(hashToken(t)).not.toContain(t);
    expect(() => hashToken("short")).toThrow();
    expect(() => hashToken(`${t}!`)).toThrow();
  });

  it("builds cookie options that are HttpOnly, SameSite=Lax and Secure in production", () => {
    expect(workspaceCookieOptions(true)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
    });
    expect(workspaceCookieOptions(false).secure).toBe(false);
    expect(workspaceCookieOptions(false).httpOnly).toBe(true);
  });

  it("reads only a well-formed token from the exact cookie name", () => {
    const t = generateToken();
    expect(readTokenFromCookieHeader(`a=1; ${WORKSPACE_COOKIE}=${t}; b=2`)).toBe(t);
    expect(readTokenFromCookieHeader(`x${WORKSPACE_COOKIE}=${t}`)).toBeNull();
    expect(readTokenFromCookieHeader(`${WORKSPACE_COOKIE}=${t.slice(1)}`)).toBeNull();
    expect(readTokenFromCookieHeader(`${WORKSPACE_COOKIE}=${t.slice(0, 42)}!`)).toBeNull();
    expect(readTokenFromCookieHeader(null)).toBeNull();
    expect(readTokenFromCookieHeader("")).toBeNull();
  });

  it("derives a short reference that reveals neither the id nor the token", () => {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    const ref = workspaceRef(id);
    expect(ref).toHaveLength(8);
    expect(id).not.toContain(ref);
    expect(isUuid(id)).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
  });
});

describe("same-origin check for the state-changing route", () => {
  it.each([
    [{ "sec-fetch-site": "same-origin" }, true],
    [{ "sec-fetch-site": "cross-site" }, false],
    [{ "sec-fetch-site": "same-site" }, false],
    [{ "sec-fetch-site": "none" }, false],
    [{ origin: "https://demo.example", host: "demo.example" }, true],
    [{ origin: "https://evil.example", host: "demo.example" }, false],
    [
      { origin: "https://demo.example", "x-forwarded-host": "demo.example", host: "internal:3000" },
      true,
    ],
    [{ origin: "not a url", host: "demo.example" }, false],
    [{ host: "demo.example" }, false],
    [{}, false],
  ])("%j -> %s", (h, expected) => {
    expect(isSameOriginRequest(headers(h as Record<string, string>))).toBe(expected);
  });
});

describe("response envelope", () => {
  it("matches the governing brief", () => {
    expect(ok({ a: 1 })).toEqual({ success: true, data: { a: 1 } });
    const id = newRequestId();
    expect(id).toMatch(/^req_[0-9a-f]{16}$/);
    expect(fail("X", "msg", id)).toEqual({
      success: false,
      error: { code: "X", message: "msg", details: null, request_id: id },
    });
  });
});

describe("pooler URL validation for the restricted role", () => {
  it("accepts the transaction and session pooler for bb_app", () => {
    expect(parseAppPoolerUrl(url())).toMatchObject({
      ok: true,
      mode: "transaction",
      projectRef: REF,
    });
    expect(parseAppPoolerUrl(url({ port: "5432" }))).toMatchObject({ ok: true, mode: "session" });
    expect(parseAppPoolerUrl(url({ query: "?sslmode=require" })).ok).toBe(true);
  });

  const rejected: Array<[string, string | undefined]> = [
    ["no connection string", undefined],
    ["the owner role", url({ user: `postgres.${REF}` })],
    ["service_role", url({ user: `service_role.${REF}` })],
    ["supabase_admin", url({ user: `supabase_admin.${REF}` })],
    ["bb_app without a project ref", url({ user: "bb_app" })],
    ["a direct database host", url({ host: `db.${REF}.supabase.co`, port: "5432" })],
    ["a non-Supabase host", url({ host: "localhost" })],
    ["an unexpected port", url({ port: "5433" })],
    ["TLS disabled", url({ query: "?sslmode=disable" })],
    ["a missing password", `postgresql://bb_app.${REF}@${HOST}:6543/postgres`],
    ["a non-postgres protocol", url({ proto: "https" })],
    ["garbage", "not a url"],
    ["a host override in the query string", url({ query: "?host=attacker.example" })],
    ["a port override in the query string", url({ query: "?port=5432" })],
    ["extra startup options", url({ query: "?options=-c%20x&channel_binding=disable" })],
    ["a comma-separated host list", url({ host: `attacker.example,${HOST}` })],
    ["a lookalike host suffix", url({ host: "evil.pooler.supabase.com.attacker.example" })],
    ["a duplicated sslmode", url({ query: "?sslmode=require&ssl=false" })],
    ["sslmode=verify-full (unsupported)", url({ query: "?sslmode=verify-full" })],
    ["sslmode=verify-ca (unsupported)", url({ query: "?sslmode=verify-ca" })],
    ["another database", url().replace("/postgres", "/template1")],
    ["an alternate scheme", url({ proto: "postgresql+ssh" })],
    ["an uppercase scheme", url({ proto: "POSTGRESQL" })],
    ["userinfo confusion", `postgresql://bb_app.${REF}:pw@evil.example@${HOST}:6543/postgres`],
    [
      "a fragment in the host",
      `postgresql://bb_app.${REF}:pw12345678@evil.example#@${HOST}:6543/postgres`,
    ],
    ["an IP host", url({ host: "127.0.0.1" })],
  ];
  it.each(rejected)("rejects %s without echoing the password", (_name, value) => {
    const r = parseAppPoolerUrl(value);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).not.toContain("s3cretPassw0rd");
  });
});

describe("explicit driver options", () => {
  it("come only from the validated parts and are null for anything else", () => {
    expect(appConnectionOptions(url({ pw: "p%40ss" }))).toEqual({
      host: HOST,
      port: 6543,
      user: `bb_app.${REF}`,
      pass: "p@ss",
      database: "postgres",
    });
    expect(appConnectionOptions(url({ query: "?host=attacker.example" }))).toBeNull();
    expect(appConnectionOptions(undefined)).toBeNull();
  });
});

describe("test-target guard", () => {
  it("allows only bb_app on the allow-listed project", () => {
    expect(checkTestTarget(url(), REF)).toMatchObject({ ok: true, projectRef: REF });
  });

  it("fails closed when the allow-list is missing, malformed or different", () => {
    expect(checkTestTarget(url(), undefined).ok).toBe(false);
    expect(checkTestTarget(url(), "short").ok).toBe(false);
    expect(checkTestTarget(url(), "zzzzzzzzzzzzzzzzzzzz").ok).toBe(false);
  });

  it("fails closed for the owner role, the wrong host, or no URL", () => {
    expect(checkTestTarget(url({ user: `postgres.${REF}` }), REF).ok).toBe(false);
    expect(checkTestTarget(url({ host: "localhost" }), REF).ok).toBe(false);
    expect(checkTestTarget(undefined, REF).ok).toBe(false);
  });
});

describe("proof-of-concept flag", () => {
  it("is off unless the exact value true is set", () => {
    expect(isPocEnabled({})).toBe(false);
    expect(isPocEnabled({ POC_ROUTES_ENABLED: "TRUE" })).toBe(false);
    expect(isPocEnabled({ POC_ROUTES_ENABLED: "1" })).toBe(false);
    expect(isPocEnabled({ POC_ROUTES_ENABLED: "false" })).toBe(false);
    expect(isPocEnabled({ POC_ROUTES_ENABLED: "true" })).toBe(true);
  });
});
