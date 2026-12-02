import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryDeliveryStore } from "@/lib/email/outbox";
import { createEmailService } from "@/lib/email/service";
import type { ResendLike } from "@/lib/email/resend-sdk";
import { InMemoryLiveEventStore } from "@/lib/integrations/event-store";
import {
  AUTOMATION_HEADERS,
  activateLiveEvent,
  closeLiveEvent,
  handleInboundRsvp,
  handleProviderEvent,
  tickAllLive,
  tickLiveEvent,
  type LiveDeps,
} from "@/lib/integrations/live-service";
import { summariseEvent } from "@/lib/integrations/live-summary";
import {
  DEFAULT_SOFT_POLICY,
  InMemoryLiveOpsStore,
  type ProviderEvent,
} from "@/lib/integrations/ops-store";
import { validReplyTo } from "@/lib/integrations/runtime";
import { fallbackResult } from "@/lib/rsvp/fallback";
import type { EventConfig, GuestRecord } from "@/lib/rsvp/types";

// The safeguards added in this phase: automatic replies never reach the engine (so they can never start a clarification loop); a bounced or complaining
// address receives nothing further, from any event; soft bounces defer instead of losing mail; replies go to a dedicated address; mail carries the
// headers that stop auto-responders. The Resend client is a mock and fetch is stubbed to throw.

const D = "basilbrass-fixture.dev";
const SENDER = `Basil & Brass <events@sender.${D}>`;
const REPLY_TO = `rsvp@replies.${D}`;
const LIVE_ENV = {
  EMAIL_SEND_MODE: "live",
  RESEND_API_KEY: "re_fixture_key_0123456789",
  RESEND_FROM_EMAIL: SENDER,
  EMAIL_ALLOWLIST: "*",
};
const T0 = 1_800_000_000_000;
const config = (id = "EV-77", windowMinutes = 120): EventConfig => ({
  eventId: id,
  eventName: "Fixture Dinner",
  venueCapacity: 4,
  hostEmail: `host@hosts.${D}`,
  reminderGapMinutes: 30,
  rsvpWindowMinutes: windowMinutes,
});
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
];
const asha = guests[0].email,
  bimal = guests[1].email,
  chitra = guests[2].email,
  dev = guests[3].email;

type Sent = {
  to: string;
  subject: string;
  replyTo?: string;
  headers?: Record<string, string>;
  key?: string;
};
function mock() {
  const sent: Sent[] = [];
  const client: ResendLike = {
    emails: {
      send: vi.fn(async (payload, options) => {
        sent.push({
          to: payload.to[0],
          subject: payload.subject,
          replyTo: payload.replyTo,
          headers: payload.headers,
          key: options?.idempotencyKey,
        });
        return { data: { id: `re_${sent.length}` }, error: null };
      }),
    },
  };
  return { client, sent };
}
function deps(client: ResendLike, clock: { t: number }, over: Partial<LiveDeps> = {}): LiveDeps {
  return {
    events: new InMemoryLiveEventStore(),
    deliveries: new InMemoryDeliveryStore(),
    ops: new InMemoryLiveOpsStore(),
    email: createEmailService(LIVE_ENV, () => client),
    interpret: async (m) => fallbackResult(m, "fixture reader"),
    now: () => clock.t,
    ...over,
  };
}
const inbound = (id: string, from: string, body: string, extra: Record<string, unknown> = {}) => ({
  message_id: id,
  event_id: "EV-77",
  from,
  body,
  ...extra,
});
const bounce = (
  id: string,
  type: ProviderEvent["type"],
  address: string,
  at = T0,
): ProviderEvent => ({ id, type, addresses: [address], providerMessageId: null, at, detail: type });
const guestOf = async (d: LiveDeps, id: string, ev = "EV-77") =>
  (await d.events.get(ev))!.state.guests.find((g) => g.guest.guestId === id)!;

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn(() => {
    throw new Error("network must not be used in tests");
  });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("automatic replies never reach the engine", () => {
  async function started() {
    const { client, sent } = mock();
    const clock = { t: T0 };
    const d = deps(client, clock);
    await activateLiveEvent(d, { config: config(), guests, source: "fixture" });
    sent.length = 0;
    return { d, sent, clock };
  }

  it("an out-of-office answer to our clarification is ignored: no second email, no state change, no loop", async () => {
    const { d, sent } = await started();
    await handleInboundRsvp(d, inbound("m1", dev, "maybe"));
    expect(sent.map((s) => s.subject)).toEqual(["[EV-77] A quick question about Fixture Dinner"]);
    const before = await guestOf(d, "G004");
    expect(before).toMatchObject({ status: "MAYBE", clarificationsSent: 1 });

    const ooo = await handleInboundRsvp(
      d,
      inbound("m2", dev, "Thank you for your email. I am out of the office until Monday.", {
        subject: "Automatic reply: [EV-77] A quick question about Fixture Dinner",
        headers: { "Auto-Submitted": "auto-replied" },
      }),
    );
    expect(ooo).toMatchObject({
      ok: true,
      status: 200,
      data: {
        duplicate: false,
        ignored: { kind: "auto_reply", held: false },
        emails: [],
        guest_id: "G004",
      },
    });
    expect(ooo.ok && ooo.data.outcome.code).toBe("ignored_auto_reply");
    expect(sent).toHaveLength(1); // nothing was sent in answer
    expect(await guestOf(d, "G004")).toEqual(before); // reply count, clarification count, status: all untouched
  });

  it("a delivery notification from a mail system (no matching guest) is ignored with 200, not rejected as an unknown guest", async () => {
    const { d, sent } = await started();
    const r = await handleInboundRsvp(d, {
      message_id: "dsn-1",
      event_id: "EV-77",
      from: "MAILER-DAEMON@mail.provider.dev",
      subject: "Undeliverable: [EV-77] You are invited",
      body: "Your message could not be delivered.",
      headers: { "Content-Type": "multipart/report; report-type=delivery-status" },
    });
    expect(r).toMatchObject({
      ok: true,
      data: { guest_id: null, ignored: { kind: "bounce" }, emails: [] },
    });
    expect(r.ok && r.data.outcome.code).toBe("ignored_delivery_notice");
    expect(sent).toHaveLength(0);
  });

  it("wording alone is held, not applied and not answered, and the automation can resubmit it after a person has looked", async () => {
    const { d, sent } = await started();
    const held = await handleInboundRsvp(
      d,
      inbound("m1", asha, "Received, thanks.", { headers: { "X-Auto-Response-Suppress": "All" } }),
    );
    expect(held).toMatchObject({
      ok: true,
      data: { ignored: { kind: "possible_auto_reply", held: true }, emails: [] },
    });
    expect(held.ok && held.data.outcome.code).toBe("held_possible_auto_reply");
    expect(sent).toHaveLength(0);
    expect((await guestOf(d, "G001")).replyCount).toBe(0);

    const resubmitted = await handleInboundRsvp(
      d,
      inbound("m1-checked", asha, "Received, thanks.", { treat_as_human: true }),
    );
    expect(resubmitted.ok && resubmitted.data.ignored).toBeUndefined();
    expect((await guestOf(d, "G001")).replyCount).toBe(1); // now the engine read it (and asked one clarification, as it would for any unclear reply)
  });

  it("a repeat of an ignored message is a duplicate; ignored messages are counted for the dashboard", async () => {
    const { d } = await started();
    const msg = inbound("m1", asha, "I am out of the office.", {
      headers: { "Auto-Submitted": "auto-replied" },
    });
    await handleInboundRsvp(d, msg);
    expect(await handleInboundRsvp(d, msg)).toMatchObject({ ok: true, data: { duplicate: true } });
    await handleInboundRsvp(
      d,
      inbound("m2", bimal, "Received.", { headers: { "X-Auto-Response-Suppress": "All" } }),
    );
    await handleInboundRsvp(d, {
      message_id: "m3",
      event_id: "EV-77",
      from: "mailer-daemon@x.dev",
      body: "failed",
      subject: "Undeliverable",
    });
    await handleInboundRsvp(d, inbound("m4", chitra, "Yes, count me in"));
    const rec = (await d.events.get("EV-77"))!;
    const s = summariseEvent(rec.state, rec.version, [], d.now(), {
      suppressed: [],
      processed: rec.processed,
    });
    expect(s.inbound).toEqual({
      total: 4,
      applied: 1,
      ignored_auto_replies: 1,
      ignored_delivery_notices: 1,
      held_for_review: 1,
    });
  });

  it("people still get through: ordinary replies, with or without harmless headers", async () => {
    const { d, sent } = await started();
    const r = await handleInboundRsvp(
      d,
      inbound("m1", asha, "Yes, bringing 1 friend", {
        subject: "Re: [EV-77] You are invited: Fixture Dinner",
        headers: { "Auto-Submitted": "no", "Content-Type": "text/plain" },
      }),
    );
    expect(r).toMatchObject({ ok: true, data: { guest_status: "CONFIRMED" } });
    expect(sent.map((s) => s.to)).toEqual([asha]);
  });

  it("an automatic message after the event closed is still just ignored (not a 409), and sends nothing", async () => {
    const { d, sent } = await started();
    await closeLiveEvent(d, "EV-77");
    sent.length = 0;
    const r = await handleInboundRsvp(
      d,
      inbound("late", asha, "I am out of the office", {
        headers: { "Auto-Submitted": "auto-replied" },
      }),
    );
    expect(r).toMatchObject({ ok: true, data: { ignored: { kind: "auto_reply" } } });
    expect(sent).toHaveLength(0);
  });
});

describe("hard bounces and complaints suppress permanently, across events and kinds of mail", () => {
  it("a message queued before the bounce is withheld when it comes due; the other guests are unaffected", async () => {
    const { client, sent } = mock();
    const clock = { t: T0 };
    const d = deps(client, clock);
    // first attempt fails transiently, so the invitations are still queued when the bounce arrives
    const failing: ResendLike = {
      emails: {
        send: async () => ({
          data: null,
          error: { message: "slow", name: "rate_limit_exceeded", statusCode: 429 },
        }),
      },
    };
    await activateLiveEvent(
      { ...d, email: createEmailService(LIVE_ENV, () => failing) },
      { config: config(), guests, source: "fixture" },
    );
    expect((await d.deliveries.list("EV-77")).every((r) => r.state === "queued")).toBe(true);
    await handleProviderEvent(d, bounce("ev-1", "hard_bounce", bimal.toUpperCase()));
    clock.t += 10 * 60_000;
    await tickLiveEvent(d, "EV-77");
    expect(sent.map((s) => s.to).sort()).toEqual([asha, chitra, dev].sort());
    const rows = await d.deliveries.list("EV-77");
    const mine = rows.find((r) => r.to === bimal)!;
    expect(mine).toMatchObject({
      state: "suppressed",
      lastError: "address suppressed (hard bounce)",
    });
    expect(sent.some((s) => s.to === bimal)).toBe(false);
  });

  it("a bounced guest gets no reminder, no clarification, no thank-you and no waitlist notice, ever", async () => {
    const { client, sent } = mock();
    const clock = { t: T0 };
    const d = deps(client, clock);
    await activateLiveEvent(d, { config: config(), guests, source: "fixture" });
    await handleProviderEvent(d, bounce("ev-1", "hard_bounce", dev));
    sent.length = 0;
    await handleInboundRsvp(d, inbound("m1", dev, "maybe")); // would normally cause a clarification
    for (let i = 0; i < 3; i += 1) {
      clock.t += 31 * 60_000;
      await tickLiveEvent(d, "EV-77");
    }
    expect(sent.some((s) => s.to === dev)).toBe(false);
    expect(sent.some((s) => s.to === asha && s.subject.includes("Reminder"))).toBe(true); // everyone else still gets theirs
  });

  it("a complaint suppresses the address in every other event too, and a complaint is never lifted", async () => {
    const { client, sent } = mock();
    const clock = { t: T0 };
    const d = deps(client, clock);
    await handleProviderEvent(d, bounce("ev-c", "complaint", asha));
    await activateLiveEvent(d, { config: config("EV-88"), guests, source: "fixture" });
    expect(sent.some((s) => s.to === asha)).toBe(false);
    expect(sent.filter((s) => s.to !== asha)).toHaveLength(3);
    clock.t += 400 * 86_400_000; // a year later
    expect((await d.ops.checkSuppressed([asha], clock.t))[0]).toMatchObject({
      kind: "complaint",
      untilMs: null,
    });
    await handleProviderEvent(d, bounce("ev-c2", "hard_bounce", asha)); // a later, weaker event cannot soften it
    expect((await d.ops.checkSuppressed([asha], clock.t))[0].kind).toBe("complaint");
  });

  it("when the HOST's address bounces, the final headcount is withheld and the dashboard says the host is unreachable", async () => {
    const { client, sent } = mock();
    const clock = { t: T0 };
    const d = deps(client, clock);
    await activateLiveEvent(d, { config: config(), guests, source: "fixture" });
    await handleProviderEvent(d, bounce("ev-h", "hard_bounce", `host@hosts.${D}`));
    sent.length = 0;
    await closeLiveEvent(d, "EV-77");
    expect(sent.filter((s) => s.to === `host@hosts.${D}`)).toEqual([]);
    const rec = (await d.events.get("EV-77"))!;
    const sup = await d.ops.checkSuppressed(
      [rec.state.config.hostEmail, ...rec.state.guests.map((g) => g.guest.email)],
      clock.t,
    );
    const s = summariseEvent(rec.state, rec.version, await d.deliveries.list("EV-77"), clock.t, {
      suppressed: sup,
      processed: rec.processed,
    });
    expect(s.suppression).toEqual({
      addresses: 1,
      guests_unreachable: 0,
      host_unreachable: true,
      by_kind: { hard_bounce: 1 },
    });
    expect(s.closure.final_headcount_delivery).toBe("suppressed");
  });

  it("the same provider event delivered twice is applied once", async () => {
    const { client } = mock();
    const d = deps(client, { t: T0 });
    const ev = bounce("ev-same", "soft_bounce", asha);
    expect((await handleProviderEvent(d, ev)).duplicate).toBe(false);
    expect((await handleProviderEvent(d, ev)).duplicate).toBe(true);
    const r1 = await handleProviderEvent(d, bounce("ev-same-2", "soft_bounce", asha, T0 + 1));
    expect(r1.results[0]).toMatchObject({ action: "soft_strike", strikes: 2 }); // not 3: the duplicate did not count
  });
});

describe("soft bounces: strikes, a temporary suppression that DEFERS mail, then normal service", () => {
  it("two strikes change nothing; the third defers every message for 72 hours and then sends it once", async () => {
    const { client, sent } = mock();
    const clock = { t: T0 };
    const d = deps(client, clock);
    const failing: ResendLike = {
      emails: {
        send: async () => ({
          data: null,
          error: { message: "slow", name: "rate_limit_exceeded", statusCode: 429 },
        }),
      },
    };
    await activateLiveEvent(
      { ...d, email: createEmailService(LIVE_ENV, () => failing) },
      { config: config("EV-77", 10_000), guests, source: "fixture" },
    );
    const soft = (n: number, t: number) =>
      handleProviderEvent(d, bounce(`soft-${n}`, "soft_bounce", bimal, t));
    expect((await soft(1, T0)).results[0].action).toBe("soft_strike");
    expect((await soft(2, T0 + 1000)).results[0].action).toBe("soft_strike");
    clock.t = T0 + 5 * 60_000;
    await tickLiveEvent(d, "EV-77");
    expect(sent.some((s) => s.to === bimal)).toBe(true); // two strikes: still emailed
    sent.length = 0;

    // fresh event with a still-queued message for the same address, then the third strike
    const d2 = deps(client, clock, { events: d.events, deliveries: d.deliveries, ops: d.ops });
    await activateLiveEvent(
      { ...d2, email: createEmailService(LIVE_ENV, () => failing) },
      { config: config("EV-99", 10_000), guests: [guests[1]], source: "fixture" },
    );
    clock.t = T0 + 2 * 60_000;
    const third = await soft(3, clock.t);
    expect(third.results[0]).toMatchObject({
      action: "suppressed_temporary",
      kind: "soft_bounce_limit",
      strikes: 3,
    });
    clock.t += 10 * 60_000;
    await tickLiveEvent(d2, "EV-99");
    expect(sent.some((s) => s.to === bimal)).toBe(false);
    const queued = (await d.deliveries.list("EV-99"))[0];
    expect(queued.state).toBe("queued"); // deferred, not lost
    expect(queued.dueAt).toBe(T0 + 2 * 60_000 + DEFAULT_SOFT_POLICY.suppressMs);

    clock.t = T0 + 2 * 60_000 + DEFAULT_SOFT_POLICY.suppressMs + 60_000; // after the suppression expired
    await tickLiveEvent(d2, "EV-99");
    expect(sent.filter((s) => s.to === bimal && s.subject.includes("invited"))).toHaveLength(1);
    await tickLiveEvent(d2, "EV-99");
    expect(sent.filter((s) => s.to === bimal && s.subject.includes("invited"))).toHaveLength(1); // exactly once
  });
});

describe("replies go to a dedicated address, and our mail carries the auto-responder headers", () => {
  it("guest mail has Reply-To; host mail does not; every message has the headers; nothing is added when no address is configured", async () => {
    const { client, sent } = mock();
    const clock = { t: T0 };
    const d = deps(client, clock, { replyTo: REPLY_TO });
    await activateLiveEvent(d, { config: config(), guests, source: "fixture" });
    await closeLiveEvent(d, "EV-77");
    const toGuests = sent.filter((s) => s.to.endsWith(`@guests.${D}`));
    const toHost = sent.filter((s) => s.to.endsWith(`@hosts.${D}`));
    expect(toGuests.length).toBe(4);
    expect(toHost.length).toBeGreaterThan(0);
    expect(toGuests.every((s) => s.replyTo === REPLY_TO)).toBe(true);
    expect(toHost.every((s) => s.replyTo === undefined)).toBe(true);
    expect(
      sent.every(
        (s) =>
          s.headers?.["Auto-Submitted"] === "auto-generated" &&
          /OOF/.test(s.headers["X-Auto-Response-Suppress"]),
      ),
    ).toBe(true);
    expect(AUTOMATION_HEADERS["Auto-Submitted"]).toBe("auto-generated");

    const other = mock();
    const d2 = deps(other.client, clock);
    await activateLiveEvent(d2, {
      config: config("EV-55"),
      guests: [guests[0]],
      source: "fixture",
    });
    expect(other.sent.every((s) => s.replyTo === undefined)).toBe(true);
  });

  it("only a real-looking address is accepted as the reply address", () => {
    expect(validReplyTo(`rsvp@replies.${D}`)).toBe(`rsvp@replies.${D}`);
    expect(validReplyTo(`RSVP <rsvp@replies.${D}>`)).toBe(`RSVP <rsvp@replies.${D}>`);
    for (const bad of [
      undefined,
      "",
      "   ",
      "not an address",
      "rsvp@example.com",
      "rsvp@host.invalid",
    ])
      expect(validReplyTo(bad)).toBeUndefined();
  });
});

describe("the scheduler beat (tickAllLive)", () => {
  it("walks every active event, closes ended ones, remembers recently closed ones with queued mail, skips old closed ones, and records a heartbeat", async () => {
    const { client, sent } = mock();
    const clock = { t: T0 };
    const d = deps(client, clock);
    await activateLiveEvent(d, {
      config: config("EV-A", 120),
      guests: [guests[0], guests[1]],
      source: "fixture",
    });
    await activateLiveEvent(d, {
      config: config("EV-B", 20),
      guests: [guests[2]],
      source: "fixture",
    });
    await activateLiveEvent(d, {
      config: config("EV-OLD", 20),
      guests: [guests[3]],
      source: "fixture",
    });
    clock.t = T0 + 30 * 60_000;
    await closeLiveEvent(d, "EV-OLD");
    clock.t = T0 + 10 * 86_400_000; // ten days on: EV-OLD closed long ago
    await activateLiveEvent(d, {
      config: config("EV-NEW", 120),
      guests: [guests[0]],
      source: "fixture",
    });
    sent.length = 0;
    clock.t += 31 * 60_000;
    const r = await tickAllLive(d, { budgetMs: 8000 });
    expect(r.events.map((e) => e.event_id).sort()).toEqual(
      ["EV-A", "EV-B", "EV-NEW"].sort().filter((x) => (x !== "EV-A" && x !== "EV-B" ? true : true)),
    );
    expect(r.events.find((e) => e.event_id === "EV-B")?.action).toBe("closed"); // its 20-minute window ended long ago
    expect(r.events.some((e) => e.event_id === "EV-OLD")).toBe(false);
    expect(r.truncated).toBe(false);
    const beat = await d.ops.lastHeartbeat();
    expect(beat).toMatchObject({
      at: clock.t,
      summary: { events: r.events.length, closed: expect.any(Number), truncated: false },
    });
    expect(sent.length).toBeGreaterThan(0);
  });

  it("repeated and overlapping beats are harmless: no message is sent twice", async () => {
    const { client, sent } = mock();
    const clock = { t: T0 };
    const d = deps(client, clock);
    await activateLiveEvent(d, { config: config(), guests, source: "fixture" });
    sent.length = 0;
    clock.t += 31 * 60_000;
    await tickAllLive(d, { budgetMs: 8000 });
    const once = sent.length;
    expect(once).toBe(4); // one reminder each
    await tickAllLive(d, { budgetMs: 8000 });
    expect(sent.length).toBe(once);
    const keys = sent.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("stops starting new sends when its time budget is used up, says so, and finishes on the next beat", async () => {
    const clock = { t: T0 };
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    try {
      const sent: string[] = [];
      const slow: ResendLike = {
        emails: {
          send: vi.fn(async (payload) => {
            sent.push(payload.to[0]);
            vi.setSystemTime(Date.now() + 3000);
            return { data: { id: `re_${sent.length}` }, error: null };
          }),
        },
      };
      const d = deps(slow, clock);
      await activateLiveEvent(d, { config: config(), guests, source: "fixture" });
      // activation itself already used the default budget? it uses no deadline, so everything is sent. Queue fresh work:
      clock.t += 31 * 60_000;
      vi.setSystemTime(clock.t);
      sent.length = 0;
      const first = await tickAllLive(d, { budgetMs: 4000 });
      expect(first.truncated).toBe(true);
      expect(sent.length).toBeLessThan(4);
      expect(sent.length).toBeGreaterThan(0);
      const left = (await d.deliveries.list("EV-77")).filter((r) => r.state === "queued").length;
      expect(left).toBeGreaterThan(0);
      let guard = 0;
      while ((await d.deliveries.list("EV-77")).some((r) => r.state === "queued") && guard++ < 10)
        await tickAllLive(d, { budgetMs: 4000 });
      expect(sent).toHaveLength(4);
      expect(new Set(sent).size).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });
});
