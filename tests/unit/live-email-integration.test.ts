import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryDeliveryStore } from "@/lib/email/outbox";
import { ReservedRecipientGuard, isReservedAddress } from "@/lib/email/recipients";
import { ResendSdkProvider, classifyResendError, type ResendLike } from "@/lib/email/resend-sdk";
import { createEmailService } from "@/lib/email/service";
import { InMemoryLiveEventStore } from "@/lib/integrations/event-store";
import { InMemoryLiveOpsStore } from "@/lib/integrations/ops-store";
import { inboundRsvpSchema } from "@/lib/integrations/inbound-schema";
import {
  activateLiveEvent,
  closeLiveEvent,
  getLiveEvent,
  handleInboundRsvp,
  tickLiveEvent,
  type LiveDeps,
} from "@/lib/integrations/live-service";
import { fallbackResult } from "@/lib/rsvp/fallback";
import type { EventConfig, GuestRecord } from "@/lib/rsvp/types";

// Live email integration: the Resend SDK is a MOCK in every test, and global fetch is stubbed to throw, so no network request can be made.
// Fixture addresses use a fabricated, non-reserved domain on purpose: they must pass the placeholder guard, and the mock receives them.

const D = "basilbrass-fixture.dev";
const SENDER = `Basil & Brass <events@sender.${D}>`;
const LIVE_ENV = {
  EMAIL_SEND_MODE: "live",
  RESEND_API_KEY: "re_fixture_key_0123456789",
  RESEND_FROM_EMAIL: SENDER,
  EMAIL_ALLOWLIST: "*",
};
const config: EventConfig = {
  eventId: "EV-77",
  eventName: "Fixture Dinner",
  venueCapacity: 4,
  hostEmail: `host@hosts.${D}`,
  reminderGapMinutes: 30,
  rsvpWindowMinutes: 120,
};
const guest = (n: number, name: string, vip = false): GuestRecord => ({
  guestId: `G00${n}`,
  name,
  email: `${name.split(" ")[0].toLowerCase()}@guests.${D}`,
  vip,
  rowNumber: n + 1,
});
const guests = [
  guest(1, "Asha Rao"),
  guest(2, "Bimal Sen"),
  guest(3, "Chitra Iyer", true),
  guest(4, "Dev Patel"),
  guest(5, "Esha Nair"),
  guest(6, "Farid Khan", true),
];
const asha = guests[0].email;
const bimal = guests[1].email;
const dev = guests[3].email;
const esha = guests[4].email;

type Reply = {
  data: { id: string } | null;
  error: { message: string; name: string; statusCode: number | null } | null;
};

function mockResend(script: Reply[] = []) {
  const calls: Array<{ payload: Parameters<ResendLike["emails"]["send"]>[0]; key?: string }> = [];
  const queue = [...script];
  const client: ResendLike = {
    emails: {
      send: vi.fn(async (payload, options) => {
        calls.push({ payload, key: options?.idempotencyKey });
        return queue.shift() ?? { data: { id: `re_msg_${calls.length}` }, error: null };
      }),
    },
  };
  return { client, calls };
}

function liveDeps(client: ResendLike, clock: { t: number }, over: Partial<LiveDeps> = {}) {
  const email = createEmailService(LIVE_ENV, () => client);
  expect(email.mode).toBe("live");
  const deps: LiveDeps = {
    events: new InMemoryLiveEventStore(),
    deliveries: new InMemoryDeliveryStore(),
    ops: new InMemoryLiveOpsStore(),
    email,
    interpret: async (m) => fallbackResult(m, "fixture reader"),
    now: () => clock.t,
    ...over,
  };
  return deps;
}

const payload = (message_id: string, from: string, body: string) => ({
  message_id,
  event_id: "EV-77",
  from,
  body,
});

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn(() => {
    throw new Error("network must not be used in tests");
  });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled(); // no test, anywhere in this file, may reach the network
  vi.unstubAllGlobals();
});

describe("choosing the email service", () => {
  it("is simulated by default and never builds a provider client", () => {
    const make = vi.fn();
    for (const env of [
      {},
      { EMAIL_SEND_MODE: "simulated", RESEND_API_KEY: "re_fixture_key_0123456789" },
    ]) {
      const s = createEmailService(env, make);
      expect(s.mode).toBe("simulated");
      expect(s.provider.live).toBe(false);
      expect(s.degraded).toBe(false);
    }
    expect(make).not.toHaveBeenCalled();
  });

  it.each([
    ["a missing API key", { ...LIVE_ENV, RESEND_API_KEY: "" }, /RESEND_API_KEY is missing/],
    ["an API key of the wrong shape", { ...LIVE_ENV, RESEND_API_KEY: "sk-nope" }, /start with re_/],
    ["a missing sender", { ...LIVE_ENV, RESEND_FROM_EMAIL: "" }, /RESEND_FROM_EMAIL is missing/],
    [
      "a sender that is not an address",
      { ...LIVE_ENV, RESEND_FROM_EMAIL: "Basil & Brass" },
      /not a valid sender/,
    ],
    [
      "a placeholder sender",
      { ...LIVE_ENV, RESEND_FROM_EMAIL: "events@example.com" },
      /placeholder or reserved/,
    ],
    ["an empty allowlist", { ...LIVE_ENV, EMAIL_ALLOWLIST: "" }, /EMAIL_ALLOWLIST is empty/],
  ])("%s falls back to simulated, says why, and builds no client", (_n, env, reason) => {
    const make = vi.fn();
    const s = createEmailService(env, make);
    expect(s.mode).toBe("simulated");
    expect(s.degraded).toBe(true);
    expect(s.reasons.join(" ")).toMatch(reason);
    expect(JSON.stringify(s.reasons)).not.toContain(env.RESEND_API_KEY || "never-present");
    expect(make).not.toHaveBeenCalled();
  });

  it("is live only when mode, key, sender and allowlist are all present; EMAIL_FROM still works as the sender", () => {
    const { client } = mockResend();
    const s = createEmailService(
      { ...LIVE_ENV, RESEND_FROM_EMAIL: undefined, EMAIL_FROM: SENDER },
      () => client,
    );
    expect(s.mode).toBe("live");
    expect(s.from).toBe(SENDER);
  });
});

describe("the Resend SDK provider (mocked)", () => {
  const request = {
    to: asha,
    from: SENDER,
    subject: "[EV-77] You are invited",
    body: "Hello",
    idempotencyKey: "EV-77:1",
    kind: "invitation" as const,
  };

  it("sends plain text to one recipient with an idempotency key and returns the provider id", async () => {
    const { client, calls } = mockResend([{ data: { id: "re_abc123" }, error: null }]);
    const res = await new ResendSdkProvider(client).send(request);
    expect(res).toEqual({ ok: true, status: "sent", providerMessageId: "re_abc123" });
    expect(calls[0].payload).toEqual({
      from: SENDER,
      to: [asha],
      subject: request.subject,
      text: "Hello",
    });
    expect(calls[0].key).toBe("EV-77:1");
  });

  it.each([
    ["rate limited", { message: "slow down", name: "rate_limit_exceeded", statusCode: 429 }, true],
    [
      "a provider outage",
      { message: "oops", name: "internal_server_error", statusCode: 500 },
      true,
    ],
    [
      "no HTTP status (the request never completed)",
      { message: "x", name: "application_error", statusCode: null },
      true,
    ],
    [
      "an invalid sender",
      { message: "bad from", name: "invalid_from_address", statusCode: 422 },
      false,
    ],
    ["an invalid API key", { message: "bad key", name: "invalid_api_key", statusCode: 403 }, false],
    ["a validation error", { message: "bad to", name: "validation_error", statusCode: 422 }, false],
  ])("classifies %s", async (_n, error, retryable) => {
    const { client } = mockResend([{ data: null, error }]);
    const res = await new ResendSdkProvider(client).send(request);
    expect(res).toMatchObject({ ok: false, retryable, code: error.name });
    expect(classifyResendError(error)).toBe(retryable ? "retry" : "permanent");
  });

  it("treats a thrown error, a timeout and a response without an id as retryable failures", async () => {
    const thrown: ResendLike = {
      emails: {
        send: async () => {
          throw new Error("socket hang up");
        },
      },
    };
    expect(await new ResendSdkProvider(thrown).send(request)).toMatchObject({
      ok: false,
      retryable: true,
      code: "NETWORK",
    });
    const never: ResendLike = { emails: { send: () => new Promise(() => {}) } };
    expect(await new ResendSdkProvider(never, 20).send(request)).toMatchObject({
      ok: false,
      retryable: true,
      code: "TIMEOUT",
    });
    const { client } = mockResend([{ data: null, error: null }]);
    expect(await new ResendSdkProvider(client).send(request)).toMatchObject({
      ok: false,
      retryable: true,
      code: "BAD_PROVIDER_RESPONSE",
    });
  });
});

describe("placeholder recipients are never contacted", () => {
  it.each([
    "a@example.com",
    "a@mail.example.org",
    "a@host.invalid",
    "a@x.test",
    "a@localhost",
    "not-an-address",
  ])("%s is refused before the provider is called", async (to) => {
    expect(isReservedAddress(to)).toBe(true);
    const { client } = mockResend();
    const res = await new ReservedRecipientGuard(new ResendSdkProvider(client)).send({
      to,
      from: SENDER,
      subject: "s",
      body: "b",
      idempotencyKey: "k",
      kind: "invitation",
    });
    expect(res).toMatchObject({ ok: false, retryable: false, code: "RESERVED_RECIPIENT" });
    expect(client.emails.send).not.toHaveBeenCalled();
  });
  it("a real-looking address is allowed through", () =>
    expect(isReservedAddress(asha)).toBe(false));
});

describe("activation: invitations go to the real guests, once", () => {
  it("emails every guest at their workbook address from the configured sender, logs provider ids, and refuses a second activation", async () => {
    const { client, calls } = mockResend();
    const clock = { t: 1_000_000 };
    const deps = liveDeps(client, clock);
    const res = await activateLiveEvent(deps, { config, guests, source: "fixture" });
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(6);
    expect(calls.map((c) => c.payload.to[0]).sort()).toEqual(guests.map((g) => g.email).sort());
    expect(new Set(calls.map((c) => c.payload.from))).toEqual(new Set([SENDER]));
    expect(calls.every((c) => c.payload.subject.startsWith("[EV-77]"))).toBe(true);
    const log = await getLiveEvent(deps, "EV-77");
    if (!log.ok) throw new Error("log");
    expect(log.data.deliveries).toHaveLength(6);
    expect(
      log.data.deliveries.every(
        (d) => d.state === "sent" && /^re_msg_/.test(d.provider_message_id ?? ""),
      ),
    ).toBe(true);
    expect(res.ok && res.data.email).toMatchObject({ mode: "live", degraded: false });

    const again = await activateLiveEvent(deps, { config, guests, source: "fixture" });
    expect(again).toMatchObject({ ok: false, status: 409, code: "EVENT_EXISTS" });
    expect(calls).toHaveLength(6); // no duplicate invitation
  });

  it("with live sending on, a workbook containing example.com addresses is refused and nothing is sent", async () => {
    const { client, calls } = mockResend();
    const deps = liveDeps(client, { t: 1 });
    const res = await activateLiveEvent(deps, {
      config,
      guests: [...guests, { ...guest(7, "Gita Rao"), email: "gita@example.com" }],
      source: "fixture",
    });
    expect(res).toMatchObject({ ok: false, status: 422, code: "RESERVED_RECIPIENTS" });
    expect(calls).toHaveLength(0);
    expect(await deps.events.get("EV-77")).toBeNull();
  });

  it("in simulated mode nothing is sent and every message is labelled simulated", async () => {
    const make = vi.fn();
    const clock = { t: 1 };
    const deps: LiveDeps = {
      ...liveDeps(mockResend().client, clock),
      email: createEmailService({}, make),
    };
    const res = await activateLiveEvent(deps, { config, guests, source: "fixture" });
    expect(
      res.ok &&
        res.data.emails.every(
          (e) => e.state === "simulated" && e.provider_message_id?.startsWith("sim:"),
        ),
    ).toBe(true);
    expect(make).not.toHaveBeenCalled();
  });
});

describe("inbound replies", () => {
  async function setup(script: Reply[] = []) {
    const m = mockResend(script);
    const clock = { t: 1_000_000 };
    const deps = liveDeps(m.client, clock);
    await activateLiveEvent(deps, { config, guests, source: "fixture" });
    m.calls.length = 0; // look only at what the replies cause
    return { ...m, clock, deps };
  }

  it("a clear yes is processed by the engine and the guest gets one thank-you at their own address", async () => {
    const { deps, calls } = await setup();
    const res = await handleInboundRsvp(
      deps,
      payload("m-1", asha, "Yes, bringing 1 friend. I'm vegetarian."),
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data).toMatchObject({
      duplicate: false,
      guest_id: "G001",
      guest_status: "CONFIRMED",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].payload.to).toEqual([asha]);
    expect(calls[0].payload.subject).toBe("[EV-77] Thank you: Fixture Dinner");
    expect(calls[0].payload.text).toContain("a party of 2");
    expect(res.data.emails[0]).toMatchObject({ kind: "acknowledgement", to: asha, state: "sent" });
    expect(res.data.emails[0].provider_message_id).toBe("re_msg_1");
  });

  it("an unclear reply gets exactly one clarification, to the guest; a second unclear reply gets none", async () => {
    const { deps, calls } = await setup();
    await handleInboundRsvp(deps, payload("m-1", bimal, "maybe, not sure"));
    expect(calls.map((c) => [c.payload.to[0], c.payload.subject])).toEqual([
      [bimal, "[EV-77] A quick question about Fixture Dinner"],
    ]);
    await handleInboundRsvp(deps, payload("m-2", bimal, "still can't say"));
    expect(calls).toHaveLength(1);
  });

  it("a guest who then answers the clarification with yes gets the thank-you", async () => {
    const { deps, calls } = await setup();
    await handleInboundRsvp(deps, payload("m-1", bimal, "maybe"));
    await handleInboundRsvp(deps, payload("m-2", bimal, "Yes, I will come"));
    expect(calls.map((c) => c.payload.subject.replace(/Fixture Dinner/, "X"))).toEqual([
      "[EV-77] A quick question about X",
      "[EV-77] Thank you: X",
    ]);
  });

  it("a decline and an opt-out send nothing, and later queued messages to them are suppressed", async () => {
    const { deps, calls, clock } = await setup();
    const decline = await handleInboundRsvp(deps, payload("m-1", dev, "Sorry, I can't make it"));
    const optOut = await handleInboundRsvp(deps, payload("m-2", esha, "Please stop emailing me"));
    expect(decline.ok && optOut.ok).toBe(true);
    expect(calls).toHaveLength(0);
    // reminders go to the others only, never to the decliner or the opted-out guest
    clock.t += 31 * 60_000;
    await tickLiveEvent(deps, "EV-77");
    const to = calls.map((c) => c.payload.to[0]);
    expect(to).not.toContain(dev);
    expect(to).not.toContain(esha);
    expect(to.length).toBeGreaterThan(0);
  });

  it("a duplicate message id is acknowledged as a duplicate and changes and sends nothing", async () => {
    const { deps, calls } = await setup();
    await handleInboundRsvp(deps, payload("m-1", asha, "Yes"));
    const sentBefore = calls.length;
    const again = await handleInboundRsvp(deps, payload("m-1", asha, "Yes"));
    expect(again).toMatchObject({ ok: true, data: { duplicate: true, emails: [] } });
    expect(calls).toHaveLength(sentBefore);
    const log = await getLiveEvent(deps, "EV-77");
    expect(log.ok && log.data.state.guests[0].replyCount).toBe(1);
  });

  it("rejects an unknown event, an unmatched guest and a mismatched guest id, without touching the event", async () => {
    const { deps, calls } = await setup();
    expect(
      await handleInboundRsvp(deps, { ...payload("m-1", asha, "Yes"), event_id: "EV-99" }),
    ).toMatchObject({ ok: false, status: 404, code: "EVENT_NOT_FOUND" });
    expect(
      await handleInboundRsvp(deps, payload("m-2", `stranger@guests.${D}`, "Yes")),
    ).toMatchObject({ ok: false, status: 422, code: "GUEST_NOT_FOUND" });
    expect(
      await handleInboundRsvp(deps, {
        message_id: "m-3",
        event_id: "EV-77",
        guest_id: "G999",
        body: "Yes",
      }),
    ).toMatchObject({ ok: false, status: 422, code: "GUEST_NOT_FOUND" });
    expect(
      await handleInboundRsvp(deps, {
        message_id: "m-4",
        event_id: "EV-77",
        guest_id: "G001",
        from: bimal,
        body: "Yes",
      }),
    ).toMatchObject({ ok: false, status: 422, code: "GUEST_MISMATCH" });
    expect(calls).toHaveLength(0);
    const log = await getLiveEvent(deps, "EV-77");
    expect(log.ok && log.data.state.guests.every((g) => g.status === "INVITED")).toBe(true);
  });

  it("guest_id alone identifies the guest, and the reply is then sent to that guest's own address", async () => {
    const { deps, calls } = await setup();
    const res = await handleInboundRsvp(deps, {
      message_id: "m-1",
      event_id: "EV-77",
      guest_id: "G001",
      body: "Yes",
    });
    expect(res.ok).toBe(true);
    expect(calls[0].payload.to).toEqual([asha]);
  });

  it("a reply after the event is closed is refused with 409 and sends nothing", async () => {
    const { deps, calls } = await setup();
    await closeLiveEvent(deps, "EV-77");
    calls.length = 0;
    const res = await handleInboundRsvp(deps, payload("m-1", asha, "Yes"));
    expect(res).toMatchObject({ ok: false, status: 409, code: "EVENT_CLOSED" });
    expect(calls).toHaveLength(0);
  });

  it("closing emails the host (Final headcount and an escalation for the silent VIP) and nobody else", async () => {
    const { deps, calls } = await setup();
    await handleInboundRsvp(deps, payload("m-1", asha, "Yes"));
    calls.length = 0;
    await closeLiveEvent(deps, "EV-77");
    expect(calls.map((c) => c.payload.to[0])).toEqual([
      config.hostEmail,
      config.hostEmail,
      config.hostEmail,
    ]);
    const subjects = calls.map((c) => c.payload.subject).sort();
    expect(subjects).toEqual([
      "[EV-77] ESCALATION [G003]",
      "[EV-77] ESCALATION [G006]",
      "[EV-77] Final headcount",
    ]);
    // closing twice sends nothing more
    calls.length = 0;
    await closeLiveEvent(deps, "EV-77");
    expect(calls).toHaveLength(0);
  });

  it("at most two reminders per guest, and none once a guest has replied", async () => {
    const { deps, calls, clock } = await setup();
    await handleInboundRsvp(deps, payload("m-1", asha, "Yes"));
    calls.length = 0;
    for (let i = 0; i < 4; i += 1) {
      clock.t += 31 * 60_000;
      await tickLiveEvent(deps, "EV-77");
    }
    const per = new Map<string, number>();
    for (const c of calls)
      if (c.payload.subject.includes("Reminder"))
        per.set(c.payload.to[0], (per.get(c.payload.to[0]) ?? 0) + 1);
    expect(Math.max(...per.values())).toBe(2);
    expect(per.has(asha)).toBe(false);
  });
});

describe("provider failure, retry and duplicate protection", () => {
  const rateLimited: Reply = {
    data: null,
    error: { message: "slow down", name: "rate_limit_exceeded", statusCode: 429 },
  };

  it("a transient failure is queued and retried with the same idempotency key, then sent exactly once", async () => {
    const m = mockResend();
    const clock = { t: 1_000_000 };
    const deps = liveDeps(m.client, clock);
    await activateLiveEvent(deps, { config, guests, source: "fixture" });
    m.calls.length = 0;
    // the next provider call (the thank-you) is rate limited
    (m.client.emails.send as ReturnType<typeof vi.fn>).mockImplementationOnce(
      async (payload, options) => {
        m.calls.push({ payload, key: options?.idempotencyKey });
        return rateLimited;
      },
    );
    const res = await handleInboundRsvp(deps, payload("m-1", asha, "Yes"));
    expect(res.ok && res.data.emails[0]).toMatchObject({ state: "queued", attempts: 1 });
    expect(res.ok && res.data.emails[0].last_error).toMatch(/rate_limit_exceeded/);
    const firstKey = m.calls[0].key;

    clock.t += 5 * 60_000;
    await tickLiveEvent(deps, "EV-77");
    const thanks = m.calls.filter((c) => c.payload.subject.includes("Thank you"));
    expect(thanks).toHaveLength(2);
    expect(thanks[1].key).toBe(firstKey); // same key: the provider cannot create a second email
    const log = await getLiveEvent(deps, "EV-77");
    expect(log.ok && log.data.deliveries.find((d) => d.kind === "acknowledgement")).toMatchObject({
      state: "sent",
      attempts: 2,
    });

    // a later beat does not send it again
    const n = m.calls.length;
    clock.t += 5 * 60_000;
    await tickLiveEvent(deps, "EV-77");
    expect(m.calls.filter((c) => c.payload.subject.includes("Thank you"))).toHaveLength(2);
    expect(m.calls.length).toBeGreaterThanOrEqual(n);
  });

  it("a permanent failure is recorded as failed and never retried", async () => {
    const m = mockResend();
    const clock = { t: 1_000_000 };
    const deps = liveDeps(m.client, clock);
    await activateLiveEvent(deps, { config, guests, source: "fixture" });
    m.calls.length = 0;
    (m.client.emails.send as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => ({
      data: null,
      error: {
        message: "The from address is invalid",
        name: "invalid_from_address",
        statusCode: 422,
      },
    }));
    const res = await handleInboundRsvp(deps, payload("m-1", asha, "Yes"));
    expect(res.ok && res.data.emails[0]).toMatchObject({ state: "failed", attempts: 1 });
    expect(res.ok && res.data.emails[0].last_error).toMatch(/invalid_from_address/);
    clock.t += 2 * 3_600_000;
    await tickLiveEvent(deps, "EV-77");
    expect(m.calls.filter((c) => c.payload.subject.includes("Thank you"))).toHaveLength(0);
  });

  it("the reply is still applied to the event when the provider is down", async () => {
    const m = mockResend();
    const clock = { t: 1_000_000 };
    const deps = liveDeps(m.client, clock);
    await activateLiveEvent(deps, { config, guests, source: "fixture" });
    (m.client.emails.send as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      throw new Error("down");
    });
    const res = await handleInboundRsvp(deps, payload("m-1", asha, "Yes, bringing 1 friend"));
    expect(res.ok && res.data.guest_status).toBe("CONFIRMED");
    const log = await getLiveEvent(deps, "EV-77");
    expect(log.ok && log.data.state.guests[0].plusOnes).toBe(1);
  });
});

describe("the inbound payload contract", () => {
  const good = { message_id: "m-1", event_id: "EV-77", from: asha, body: "Yes" };
  it("accepts the documented shapes", () => {
    expect(inboundRsvpSchema.safeParse(good).success).toBe(true);
    expect(
      inboundRsvpSchema.safeParse({
        message_id: "m",
        event_id: "EV-77",
        guest_id: "G001",
        body: "Yes",
        subject: "Re: x",
        received_at: "2026-12-01T10:00:00Z",
      }).success,
    ).toBe(true);
  });
  it.each([
    ["no message_id", { ...good, message_id: undefined }],
    ["no event_id", { ...good, event_id: undefined }],
    ["neither from nor guest_id", { message_id: "m", event_id: "EV-77", body: "Yes" }],
    ["no body", { ...good, body: undefined }],
    ["an empty body", { ...good, body: "   " }],
    ["a body that is too long", { ...good, body: "x".repeat(10_001) }],
    ["a body that is not text", { ...good, body: 5 }],
  ])("rejects %s", (_n, p) => expect(inboundRsvpSchema.safeParse(p).success).toBe(false));
});
