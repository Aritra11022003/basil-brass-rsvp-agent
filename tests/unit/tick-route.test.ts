import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as tick } from "@/app/api/v1/integrations/tick/route";
import { GET as listEvents } from "@/app/api/v1/integrations/live/events/route";
import { POST as createEvent } from "@/app/api/v1/integrations/events/route";
import { POST as eventAction } from "@/app/api/v1/integrations/events/[eventId]/[action]/route";
import { GET as readiness } from "@/app/api/v1/integrations/readiness/route";
import { POST as inbound } from "@/app/api/v1/integrations/inbound-rsvp/route";
import { activateLiveEvent } from "@/lib/integrations/live-service";
import { buildLiveDeps } from "@/lib/integrations/runtime";
import { resetRateLimits } from "@/lib/security/rate-limit";

// The endpoint an external scheduler calls every minute: authentication, what it returns, the heartbeat it leaves, and how the dashboard's events list
// reports a scheduler that has stopped. Simulated email, memory stores, no network.

const ADMIN = "fixture-admin-secret-9876543210";
const TICK = "fixture-tick-only-secret-abcdef01";
const INBOUND = "fixture-inbound-secret-0123456789";
const VIEW = "fixture-view-secret-0123456789ab";
const T0 = 1_800_000_000_000;
let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetRateLimits();
  (globalThis as { __bbLiveStores?: unknown }).__bbLiveStores = undefined;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  vi.stubEnv("LIVE_ADMIN_SECRET", ADMIN);
  vi.stubEnv("LIVE_VIEW_SECRET", VIEW);
  vi.stubEnv("TICK_ONLY_SECRET", TICK);
  vi.stubEnv("INBOUND_RSVP_SECRET", INBOUND);
  vi.stubEnv("EMAIL_SEND_MODE", "");
  fetchSpy = vi.fn(() => {
    throw new Error("network must not be used in tests");
  });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const post = (headers: Record<string, string> = { authorization: `Bearer ${TICK}` }) =>
  tick(new NextRequest("http://localhost/api/v1/integrations/tick", { method: "POST", headers }));
const list = () =>
  listEvents(
    new NextRequest("http://localhost/api/v1/integrations/live/events", {
      headers: { authorization: `Bearer ${VIEW}` },
    }),
  );
const guests = [1, 2].map((n) => ({
  guestId: `G00${n}`,
  name: `Guest ${n}`,
  email: `guest${n}@guests.basilbrass-fixture.dev`,
  vip: false,
  rowNumber: n + 1,
}));
const config = {
  eventId: "EV-77",
  eventName: "Fixture Dinner",
  venueCapacity: 4,
  hostEmail: "host@hosts.basilbrass-fixture.dev",
  reminderGapMinutes: 30,
  rsvpWindowMinutes: 120,
};

describe("POST /api/v1/integrations/tick", () => {
  it("accepts the tick-only secret", async () => {
    expect((await post()).status).toBe(200);
  });

  it("refuses a missing secret and a wrong secret", async () => {
    expect((await post({})).status).toBe(401);
    expect((await post({ authorization: "Bearer wrong-secret-wrong-secret-0000" })).status).toBe(
      401,
    );
    expect((await post({ authorization: "Basic abc" })).status).toBe(401);
  });

  it("refuses every other secret: the admin, inbound and read-only secrets cannot tick", async () => {
    for (const s of [ADMIN, INBOUND, VIEW])
      expect((await post({ authorization: `Bearer ${s}` })).status).toBe(401);
  });

  it("fails closed with 503 when TICK_ONLY_SECRET is missing or too short, even if the admin secret is presented", async () => {
    vi.stubEnv("TICK_ONLY_SECRET", "");
    expect((await post({ authorization: `Bearer ${ADMIN}` })).status).toBe(503);
    expect((await post({ authorization: "Bearer " })).status).toBe(503);
    vi.stubEnv("TICK_ONLY_SECRET", "short");
    expect((await post({ authorization: "Bearer short" })).status).toBe(503);
  });

  it("the tick-only secret cannot authenticate any operator, inbound or dashboard endpoint", async () => {
    const h = { authorization: `Bearer ${TICK}` };
    const get = (u: string) => new NextRequest(`http://localhost${u}`, { headers: h });
    const postReq = (u: string, body: unknown) =>
      new NextRequest(`http://localhost${u}`, {
        method: "POST",
        headers: { ...h, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await listEvents(get("/api/v1/integrations/live/events"))).status).toBe(401);
    expect((await createEvent(postReq("/api/v1/integrations/events", {}))).status).toBe(401);
    expect((await readiness(get("/api/v1/integrations/readiness"))).status).toBe(401);
    expect(
      (
        await inbound(
          postReq("/api/v1/integrations/inbound-rsvp", {
            message_id: "x",
            event_id: "EV-77",
            from: "a@b.dev",
            body: "Yes",
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await eventAction(postReq("/api/v1/integrations/events/EV-77/close", {}), {
          params: Promise.resolve({ eventId: "EV-77", action: "close" }),
        })
      ).status,
    ).toBe(401);
  });

  it("with nothing to do it still answers and leaves a heartbeat, so a quiet system is distinguishable from a stopped scheduler", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.data).toMatchObject({
      events: [],
      truncated: false,
      totals: { events: 0, closed: 0, truncated: false },
    });
    expect(await buildLiveDeps().ops.lastHeartbeat()).toMatchObject({ at: T0 });
  });

  it("ticks every live event, reports what it did, and is idempotent when repeated", async () => {
    await activateLiveEvent(buildLiveDeps(), { config, guests, source: "fixture" });
    vi.setSystemTime(T0 + 31 * 60_000);
    const first = (await (await post()).json()).data;
    expect(first.events).toEqual([
      { event_id: "EV-77", action: "reminders", reminders_sent: 2, attempted: 2 },
    ]);
    const again = (await (await post()).json()).data;
    expect(again.events[0]).toMatchObject({ action: "reminders", reminders_sent: 0 });
    vi.setSystemTime(T0 + 130 * 60_000);
    const closing = (await (await post()).json()).data;
    expect(closing.events[0].action).toBe("closed");
    expect(closing.totals.closed).toBe(1);
    expect(JSON.stringify(first)).not.toMatch(/@/);
  });

  it("is rate limited to protect the scheduler's own mistakes", async () => {
    let last = 200;
    for (let i = 0; i < 31; i += 1) last = (await post()).status;
    expect(last).toBe(429);
  });
});

describe("the dashboard sees whether the scheduler is alive", () => {
  it("reports no heartbeat as stale while an event is active, a fresh beat as healthy, and an old beat as stale again", async () => {
    await activateLiveEvent(buildLiveDeps(), { config, guests, source: "fixture" });
    const none = (await (await list()).json()).data.scheduler;
    expect(none).toMatchObject({ last_tick_at: null, age_seconds: null, stale: true });
    await post();
    vi.setSystemTime(T0 + 60_000);
    expect((await (await list()).json()).data.scheduler).toMatchObject({
      last_tick_at: T0,
      age_seconds: 60,
      stale: false,
    });
    vi.setSystemTime(T0 + 10 * 60_000);
    expect((await (await list()).json()).data.scheduler).toMatchObject({
      age_seconds: 600,
      stale: true,
    });
  });

  it("a quiet system (no active event) is never reported as stale", async () => {
    expect((await (await list()).json()).data.scheduler).toMatchObject({ stale: false });
  });
});
