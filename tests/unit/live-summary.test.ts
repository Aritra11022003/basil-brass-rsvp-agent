import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as listEvents } from "@/app/api/v1/integrations/live/events/route";
import { GET as readSummary } from "@/app/api/v1/integrations/live/events/[eventId]/route";
import { InMemoryDeliveryStore } from "@/lib/email/outbox";
import { createEmailService } from "@/lib/email/service";
import type { ResendLike } from "@/lib/email/resend-sdk";
import { InMemoryLiveEventStore } from "@/lib/integrations/event-store";
import { InMemoryLiveOpsStore } from "@/lib/integrations/ops-store";
import {
  activateLiveEvent,
  closeLiveEvent,
  handleInboundRsvp,
  tickLiveEvent,
  type LiveDeps,
} from "@/lib/integrations/live-service";
import { summariseEvent } from "@/lib/integrations/live-summary";
import { LIVE_STORE_ENV, buildLiveDeps } from "@/lib/integrations/runtime";
import { fallbackResult } from "@/lib/rsvp/fallback";
import type { EventConfig, GuestRecord } from "@/lib/rsvp/types";
import { resetRateLimits } from "@/lib/security/rate-limit";

// The dashboard's read side: the summary of a live event, and the two read-only routes that serve it. The summary must agree with the engine and carry no
// personal data.

const D = "basilbrass-fixture.dev";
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

const VIEW = "fixture-view-secret-0123456789ab";
const ADMIN = "fixture-admin-secret-9876543210";

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetRateLimits();
  (globalThis as { __bbLiveStores?: unknown }).__bbLiveStores = undefined;
  vi.stubEnv("LIVE_VIEW_SECRET", VIEW);
  vi.stubEnv("LIVE_ADMIN_SECRET", ADMIN);
  vi.stubEnv("EMAIL_SEND_MODE", "");
  fetchSpy = vi.fn(() => {
    throw new Error("network must not be used in tests");
  });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function liveDeps(clock: { t: number }, client?: ResendLike): LiveDeps {
  return {
    events: new InMemoryLiveEventStore(),
    deliveries: new InMemoryDeliveryStore(),
    ops: new InMemoryLiveOpsStore(),
    email: client
      ? createEmailService(
          {
            EMAIL_SEND_MODE: "live",
            RESEND_API_KEY: "re_fixture_key_0123456789",
            RESEND_FROM_EMAIL: `Basil & Brass <events@sender.${D}>`,
            EMAIL_ALLOWLIST: "*",
          },
          () => client,
        )
      : createEmailService({}, () => {
          throw new Error("no client");
        }),
    interpret: async (m) => fallbackResult(m, "fixture reader"),
    now: () => clock.t,
  };
}
const reply = (id: string, from: string, body: string) => ({
  message_id: id,
  event_id: "EV-77",
  from,
  body,
});
async function load(deps: LiveDeps) {
  const rec = await deps.events.get("EV-77");
  const deliveries = await deps.deliveries.list("EV-77");
  const suppressed = await deps.ops.checkSuppressed(
    [rec!.state.config.hostEmail, ...rec!.state.guests.map((g) => g.guest.email)],
    deps.now(),
  );
  return summariseEvent(rec!.state, rec!.version, deliveries, deps.now(), {
    suppressed,
    processed: rec!.processed,
  });
}

describe("summariseEvent", () => {
  it("counts guests, headcount, deliveries, reminders and closure from the engine's own state", async () => {
    const clock = { t: 1_700_000_000_000 };
    const deps = liveDeps(clock);
    await activateLiveEvent(deps, { config, guests, source: "fixture" });
    let s = await load(deps);
    expect(s.event).toMatchObject({
      event_id: "EV-77",
      status: "active",
      capacity: 4,
      window_open: true,
      version: 1,
    });
    expect(s.guests).toMatchObject({
      total: 6,
      vip: 2,
      awaiting_reply: 6,
      replied: 0,
      allocated_headcount: 0,
      remaining_capacity: 4,
      silent_vips: 2,
    });
    expect(s.deliveries).toMatchObject({
      total: 6,
      pending: 0,
      by_state: { simulated: 6, queued: 0, failed: 0 },
    });
    expect(s.closure).toMatchObject({
      closed: false,
      final_headcount: null,
      final_headcount_delivery: null,
    });

    await handleInboundRsvp(deps, reply("m1", guests[0].email, "Yes, bringing 1 friend")); // party of 2
    await handleInboundRsvp(deps, reply("m2", guests[1].email, "Sorry, can't make it"));
    await handleInboundRsvp(deps, reply("m3", guests[3].email, "maybe"));
    await handleInboundRsvp(deps, reply("m4", guests[4].email, "Please stop emailing me"));
    s = await load(deps);
    expect(s.guests.by_status).toMatchObject({
      CONFIRMED: 1,
      DECLINED: 1,
      MAYBE: 1,
      OPTED_OUT: 1,
      INVITED: 2,
    });
    expect(s.guests).toMatchObject({
      replied: 4,
      awaiting_reply: 2,
      allocated_headcount: 2,
      remaining_capacity: 2,
      plus_ones_seated: 1,
    });
    expect(s.deliveries.by_kind.invitation.simulated).toBe(6);
    expect(s.deliveries.by_kind.acknowledgement.simulated).toBe(1);
    expect(s.deliveries.by_kind.clarification.simulated).toBe(1);

    clock.t += 31 * 60_000;
    await tickLiveEvent(deps, "EV-77");
    clock.t += 31 * 60_000;
    await tickLiveEvent(deps, "EV-77");
    s = await load(deps);
    expect(s.reminders.by_round).toEqual({ "1": 2, "2": 2 }); // the two silent VIPs
    expect(s.reminders.sent_total).toBe(4);
    expect(s.reminders.guests_reminded).toBe(2);
    expect(s.reminders.last_sent_at).toBe(clock.t);

    await closeLiveEvent(deps, "EV-77");
    s = await load(deps);
    expect(s.event.status).toBe("closed");
    expect(s.closure).toMatchObject({
      closed: true,
      final_headcount: 2,
      escalations: 2,
      final_headcount_delivery: "simulated",
    });
    expect(s.guests.by_status.DECLINED).toBeGreaterThanOrEqual(1);
  });

  it("shows pending and failed deliveries with the last error, and the age of the oldest pending message", async () => {
    const clock = { t: 1_700_000_000_000 };
    const down: ResendLike = {
      emails: {
        send: async () => ({
          data: null,
          error: { message: "slow down", name: "rate_limit_exceeded", statusCode: 429 },
        }),
      },
    };
    const deps = liveDeps(clock, down);
    await activateLiveEvent(deps, { config, guests, source: "fixture" });
    clock.t += 90_000;
    let s = await load(deps);
    expect(s.deliveries).toMatchObject({ pending: 6, by_state: { queued: 6 } });
    expect(s.deliveries.oldest_pending_age_seconds).toBe(90);
    const permanent: ResendLike = {
      emails: {
        send: async () => ({
          data: null,
          error: { message: "bad sender", name: "invalid_from_address", statusCode: 422 },
        }),
      },
    };
    const deps2 = {
      ...liveDeps(clock, permanent),
      events: new InMemoryLiveEventStore(),
      deliveries: new InMemoryDeliveryStore(),
    };
    await activateLiveEvent(deps2, { config, guests, source: "fixture" });
    s = await load(deps2);
    expect(s.deliveries.by_state.failed).toBe(6);
    expect(s.deliveries.failed[0]).toMatchObject({ kind: "invitation", attempts: 1 });
    expect(s.deliveries.failed[0].last_error).toMatch(/invalid_from_address/);
  });

  it("contains no guest name, address, reply text or message body", async () => {
    const deps = liveDeps({ t: 1_700_000_000_000 });
    await activateLiveEvent(deps, { config, guests, source: "fixture" });
    await handleInboundRsvp(
      deps,
      reply("m1", guests[0].email, "Yes, I am vegetarian and allergic to nuts"),
    );
    const json = JSON.stringify(await load(deps));
    for (const g of guests) {
      expect(json).not.toContain(g.email);
      expect(json).not.toContain(g.name);
    }
    expect(json).not.toMatch(/@|vegetarian|nuts|Dear |host@/i);
  });
});

describe("the read-only routes", () => {
  const get = (
    handler: (r: NextRequest, c: never) => Promise<Response>,
    url: string,
    headers: Record<string, string> = {},
    ctx: unknown = {},
  ) => handler(new NextRequest(url, { method: "GET", headers }), ctx as never);
  const bearer = (s: string) => ({ authorization: `Bearer ${s}` });
  const BASE = "http://localhost/api/v1/integrations/live/events";

  async function seed() {
    const deps = buildLiveDeps();
    await activateLiveEvent(deps, { config, guests, source: "fixture" });
    await handleInboundRsvp(deps, reply("m1", guests[0].email, "Yes"));
  }

  it("answer 401 without a valid secret and 503 when none is configured, and never leak a secret", async () => {
    for (const headers of [
      {},
      bearer("wrong-secret-wrong-secret-0000"),
      { authorization: "Basic abc" },
    ]) {
      const res = await get(listEvents, BASE, headers);
      expect(res.status).toBe(401);
      expect(JSON.stringify(await res.json())).not.toContain(VIEW);
    }
    vi.stubEnv("LIVE_VIEW_SECRET", "");
    vi.stubEnv("LIVE_ADMIN_SECRET", "short");
    const res = await get(listEvents, BASE, bearer("short"));
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("NOT_CONFIGURED");
  });

  it("accept the read-only secret or the operator secret, list the events, and send no-store", async () => {
    await seed();
    for (const secret of [VIEW, ADMIN]) {
      const res = await get(listEvents, BASE, bearer(secret));
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const j = await res.json();
      expect(j.data.events).toEqual([
        expect.objectContaining({
          event_id: "EV-77",
          name: "Fixture Dinner",
          status: "active",
          guests: 6,
        }),
      ]);
      expect(j.data.email).toEqual({ mode: "simulated", degraded: false });
      expect(JSON.stringify(j)).not.toMatch(/@/);
    }
  });

  it("return one event's summary, 404 for an unknown event, and nothing personal", async () => {
    await seed();
    const ctx = (eventId: string) => ({ params: Promise.resolve({ eventId }) });
    const res = await get(readSummary, `${BASE}/EV-77`, bearer(VIEW), ctx("EV-77"));
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.data.summary).toMatchObject({
      event: { event_id: "EV-77" },
      guests: { total: 6, by_status: { CONFIRMED: 1, INVITED: 5 } },
    });
    const text = JSON.stringify(j);
    for (const g of guests) expect(text).not.toContain(g.email);
    expect((await get(readSummary, `${BASE}/EV-00`, bearer(VIEW), ctx("EV-00"))).status).toBe(404);
    expect((await get(readSummary, `${BASE}/EV-77`, {}, ctx("EV-77"))).status).toBe(401);
  });

  it("the read-only secret cannot reach the operator endpoints", async () => {
    const { POST } = await import("@/app/api/v1/integrations/events/[eventId]/[action]/route");
    const res = await POST(
      new NextRequest("http://localhost/api/v1/integrations/events/EV-77/close", {
        method: "POST",
        headers: bearer(VIEW),
      }),
      { params: Promise.resolve({ eventId: "EV-77", action: "close" }) },
    );
    expect(res.status).toBe(401);
  });

  it("an unavailable store answers 503 and nothing else", async () => {
    vi.stubEnv("LIVE_STORE", "supabase");
    vi.stubEnv(LIVE_STORE_ENV.url, "");
    vi.stubEnv(LIVE_STORE_ENV.key, "");
    const res = await get(listEvents, BASE, bearer(VIEW));
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("STORE_UNAVAILABLE");
  });
});
