import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createEvent } from "@/app/api/v1/integrations/events/route";
import { createEmailService } from "@/lib/email/service";
import { classifySmtpError, GmailSmtpProvider, stableMessageId } from "@/lib/email/gmail-smtp";
import type { GmailTransportLike } from "@/lib/email/gmail-smtp";
import type { EmailRequest } from "@/lib/email/types";
import { classifyInbound } from "@/lib/integrations/inbound-filter";
import { eventIdFromSubject, pollInbox, type InboxClient } from "@/lib/integrations/gmail-inbox";
import { gmailInboundConfigured, runGmailPoll } from "@/lib/integrations/gmail-runtime";
import { getLiveEvent } from "@/lib/integrations/live-service";
import { buildLiveDeps } from "@/lib/integrations/runtime";
import { assessReadiness } from "@/lib/integrations/readiness";
import { DEMO_GUESTS } from "@/lib/rsvp/demo-scenario";
import { buildDemoWorkbook } from "@/lib/rsvp/workbook";
import { resetRateLimits } from "@/lib/security/rate-limit";

// Gmail as the mail channel: sending over SMTP and reading replies over IMAP. Every transport and mailbox here is a fake, and fetch is stubbed to throw,
// so nothing can contact Google or a person. Credentials are fixtures.

const USER = "desk.fixture@gmail.com";
const PASS = "abcdefghijklmnop";

const req = (over: Partial<EmailRequest> = {}): EmailRequest => ({
  to: "guest@example-guest.dev",
  from: USER,
  subject: "[EV-01] You are invited",
  body: "Hello",
  idempotencyKey: "EV-01:1",
  kind: "invitation",
  ...over,
});

describe("GmailSmtpProvider", () => {
  it("sends plain text with a Message-ID derived from the idempotency key, Reply-To and headers", async () => {
    const sendMail = vi.fn(async (m: Parameters<GmailTransportLike["sendMail"]>[0]) => ({
      messageId: m.messageId,
    }));
    const p = new GmailSmtpProvider({ sendMail }, USER);
    const r = await p.send(
      req({
        replyTo: "replies@example-guest.dev",
        headers: { "Auto-Submitted": "auto-generated" },
      }),
    );
    expect(r).toEqual({
      ok: true,
      status: "sent",
      providerMessageId: stableMessageId("EV-01:1", USER),
    });
    const sent = sendMail.mock.calls[0][0];
    expect(sent).toMatchObject({
      to: "guest@example-guest.dev",
      replyTo: "replies@example-guest.dev",
    });
    expect(sent.text).toContain("Hello");
    expect(sent.text).toContain('Reply "stop"');
    expect(sent.from).toMatch(/^"Basil & Brass Events" <.+@.+>$/);
    expect(sent.headers?.["List-Unsubscribe"]).toBe(
      "<mailto:replies@example-guest.dev?subject=stop>",
    );
    expect(sent.messageId).toMatch(/^<bb-[0-9a-f]{32}@gmail\.com>$/);
    expect(sent.headers).toMatchObject({ "Auto-Submitted": "auto-generated" });
    expect(stableMessageId("EV-01:1", USER)).toBe(stableMessageId("EV-01:1", USER));
    expect(stableMessageId("EV-01:2", USER)).not.toBe(stableMessageId("EV-01:1", USER));
  });
  it("classifies errors: bad sign-in and refused messages are permanent, timeouts and 4xx are retried", () => {
    expect(classifySmtpError({ code: "EAUTH" })).toEqual({ retryable: false, code: "AUTH_FAILED" });
    expect(classifySmtpError({ responseCode: 550 })).toEqual({
      retryable: false,
      code: "SMTP_550",
    });
    expect(classifySmtpError({ responseCode: 421 })).toEqual({ retryable: true, code: "SMTP_421" });
    expect(classifySmtpError({ code: "ETIMEDOUT" }).retryable).toBe(true);
    expect(classifySmtpError(new Error("boom")).retryable).toBe(true);
  });
  it("never repeats the server's text, which can echo the account", async () => {
    const sendMail = vi.fn(async () => {
      throw Object.assign(new Error(`Invalid login: 535 for ${USER} password ${PASS}`), {
        code: "EAUTH",
      });
    });
    const r = await new GmailSmtpProvider({ sendMail }, USER).send(req());
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(USER);
    expect(JSON.stringify(r)).not.toContain(PASS);
    expect(r).toMatchObject({ retryable: false, code: "AUTH_FAILED" });
  });
  it("times out as a retryable failure", async () => {
    const sendMail = vi.fn(() => new Promise<never>(() => undefined));
    const r = await new GmailSmtpProvider({ sendMail }, USER, 20).send(req());
    expect(r).toMatchObject({ ok: false, retryable: true, code: "TIMEOUT" });
  });
});

describe("createEmailService with EMAIL_PROVIDER=gmail", () => {
  const factory = () => ({ sendMail: vi.fn(async () => ({ messageId: "<x@y>" })) });
  const resend = () => {
    throw new Error("resend must not be built");
  };
  const base = {
    EMAIL_SEND_MODE: "live",
    EMAIL_PROVIDER: "gmail",
    GMAIL_USER: USER,
    GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
    EMAIL_ALLOWLIST: "guest@example-guest.dev",
  };
  it("is live with a valid configuration (an App Password may be written with spaces)", () => {
    const svc = createEmailService(base, resend, factory);
    expect(svc).toMatchObject({ mode: "live", degraded: false, from: USER });
    expect(svc.provider.name).toBe("gmail");
  });
  it("falls back to simulated and says why when anything is missing", () => {
    for (const [patch, text] of [
      [{ GMAIL_USER: "" }, "GMAIL_USER is missing"],
      [{ GMAIL_APP_PASSWORD: "" }, "GMAIL_APP_PASSWORD is missing"],
      [{ GMAIL_APP_PASSWORD: "too-short" }, "16-letter"],
      [{ EMAIL_ALLOWLIST: "" }, "EMAIL_ALLOWLIST is empty"],
    ] as const) {
      const svc = createEmailService({ ...base, ...patch }, resend, factory);
      expect(svc).toMatchObject({ mode: "simulated", degraded: true });
      expect(svc.reasons.join(" ")).toContain(text);
    }
    expect(createEmailService(base, resend).mode).toBe("simulated");
    expect(createEmailService({ ...base, EMAIL_SEND_MODE: "" }, resend, factory).mode).toBe(
      "simulated",
    );
  });
  it("refuses a recipient outside the allowlist and a reserved address, without calling the transport", async () => {
    const sendMail = vi.fn(async () => ({ messageId: "<x@y>" }));
    const svc = createEmailService(base, resend, () => ({ sendMail }));
    const outside = await svc.provider.send(req({ to: "stranger@elsewhere.dev" }));
    expect(outside).toMatchObject({ ok: false, code: "NOT_ALLOWLISTED" });
    const open = createEmailService({ ...base, EMAIL_ALLOWLIST: "*" }, resend, () => ({
      sendMail,
    }));
    const reserved = await open.provider.send(req({ to: "someone@example.com" }));
    expect(reserved.ok).toBe(false);
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe("classifyInbound: Auto-Submitted: auto-generated", () => {
  const msg = (autoSubmitted: string) => ({
    from: "guest@example-guest.dev",
    subject: "Re: [EV-01] invitation",
    body: "Yes, I will be there.",
    headers: { "Auto-Submitted": autoSubmitted },
  });
  it("is ignored by default, as before", () => {
    expect(classifyInbound(msg("auto-generated")).kind).toBe("auto_reply");
  });
  it("is read as a reply when the opt-in is set, but real auto-responders and system senders stay ignored", () => {
    const opt = { acceptAutoGenerated: true };
    expect(classifyInbound(msg("auto-generated"), opt).kind).toBe("human");
    expect(classifyInbound(msg("auto-replied"), opt).kind).toBe("auto_reply");
    expect(classifyInbound(msg("auto-generated; foo"), opt).kind).toBe("human");
    expect(
      classifyInbound({ ...msg("auto-generated"), from: "mailer-daemon@googlemail.com" }, opt).kind,
    ).toBe("bounce");
    expect(classifyInbound({ ...msg("auto-generated"), from: "noreply@x.dev" }, opt).kind).toBe(
      "auto_reply",
    );
  });
});

// ---- reading replies ---------------------------------------------------------------------------------------------------------

const BASE = "http://localhost/api/v1/integrations";
const ADMIN = "fixture-admin-secret-9876543210";
const guest = DEMO_GUESTS[0];

function mime(over: {
  from?: string;
  subject?: string;
  messageId?: string;
  body?: string;
  extra?: string[];
}) {
  const lines = [
    `From: ${over.from ?? guest.email}`,
    `To: ${USER}`,
    `Subject: ${over.subject ?? "Re: [EV-01] You are invited"}`,
    `Message-ID: ${over.messageId ?? "<reply-1@mail.example-guest.dev>"}`,
    "Date: Wed, 02 Dec 2026 10:00:00 +0000",
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    ...(over.extra ?? []),
    "",
    over.body ?? "Yes, I will be there.",
    "",
  ];
  return Buffer.from(lines.join("\r\n"));
}

class FakeInbox implements InboxClient {
  seen: number[] = [];
  closed = false;
  constructor(private msgs: { uid: number; source: Buffer }[]) {}
  async fetchUnseen() {
    return this.msgs.filter((m) => !this.seen.includes(m.uid));
  }
  async markSeen(uid: number) {
    this.seen.push(uid);
  }
  async close() {
    this.closed = true;
  }
}

beforeEach(() => {
  resetRateLimits();
  (globalThis as { __bbLiveStores?: unknown }).__bbLiveStores = undefined;
  vi.stubEnv("LIVE_ADMIN_SECRET", ADMIN);
  vi.stubEnv("EMAIL_SEND_MODE", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("network must not be used in tests");
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function demoEvent() {
  const f = new FormData();
  f.set("file", new File([new Uint8Array(await buildDemoWorkbook())], "demo.xlsx"));
  const res = await createEvent(
    new NextRequest(`${BASE}/events`, {
      method: "POST",
      body: f,
      headers: { authorization: `Bearer ${ADMIN}` },
    } as never),
  );
  expect(res.status).toBeLessThan(300);
  return buildLiveDeps();
}
const since = new Date("2026-11-25T00:00:00Z");

describe("pollInbox", () => {
  it("reads the event id from the subject tag", () => {
    expect(eventIdFromSubject("Re: [EV-01] You are invited")).toBe("EV-01");
    expect(eventIdFromSubject("Hello there")).toBeNull();
    expect(eventIdFromSubject(undefined)).toBeNull();
  });
  it("applies a guest's reply once, marks it read, and treats a second delivery as a duplicate", async () => {
    const deps = await demoEvent();
    const inbox = new FakeInbox([{ uid: 7, source: mime({}) }]);
    const first = await pollInbox(deps, inbox, { since });
    expect(first).toMatchObject({ fetched: 1, applied: 1, errors: 0 });
    expect(inbox.seen).toEqual([7]);
    const after = await getLiveEvent(deps, "EV-01");
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    const g = after.data.state.guests.find((x) => x.guest.guestId === guest.guestId);
    expect(g?.status).toBe("CONFIRMED");
    // A thank-you to the guest is queued by the service, exactly as for the HTTP endpoint (never sent here: sending is simulated).
    expect(
      after.data.deliveries.some((d) => d.kind === "acknowledgement" && d.to === guest.email),
    ).toBe(true);
    // The same message arriving again (for example because marking it read failed) is recognised.
    const again = await pollInbox(deps, new FakeInbox([{ uid: 8, source: mime({}) }]), { since });
    expect(again).toMatchObject({ duplicates: 1, applied: 0 });
  });
  it("leaves mail without an event tag, and our own outgoing mail, untouched and unread", async () => {
    const deps = await demoEvent();
    const inbox = new FakeInbox([
      { uid: 1, source: mime({ subject: "Lunch on Friday?" }) },
      { uid: 2, source: mime({ messageId: "<bb-0123456789abcdef0123456789abcdef@gmail.com>" }) },
      { uid: 3, source: mime({ body: "   " }) },
    ]);
    const r = await pollInbox(deps, inbox, { since });
    expect(r).toMatchObject({ fetched: 3, skipped: 3, applied: 0 });
    expect(inbox.seen).toEqual([]);
  });
  it("ignores an automatic reply (marked read, nothing applied) and rejects a stranger for good", async () => {
    const deps = await demoEvent();
    const inbox = new FakeInbox([
      {
        uid: 1,
        source: mime({
          messageId: "<ooo@x.dev>",
          extra: ["Auto-Submitted: auto-replied"],
          subject: "Automatic reply: [EV-01] You are invited",
        }),
      },
      { uid: 2, source: mime({ messageId: "<s@x.dev>", from: "stranger@nowhere.dev" }) },
    ]);
    const r = await pollInbox(deps, inbox, { since });
    expect(r).toMatchObject({ ignored: 1, rejected: 1, applied: 0 });
    expect(inbox.seen).toEqual([1, 2]);
  });
  it("reads a display-name From, and a scripted sender's auto-generated header only when opted in", async () => {
    const scripted = mime({
      from: `"Guest One" <${guest.email}>`,
      messageId: "<g1@x.dev>",
      extra: ["Auto-Submitted: auto-generated"],
    });
    const off = await demoEvent();
    expect(
      await pollInbox(off, new FakeInbox([{ uid: 1, source: scripted }]), { since }),
    ).toMatchObject({ ignored: 1, applied: 0 });
    (globalThis as { __bbLiveStores?: unknown }).__bbLiveStores = undefined;
    const on = { ...(await demoEvent()), acceptAutoGenerated: true };
    expect(
      await pollInbox(on, new FakeInbox([{ uid: 1, source: scripted }]), { since }),
    ).toMatchObject({ applied: 1, ignored: 0 });
  });
  it("leaves a message unread when the service fails, so the next poll retries it", async () => {
    const deps = await demoEvent();
    const broken = {
      ...deps,
      events: {
        ...deps.events,
        get: async () => {
          throw new Error("store down");
        },
      },
    } as typeof deps;
    const inbox = new FakeInbox([{ uid: 5, source: mime({}) }]);
    const r = await pollInbox(broken, inbox, { since });
    expect(r).toMatchObject({ errors: 1, applied: 0 });
    expect(inbox.seen).toEqual([]);
  });
  it("stops at the deadline and says so", async () => {
    const deps = await demoEvent();
    const inbox = new FakeInbox([{ uid: 1, source: mime({}) }]);
    const r = await pollInbox(deps, inbox, { since, deadline: deps.now() - 1 });
    expect(r).toMatchObject({ truncated: true, applied: 0 });
  });
});

describe("runGmailPoll", () => {
  const env = {
    EMAIL_INBOUND: "gmail",
    GMAIL_USER: USER,
    GMAIL_APP_PASSWORD: PASS,
  } as unknown as NodeJS.ProcessEnv;
  it("does nothing, and builds no mailbox client, unless Gmail inbound is fully configured", async () => {
    const make = vi.fn();
    const deps = await demoEvent();
    for (const e of [
      {},
      { ...env, EMAIL_INBOUND: "" },
      { ...env, GMAIL_USER: "" },
      { ...env, GMAIL_APP_PASSWORD: "short" },
    ] as NodeJS.ProcessEnv[]) {
      expect(gmailInboundConfigured(e)).toBe(false);
      expect(await runGmailPoll(deps, { env: e, makeInbox: make })).toBeNull();
    }
    expect(make).not.toHaveBeenCalled();
  });
  it("reads, then closes the mailbox, and reports a mailbox failure without the account name", async () => {
    const deps = await demoEvent();
    const inbox = new FakeInbox([{ uid: 1, source: mime({}) }]);
    const ok = await runGmailPoll(deps, { env, makeInbox: () => inbox });
    expect(ok).toMatchObject({ ok: true, applied: 1 });
    expect(inbox.closed).toBe(true);
    const bad: InboxClient = {
      fetchUnseen: async () => {
        throw new Error(`login failed for ${USER} ${PASS}`);
      },
      markSeen: async () => undefined,
      close: async () => undefined,
    };
    const failed = await runGmailPoll(deps, { env, makeInbox: () => bad });
    expect(failed).toMatchObject({ ok: false });
    expect(JSON.stringify(failed)).not.toContain(USER);
    expect(JSON.stringify(failed)).not.toContain(PASS);
  });
});

describe("readiness with Gmail", () => {
  const secrets = {
    INBOUND_RSVP_SECRET: "a".repeat(24),
    LIVE_ADMIN_SECRET: "b".repeat(24),
    LIVE_VIEW_SECRET: "c".repeat(24),
    TICK_ONLY_SECRET: "d".repeat(24),
  };
  const store = { selected: true, urlOk: true, keyPresent: true };
  it("checks the mailbox settings instead of the Resend ones, and needs no Resend webhook", async () => {
    const good = await assessReadiness(
      {
        ...secrets,
        EMAIL_PROVIDER: "gmail",
        EMAIL_INBOUND: "gmail",
        GMAIL_USER: USER,
        GMAIL_APP_PASSWORD: PASS,
        EMAIL_ALLOWLIST: "me@example-guest.dev",
        EMAIL_SEND_MODE: "live",
      },
      { store },
    );
    expect(good.blockers).toEqual([]);
    expect(good.ready_for_live).toBe(true);
    const ids = good.checks.map((c) => c.id);
    expect(ids).toContain("gmail.user");
    expect(ids).not.toContain("resend.api_key");
    expect(JSON.stringify(good)).not.toContain(PASS);
    expect(JSON.stringify(good)).not.toContain("desk.fixture");
    const bad = await assessReadiness(
      { ...secrets, EMAIL_PROVIDER: "gmail", GMAIL_USER: "", GMAIL_APP_PASSWORD: "x" },
      { store },
    );
    expect(bad.blockers).toEqual(expect.arrayContaining(["gmail.user", "gmail.app_password"]));
  });
});
