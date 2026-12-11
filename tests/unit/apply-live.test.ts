import { describe, expect, it } from "vitest";
import { refusal } from "../../scripts/db/apply-live.mjs";

// The gate of the one-command database apply. Nothing here connects to anything.

const ok = { ok: true } as const;
const base = {
  execute: true,
  confirm: "tok",
  token: "tok",
  owner: ok,
  appRef: "abcdefghijklmnopqrst",
  allowedRef: "abcdefghijklmnopqrst",
};

describe("apply-live refusal", () => {
  it("never refuses a dry run, and allows a fully gated run", () => {
    expect(refusal({ ...base, execute: false, confirm: undefined })).toBeNull();
    expect(refusal(base)).toBeNull();
  });
  it("refuses without the exact confirmation token", () => {
    expect(refusal({ ...base, confirm: undefined })).toContain("--confirm");
    expect(refusal({ ...base, confirm: "other" })).toContain("--confirm");
  });
  it("refuses an invalid owner connection", () => {
    expect(refusal({ ...base, owner: { ok: false, reason: "bad" } as never })).toContain(
      "owner connection",
    );
  });
  it("refuses unless SUPABASE_URL is set and is the same project as the allowed reference", () => {
    expect(refusal({ ...base, appRef: undefined as never })).toContain("SUPABASE_URL");
    expect(refusal({ ...base, allowedRef: "zzzzzzzzzzzzzzzzzzzz" })).toContain("must equal");
  });
});
