import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseUnavailableError, ProvisioningBusyError } from "@/lib/database/errors";
import {
  hasWorkspaceCookie,
  generateToken,
  WORKSPACE_COOKIE,
} from "@/lib/security/workspace-token";

// The database layer is replaced with controllable fakes: these tests exercise the ROUTE (feature flag, origin check,
// status codes, cookie, envelope), never a database.
const mocks = vi.hoisted(() => ({
  resolveWorkspace: vi.fn(),
  provisionWorkspace: vi.fn(),
  summarizeWorkspace: vi.fn(),
  getSql: vi.fn(() => ({ fake: true })),
}));

vi.mock("@/lib/database", async () => {
  const errors = await import("@/lib/database/errors");
  return { ...errors, ...mocks };
});

const WS = "123e4567-e89b-42d3-a456-426614174000";
const URL_ = "http://localhost/api/v1/poc/workspace";
const ctx = { workspaceId: WS };

async function load() {
  return import("@/app/api/v1/poc/workspace/route");
}
const post = (headers: Record<string, string> = { "sec-fetch-site": "same-origin" }) =>
  new NextRequest(URL_, { method: "POST", headers });
const get = (headers: Record<string, string> = {}) =>
  new NextRequest(URL_, { method: "GET", headers });

beforeEach(() => {
  vi.stubEnv("POC_ROUTES_ENABLED", "true");
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.getSql.mockReturnValue({ fake: true });
});
afterEach(() => vi.unstubAllEnvs());

describe("feature gate", () => {
  it("returns 404 NOT_FOUND for every method when the flag is not exactly 'true'", async () => {
    const { POST, GET } = await load();
    for (const value of [undefined, "", "1", "TRUE", "false"]) {
      if (value === undefined) vi.stubEnv("POC_ROUTES_ENABLED", "");
      else vi.stubEnv("POC_ROUTES_ENABLED", value);
      for (const res of [await POST(post()), await GET(get())]) {
        expect(res.status).toBe(404);
        expect((await res.json()).error.code).toBe("NOT_FOUND");
      }
    }
    expect(mocks.getSql).not.toHaveBeenCalled();
  });
});

describe("POST provisioning", () => {
  it("rejects cross-origin and header-less requests with 403 before touching the database", async () => {
    const { POST } = await load();
    const rejected: Record<string, string>[] = [
      { "sec-fetch-site": "cross-site" },
      { origin: "https://evil.example", host: "localhost" },
      {},
    ];
    for (const headers of rejected) {
      const res = await POST(post(headers));
      expect(res.status).toBe(403);
      expect((await res.json()).error.code).toBe("FORBIDDEN_ORIGIN");
    }
    expect(mocks.getSql).not.toHaveBeenCalled();
  });

  it("creates a workspace: 201, an HttpOnly SameSite=Lax cookie, a PII-free envelope", async () => {
    mocks.resolveWorkspace.mockResolvedValue(null);
    mocks.provisionWorkspace.mockResolvedValue({ status: "CREATED", context: ctx });
    const { POST } = await load();
    const res = await POST(post());
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toMatchObject({ status: "CREATED", mode: "workspace" });
    expect(body.data.workspace_ref).toMatch(/^[0-9a-f]{8}$/);
    expect(JSON.stringify(body)).not.toContain(WS);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`${WORKSPACE_COOKIE}=`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(res.headers.get("cache-control")).toBe("no-store");
    // only a 64-hex hash goes to the database, never the raw token
    const hash = mocks.provisionWorkspace.mock.calls[0][1] as string;
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    const token = /bb_ws=([^;]+)/.exec(cookie)?.[1] ?? "";
    expect(token).toHaveLength(43);
    expect(hash).not.toContain(token);
  });

  it("resumes an existing workspace without provisioning or setting a cookie", async () => {
    mocks.resolveWorkspace.mockResolvedValue(ctx);
    const { POST } = await load();
    const res = await POST(
      post({ "sec-fetch-site": "same-origin", cookie: `${WORKSPACE_COOKIE}=${generateToken()}` }),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).data.status).toBe("EXISTING");
    expect(mocks.provisionWorkspace).not.toHaveBeenCalled();
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("provisions a fresh workspace when the cookie is expired or unknown (resolve returns null)", async () => {
    mocks.resolveWorkspace.mockResolvedValue(null);
    mocks.provisionWorkspace.mockResolvedValue({ status: "CREATED", context: ctx });
    const { POST } = await load();
    const res = await POST(
      post({ "sec-fetch-site": "same-origin", cookie: `${WORKSPACE_COOKIE}=${generateToken()}` }),
    );
    expect(res.status).toBe(201);
    expect(mocks.provisionWorkspace).toHaveBeenCalledTimes(1);
  });

  it("ignores a malformed token cookie and provisions instead", async () => {
    mocks.provisionWorkspace.mockResolvedValue({ status: "CREATED", context: ctx });
    const { POST } = await load();
    const res = await POST(
      post({ "sec-fetch-site": "same-origin", cookie: `${WORKSPACE_COOKIE}=not-a-token` }),
    );
    expect(res.status).toBe(201);
    expect(mocks.resolveWorkspace).not.toHaveBeenCalled();
  });

  it("maps RATE_LIMITED to 429 with Retry-After and no cookie", async () => {
    mocks.resolveWorkspace.mockResolvedValue(null);
    mocks.provisionWorkspace.mockResolvedValue({ status: "RATE_LIMITED", context: null });
    const { POST } = await load();
    const res = await POST(post());
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect((await res.json()).error.code).toBe("RATE_LIMITED");
  });

  it("answers AT_CAPACITY and NO_TEMPLATE with read-only template mode and no cookie", async () => {
    mocks.resolveWorkspace.mockResolvedValue(null);
    const { POST } = await load();
    for (const status of ["AT_CAPACITY", "NO_TEMPLATE"]) {
      mocks.provisionWorkspace.mockResolvedValueOnce({ status, context: null });
      const res = await POST(post());
      expect(res.status).toBe(200);
      expect((await res.json()).data).toEqual({ status, mode: "template-read-only" });
      expect(res.headers.get("set-cookie")).toBeNull();
    }
  });

  it("maps busy, unavailable and unexpected failures to 503, 503 and 500 without leaking detail", async () => {
    mocks.resolveWorkspace.mockResolvedValue(null);
    const { POST } = await load();
    mocks.provisionWorkspace.mockRejectedValueOnce(new ProvisioningBusyError());
    const busy = await POST(post());
    expect(busy.status).toBe(503);
    expect(busy.headers.get("retry-after")).toBe("2");
    expect((await busy.json()).error.code).toBe("PROVISIONING_BUSY");

    mocks.provisionWorkspace.mockRejectedValueOnce(
      new DatabaseUnavailableError("postgres://u:secretpw@host"),
    );
    const down = await POST(post());
    expect(down.status).toBe(503);
    const downText = JSON.stringify(await down.json());
    expect(downText).toContain("DB_UNAVAILABLE");
    expect(downText).not.toContain("secretpw");

    mocks.provisionWorkspace.mockRejectedValueOnce(new Error("kaboom internal detail"));
    const boom = await POST(post());
    expect(boom.status).toBe(500);
    const boomText = JSON.stringify(await boom.json());
    expect(boomText).toContain("INTERNAL_ERROR");
    expect(boomText).not.toContain("kaboom");
  });

  it("every response carries a request id in the documented envelope shape", async () => {
    mocks.resolveWorkspace.mockResolvedValue(null);
    mocks.provisionWorkspace.mockResolvedValue({ status: "RATE_LIMITED", context: null });
    const { POST } = await load();
    const body = await (await POST(post())).json();
    expect(body).toEqual({
      success: false,
      error: {
        code: "RATE_LIMITED",
        message: expect.any(String),
        details: null,
        request_id: expect.stringMatching(/^req_[0-9a-f]{16}$/),
      },
    });
  });
});

describe("GET workspace summary and invalid or expired tokens", () => {
  it("returns 401 NO_WORKSPACE without a cookie and does not clear anything", async () => {
    const { GET } = await load();
    const res = await GET(get());
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("NO_WORKSPACE");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(mocks.resolveWorkspace).not.toHaveBeenCalled();
  });

  it("clears the cookie and returns 401 for a malformed token", async () => {
    const { GET } = await load();
    const res = await GET(get({ cookie: `${WORKSPACE_COOKIE}=garbage` }));
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie") ?? "").toMatch(/bb_ws=;|Max-Age=0|expires=/i);
    expect(mocks.resolveWorkspace).not.toHaveBeenCalled();
  });

  it("clears the cookie and returns 401 for an unknown or expired token (resolve returns null)", async () => {
    mocks.resolveWorkspace.mockResolvedValue(null);
    const { GET } = await load();
    const res = await GET(get({ cookie: `${WORKSPACE_COOKIE}=${generateToken()}` }));
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie") ?? "").toMatch(/bb_ws=;|Max-Age=0|expires=/i);
    expect(mocks.summarizeWorkspace).not.toHaveBeenCalled();
  });

  it("does not clear an unrelated cookie whose name merely contains the workspace cookie name", async () => {
    const { GET } = await load();
    const res = await GET(get({ cookie: `x${WORKSPACE_COOKIE}y=1; other=2` }));
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("returns only counts and a short reference for a valid token", async () => {
    mocks.resolveWorkspace.mockResolvedValue(ctx);
    mocks.summarizeWorkspace.mockResolvedValue({ events: 3, guests: 98 });
    const { GET } = await load();
    const res = await GET(get({ cookie: `${WORKSPACE_COOKIE}=${generateToken()}` }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toMatchObject({ mode: "workspace", events: 3, guests: 98 });
    expect(JSON.stringify(body)).not.toContain(WS);
    expect(Object.keys(body.data).sort()).toEqual(["events", "guests", "mode", "workspace_ref"]);
  });

  it("maps a database outage to 503 DB_UNAVAILABLE", async () => {
    mocks.resolveWorkspace.mockRejectedValue(new DatabaseUnavailableError("down"));
    const { GET } = await load();
    const res = await GET(get({ cookie: `${WORKSPACE_COOKIE}=${generateToken()}` }));
    expect(res.status).toBe(503);
  });
});

describe("hasWorkspaceCookie", () => {
  it("matches only the exact cookie name", () => {
    expect(hasWorkspaceCookie(`a=1; ${WORKSPACE_COOKIE}=x`)).toBe(true);
    expect(hasWorkspaceCookie(`${WORKSPACE_COOKIE}=`)).toBe(true);
    expect(hasWorkspaceCookie(`x${WORKSPACE_COOKIE}=1`)).toBe(false);
    expect(hasWorkspaceCookie(`${WORKSPACE_COOKIE}x=1`)).toBe(false);
    expect(hasWorkspaceCookie(`other=${WORKSPACE_COOKIE}`)).toBe(false);
    expect(hasWorkspaceCookie(null)).toBe(false);
    expect(hasWorkspaceCookie("")).toBe(false);
  });
});
