import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildTestMessage,
  confirmationToken,
  evaluateGates,
  isReserved,
  maskAddress,
  sendDecision,
} from "../../scripts/email/lib/live-test.mjs";
import { isReservedAddress } from "@/lib/email/recipients";
import { createEmailService } from "@/lib/email/service";

// The single-recipient live test: its gates, the exact message, the confirmation requirement, and proof that the application's own allowlist keeps every
// other address (a guest) out. No network is used and nothing is sent.

const GOOD = {
  RESEND_API_KEY: "re_fixture_key_0123456789",
  RESEND_FROM_EMAIL: "Basil & Brass <events@sender.basilbrass-fixture.dev>",
  EMAIL_ALLOWLIST: "tester@owner.basilbrass-fixture.dev",
  REPLY_TO_EMAIL: "rsvp@replies.basilbrass-fixture.dev",
  EMAIL_SEND_MODE: "live",
};
const root = path.resolve(import.meta.dirname, "..", "..");

describe("gates", () => {
  it("pass for one real-looking allowlisted recipient, key shape, sender and Reply-To", () => {
    const g = evaluateGates(GOOD);
    expect(g).toMatchObject({
      ok: true,
      recipient: "tester@owner.basilbrass-fixture.dev",
      fromDomain: "sender.basilbrass-fixture.dev",
    });
    expect(g.problems).toEqual([]);
  });
  it.each([
    ["no key", { RESEND_API_KEY: "" }],
    ["a key that is not a Resend key", { RESEND_API_KEY: "sk_live_nope" }],
    ["no sender", { RESEND_FROM_EMAIL: "" }],
    ["a placeholder sender", { RESEND_FROM_EMAIL: "events@example.com" }],
    ["an empty allowlist", { EMAIL_ALLOWLIST: "" }],
    ["a wildcard allowlist", { EMAIL_ALLOWLIST: "*" }],
    ["two allowlisted addresses", { EMAIL_ALLOWLIST: "a@owner.dev-x.io,b@owner.dev-x.io" }],
    ["a placeholder recipient", { EMAIL_ALLOWLIST: "someone@example.com" }],
    [
      "a different LIVE_TEST_RECIPIENT",
      { LIVE_TEST_RECIPIENT: "other@owner.basilbrass-fixture.dev" },
    ],
    ["a placeholder Reply-To", { REPLY_TO_EMAIL: "rsvp@example.org" }],
  ])("fail on %s", (_n, patch) => {
    expect(evaluateGates({ ...GOOD, ...patch }).ok).toBe(false);
  });
  it("never includes the key in anything it returns", () => {
    expect(JSON.stringify(evaluateGates(GOOD))).not.toContain(GOOD.RESEND_API_KEY);
  });
  it("agrees with the application's own placeholder rule", () => {
    for (const a of [
      "a@example.com",
      "a@x.test",
      "a@mailinator.com",
      "bad",
      "a@sender.real-co.io",
      "a@x.localhost",
    ])
      expect(isReserved(a)).toBe(isReservedAddress(a));
  });
});

describe("the message and the confirmation", () => {
  const g = evaluateGates(GOOD);
  it("is one email to the one recipient, with the event id in the subject, Reply-To, automation headers and a stable idempotency key", () => {
    const m = buildTestMessage(g, new Date("2026-12-01T10:00:00Z"));
    expect(m.to).toEqual(["tester@owner.basilbrass-fixture.dev"]);
    expect(m.subject).toBe("[EV-TEST] Basil & Brass email test");
    expect(m.replyTo).toBe("rsvp@replies.basilbrass-fixture.dev");
    expect(m.headers["Auto-Submitted"]).toBe("auto-generated");
    expect(m.idempotencyKey).toBe("live-test:2026-12-01:tester@owner.basilbrass-fixture.dev");
  });
  it("is a dry run without --send, and refuses --send without the exact token", () => {
    expect(sendDecision([], GOOD, g).send).toBe(false);
    expect(sendDecision(["--send"], GOOD, g).send).toBe(false);
    expect(sendDecision(["--send"], { ...GOOD, LIVE_TEST_CONFIRM: "yes" }, g).send).toBe(false);
    expect(
      sendDecision(["--send"], { ...GOOD, LIVE_TEST_CONFIRM: confirmationToken("other@x.io") }, g)
        .send,
    ).toBe(false);
    expect(
      sendDecision(["--send"], { ...GOOD, LIVE_TEST_CONFIRM: confirmationToken(g.recipient!) }, g)
        .send,
    ).toBe(true);
  });
  it("never sends when a gate fails, even with the right token", () => {
    const bad = evaluateGates({ ...GOOD, EMAIL_ALLOWLIST: "*" });
    expect(
      sendDecision(["--send"], { ...GOOD, LIVE_TEST_CONFIRM: "SEND-ONE-TEST-EMAIL-TO:*" }, bad)
        .send,
    ).toBe(false);
  });
  it("masks the address it prints", () => {
    expect(maskAddress("tester@owner.dev-x.io")).toBe("t***@owner.dev-x.io");
  });
});

describe("the command line", () => {
  const run = (args: string[], env: Record<string, string>) =>
    spawnSync("node", ["scripts/email/live-test-email.mjs", ...args], {
      cwd: root,
      env: { PATH: process.env.PATH ?? "", ...env } as unknown as NodeJS.ProcessEnv,
      encoding: "utf8",
    });
  it("dry run: prints the checks, masks the address, prints no key and says nothing was sent", () => {
    const r = run([], GOOD);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("NOTHING WAS SENT");
    expect(r.stdout).toContain("t***@owner.basilbrass-fixture.dev");
    expect(r.stdout).not.toContain(GOOD.RESEND_API_KEY);
    expect(r.stdout).toContain("recipient : t***@");
  });
  it("--send without the token sends nothing and says what is needed", () => {
    const r = run(["--send"], GOOD);
    expect(r.stdout).toContain("NOTHING WAS SENT");
    expect(r.stdout).not.toContain("SENT ONE");
  });
  it("--send with a failing gate exits non-zero and sends nothing", () => {
    const r = run(["--send"], { ...GOOD, EMAIL_ALLOWLIST: "*" });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("NOTHING WAS SENT");
  });
});

describe("the application's allowlist keeps every other address out", () => {
  it("a guest address is refused before the Resend client is called; the test address is sent to", async () => {
    const send = vi.fn(async () => ({ data: { id: "re_1" }, error: null }));
    const svc = createEmailService(
      {
        EMAIL_SEND_MODE: "live",
        RESEND_API_KEY: GOOD.RESEND_API_KEY,
        RESEND_FROM_EMAIL: GOOD.RESEND_FROM_EMAIL,
        EMAIL_ALLOWLIST: GOOD.EMAIL_ALLOWLIST,
      },
      () => ({ emails: { send } }),
    );
    expect(svc.mode).toBe("live");
    const req = (to: string) => ({
      kind: "acknowledgement" as const,
      from: svc.from,
      to,
      subject: "[EV-01] x",
      body: "x",
      idempotencyKey: `k:${to}`,
    });
    const guest = await svc.provider.send(req("aarav.kulkarni@guest-domain.com"));
    expect(guest).toMatchObject({ ok: false, retryable: false });
    expect(send).not.toHaveBeenCalled();
    expect((await svc.provider.send(req(GOOD.EMAIL_ALLOWLIST))).ok).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("gates with EMAIL_PROVIDER=gmail", () => {
  const GMAIL = {
    EMAIL_PROVIDER: "gmail",
    GMAIL_USER: "desk@owner.basilbrass-fixture.dev",
    GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
    EMAIL_ALLOWLIST: "tester@owner.basilbrass-fixture.dev",
  };
  it("passes with a mailbox address, a 16-letter App Password and one recipient, and needs no Resend key", () => {
    const g = evaluateGates(GMAIL);
    expect(g).toMatchObject({
      ok: true,
      provider: "gmail",
      from: "desk@owner.basilbrass-fixture.dev",
    });
    expect(JSON.stringify(g)).not.toContain("abcd");
  });
  it("fails on a missing or malformed App Password, a missing address, or a second recipient", () => {
    expect(evaluateGates({ ...GMAIL, GMAIL_APP_PASSWORD: "" }).problems.join()).toContain(
      "GMAIL_APP_PASSWORD",
    );
    expect(evaluateGates({ ...GMAIL, GMAIL_APP_PASSWORD: "short" }).ok).toBe(false);
    expect(evaluateGates({ ...GMAIL, GMAIL_USER: "" }).problems.join()).toContain("GMAIL_USER");
    expect(evaluateGates({ ...GMAIL, EMAIL_ALLOWLIST: "a@owner.dev,b@owner.dev" }).ok).toBe(false);
  });
  it("still sends nothing without --send and the exact confirmation, and the dry run prints no secret", () => {
    const g = evaluateGates(GMAIL);
    expect(sendDecision([], GMAIL, g).send).toBe(false);
    expect(sendDecision(["--send"], GMAIL, g).send).toBe(false);
    expect(
      sendDecision(["--send"], { ...GMAIL, LIVE_TEST_CONFIRM: confirmationToken(g.recipient) }, g)
        .send,
    ).toBe(true);
    const run = spawnSync(process.execPath, ["scripts/email/live-test-email.mjs"], {
      cwd: root,
      env: { PATH: process.env.PATH ?? "", ...GMAIL } as unknown as NodeJS.ProcessEnv,
      encoding: "utf8",
    });
    expect(run.stdout).toContain("NOTHING WAS SENT");
    expect(run.stdout + run.stderr).not.toContain("abcd");
    expect(run.stdout).toContain("recipient : t***@owner");
  });
});
