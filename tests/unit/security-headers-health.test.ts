import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as healthGet } from "@/app/api/v1/health/route";
import { proxy } from "@/proxy";
import { buildCsp, securityHeaders } from "@/lib/security/csp";
import { resetRateLimits } from "@/lib/security/rate-limit";

beforeEach(() => resetRateLimits());

describe("content security policy", () => {
  const prod = buildCsp(false);
  it("denies framing, plugins, base-tag injection and cross-origin forms and connections", () => {
    for (const d of [
      "default-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "connect-src 'self'",
    ])
      expect(prod).toContain(d);
  });
  it("never allows a wildcard or remote script source, and eval only in development", () => {
    expect(prod).not.toMatch(/\*|https?:\/\//);
    expect(prod).not.toContain("unsafe-eval");
    expect(buildCsp(true)).toContain("'unsafe-eval'");
    expect(prod).toContain("upgrade-insecure-requests");
  });
  it("the proxy sets the policy and companion headers on responses", () => {
    const res = proxy();
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(Object.keys(securityHeaders(false))).toHaveLength(5);
  });
});

describe("health endpoint", () => {
  const req = () => new NextRequest("http://localhost/api/v1/health");
  it("reports ok, the mode and fixed integration labels", async () => {
    const res = await healthGet(req());
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j).toMatchObject({
      status: "ok",
      mode: "simulation",
      checks: { engine: "ok", database: "not_used", email: "simulated" },
    });
    expect(["deterministic-fallback", "gemini-configured"]).toContain(j.checks.interpreter);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
  it("does not expose secrets, environment values or internals", async () => {
    const prev = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "sentinel-secret-value-1234567890";
    try {
      const text = JSON.stringify(await (await healthGet(req())).json());
      expect(text).not.toContain("sentinel-secret-value");
      expect(text).not.toMatch(/postgres|DATABASE_URL|node_modules|\/Users\/|stack/i);
    } finally {
      if (prev === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prev;
    }
  });
  it("is rate limited", async () => {
    let last = 200;
    for (let i = 0; i < 70; i += 1) last = (await healthGet(req())).status;
    expect(last).toBe(429);
  });
});
