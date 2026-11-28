import { describe, expect, it } from "vitest";
import { EnvValidationError, isDemoMode, parseEnv } from "@/lib/config/env";

describe("parseEnv", () => {
  it("starts in Demo Mode with an empty environment", () => {
    const env = parseEnv({});
    expect(env.EMAIL_SEND_MODE).toBe("simulated");
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(isDemoMode(env)).toBe(true);
  });

  it("treats blank optional values as unset", () => {
    expect(parseEnv({ RESEND_API_KEY: "  " }).RESEND_API_KEY).toBeUndefined();
  });

  it("rejects live sending without an API key and allowlist", () => {
    expect(() => parseEnv({ EMAIL_SEND_MODE: "live" })).toThrow(EnvValidationError);
    try {
      parseEnv({ EMAIL_SEND_MODE: "live" });
    } catch (e) {
      const issues = (e as EnvValidationError).issues.join(" ");
      expect(issues).toContain("RESEND_API_KEY");
      expect(issues).toContain("EMAIL_ALLOWLIST");
    }
  });

  it("accepts live sending when key and allowlist are present", () => {
    const env = parseEnv({
      EMAIL_SEND_MODE: "live",
      RESEND_API_KEY: "re_test",
      EMAIL_ALLOWLIST: "host@example.com",
    });
    expect(isDemoMode(env)).toBe(false);
  });

  it("rejects unsupported send modes without leaking secret values", () => {
    try {
      parseEnv({ EMAIL_SEND_MODE: "yolo", RESEND_API_KEY: "re_supersecret" });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).not.toContain("re_supersecret");
    }
  });
});
