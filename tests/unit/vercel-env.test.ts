import { describe, expect, it } from "vitest";
import { buildVercelEnv } from "../../scripts/release/lib/vercel-env.mjs";

const GOOD = {
  GMAIL_USER: "desk.fixture@gmail.com",
  GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
  SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
  SUPABASE_SECRET_FIXTURE: "k".repeat(40),
  INBOUND_RSVP_SECRET: "a".repeat(24),
  LIVE_ADMIN_SECRET: "b".repeat(24),
  LIVE_VIEW_SECRET: "c".repeat(24),
  TICK_ONLY_SECRET: "d".repeat(24),
};

describe("buildVercelEnv", () => {
  it("builds the production block: live Gmail, open uploads, Supabase store, all secrets, no spaces in the App Password", () => {
    const r = buildVercelEnv(GOOD);
    expect(r.ok).toBe(true);
    const map = Object.fromEntries(
      r.text
        .trim()
        .split("\n")
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );
    expect(map).toMatchObject({
      EMAIL_SEND_MODE: "live",
      EMAIL_PROVIDER: "gmail",
      EMAIL_INBOUND: "gmail",
      EMAIL_ALLOWLIST: "*",
      LIVE_OPEN_UPLOADS: "true",
      LIVE_STORE: "supabase",
      GMAIL_APP_PASSWORD: "abcdefghijklmnop",
      REPLY_TO_EMAIL: "desk.fixture@gmail.com",
    });
    expect(r.keys).toContain("TICK_ONLY_SECRET");
    expect(map.SUPABASE_SECRET_FIXTURE).toBe("k".repeat(40));
  });
  it("needs a server-side Supabase credential besides the URL", () => {
    const { SUPABASE_SECRET_FIXTURE: _drop, ...rest } = GOOD;
    void _drop;
    const r = buildVercelEnv(rest);
    expect(r.ok).toBe(false);
    expect(r.problems.join(" ")).toContain("server-side Supabase credential");
  });
  it("reports every missing or malformed value without echoing any value", () => {
    const r = buildVercelEnv({
      ...GOOD,
      SUPABASE_URL: "",
      GMAIL_APP_PASSWORD: "short",
      LIVE_VIEW_SECRET: GOOD.LIVE_ADMIN_SECRET,
    });
    expect(r.ok).toBe(false);
    const all = r.problems.join(" | ");
    expect(all).toContain("SUPABASE_URL is not set");
    expect(all).toContain("16-letter");
    expect(all).toContain("different");
    expect(all).not.toContain("short");
    expect(all).not.toContain(GOOD.SUPABASE_SECRET_FIXTURE);
  });
});
