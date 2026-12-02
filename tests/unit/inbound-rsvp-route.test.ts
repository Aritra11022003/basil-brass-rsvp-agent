import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as inbound } from "@/app/api/v1/integrations/inbound-rsvp/route";
import { POST as createEvent } from "@/app/api/v1/integrations/events/route";
import { GET as readEvent } from "@/app/api/v1/integrations/events/[eventId]/route";
import { POST as eventAction } from "@/app/api/v1/integrations/events/[eventId]/[action]/route";
import { buildDemoWorkbook, buildSampleWorkbook } from "@/lib/rsvp/workbook";
import { DEMO_GUESTS } from "@/lib/rsvp/demo-scenario";
import { resetRateLimits } from "@/lib/security/rate-limit";

// The HTTP surface of the integration, against the real route handlers. Sending is left at its default (simulated), the global fetch is stubbed to
// throw, and the secrets below are fixtures, so no test can contact a provider or a person.

const INBOUND = "fixture-inbound-secret-0123456789";
const ADMIN = "fixture-admin-secret-9876543210";
const BASE = "http://localhost/api/v1/integrations";

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetRateLimits();
  (globalThis as { __bbLiveStores?: unknown }).__bbLiveStores = undefined;
  vi.stubEnv("INBOUND_RSVP_SECRET", INBOUND);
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

const bearer = (s: string) => ({ authorization: `Bearer ${s}` });

function call(
  handler: (r: NextRequest, c: never) => Promise<Response>,
  url: string,
  init: { method?: string; body?: BodyInit; headers?: Record<string, string>; ctx?: unknown } = {},
) {
  return handler(
    new NextRequest(url, {
      method: init.method ?? "POST",
      body: init.body,
      headers: init.headers,
    } as never),
    (init.ctx ?? {}) as never,
  );
}

const postInbound = (body: unknown, headers: Record<string, string> = bearer(INBOUND)) =>
  call(inbound, `${BASE}/inbound-rsvp`, {
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json", ...headers },
  });

async function createDemoEvent() {
  const f = new FormData();
  f.set("file", new File([new Uint8Array(await buildDemoWorkbook())], "demo.xlsx"));
  return call(createEvent, `${BASE}/events`, { body: f, headers: bearer(ADMIN) });
}
const act = (eventId: string, action: string, headers: Record<string, string> = bearer(ADMIN)) =>
  call(eventAction, `${BASE}/events/${eventId}/${action}`, {
    headers,
    ctx: { params: Promise.resolve({ eventId, action }) },
  });

const guest1 = DEMO_GUESTS[0];

describe("POST /api/v1/integrations/inbound-rsvp: authentication", () => {
  it("rejects a missing or wrong secret with 401, before reading or validating the body", async () => {
    for (const headers of [
      {},
      bearer("wrong-secret-wrong-secret-0000"),
      { authorization: "Basic abc" },
    ]) {
      const res = await postInbound("{{ not json", headers);
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe("Bearer");
      const j = await res.json();
      expect(j).toMatchObject({ success: false, error: { code: "UNAUTHORIZED" } });
    }
  });
  it("answers 503 when no secret (or a short one) is configured, so the endpoint is never open by accident", async () => {
    for (const value of ["", "short-secret"]) {
      vi.stubEnv("INBOUND_RSVP_SECRET", value);
      const res = await postInbound({}, bearer(value || "anything"));
      expect(res.status).toBe(503);
      expect((await res.json()).error.code).toBe("NOT_CONFIGURED");
    }
  });
  it("never echoes the secret", async () => {
    const res = await postInbound({}, bearer("wrong-secret-wrong-secret-0000"));
    expect(JSON.stringify(await res.json())).not.toContain(INBOUND);
  });
});

describe("POST /api/v1/integrations/inbound-rsvp: validation", () => {
  it("rejects bad JSON, a bad payload (listing the fields, not the values) and an oversized body", async () => {
    expect((await postInbound("{{ not json")).status).toBe(400);
    const res = await postInbound({ message_id: "m1", event_id: "EV-01", body: "private text" });
    expect(res.status).toBe(400);
    const j = await res.json();
    expect(j.error.code).toBe("INVALID_PAYLOAD");
    expect(j.error.details.issues[0].field).toBe("from");
    expect(JSON.stringify(j)).not.toContain("private text");
    const big = await postInbound({
      message_id: "m1",
      event_id: "EV-01",
      from: guest1.email,
      body: "x".repeat(70_000),
    });
    expect(big.status).toBe(413);
  });
  it("an unknown event is 404 and an unmatched guest is 422", async () => {
    expect(
      (
        await postInbound({
          message_id: "m1",
          event_id: "EV-NOPE",
          from: guest1.email,
          body: "Yes",
        })
      ).status,
    ).toBe(404);
    await createDemoEvent();
    const res = await postInbound({
      message_id: "m2",
      event_id: "EV-01",
      from: "stranger@nowhere.invalid",
      body: "Yes",
    });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("GUEST_NOT_FOUND");
  });
});

describe("POST /api/v1/integrations/inbound-rsvp: processing", () => {
  it("applies a reply through the engine, reports simulated emails honestly, and treats a repeated message id as a duplicate", async () => {
    expect((await createDemoEvent()).status).toBe(201);
    const body = {
      message_id: "<msg-1@mailer>",
      event_id: "EV-01",
      from: guest1.email,
      body: "Yes, I'll be there! Bringing my wife, she is vegetarian.",
    };
    const res = await postInbound(body);
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.data).toMatchObject({
      event_id: "EV-01",
      guest_id: guest1.guestId,
      duplicate: false,
      guest_status: "CONFIRMED",
    });
    expect(j.data.email).toMatchObject({ mode: "simulated", degraded: false });
    expect(j.data.emails).toHaveLength(1);
    expect(j.data.emails[0]).toMatchObject({
      kind: "acknowledgement",
      to: guest1.email,
      state: "simulated",
    });
    expect(j.data.emails[0].state).not.toBe("sent"); // nothing left this system

    const dup = await (await postInbound(body)).json();
    expect(dup.data).toMatchObject({ duplicate: true, emails: [] });
  });
});

describe("operator endpoints", () => {
  it("require the admin secret (a different secret from the inbound one)", async () => {
    const f = new FormData();
    f.set("file", new File([new Uint8Array(await buildSampleWorkbook({ guests: 3 }))], "g.xlsx"));
    expect((await call(createEvent, `${BASE}/events`, { body: f })).status).toBe(401);
    const g = new FormData();
    g.set("file", new File([new Uint8Array(await buildSampleWorkbook({ guests: 3 }))], "g.xlsx"));
    expect(
      (await call(createEvent, `${BASE}/events`, { body: g, headers: bearer(INBOUND) })).status,
    ).toBe(401);
    expect((await act("EV-01", "tick", {})).status).toBe(401);
    expect(
      (
        await call(readEvent, `${BASE}/events/EV-01`, {
          method: "GET",
          ctx: { params: Promise.resolve({ eventId: "EV-01" }) },
        } as never)
      ).status,
    ).toBe(401);
  });

  it("create, read, tick, close: invitations simulated, one event, closure idempotent, unknown action 404", async () => {
    const created = await createDemoEvent();
    expect(created.status).toBe(201);
    const c = (await created.json()).data;
    expect(c).toMatchObject({ event_id: "EV-01", invited: 20, email: { mode: "simulated" } });
    expect(c.emails.every((e: { state: string }) => e.state === "simulated")).toBe(true);
    expect((await createDemoEvent()).status).toBe(409);

    const read = await call(readEvent, `${BASE}/events/EV-01`, {
      method: "GET",
      headers: bearer(ADMIN),
      ctx: { params: Promise.resolve({ eventId: "EV-01" }) },
    } as never);
    expect(read.status).toBe(200);
    expect((await read.json()).data.deliveries).toHaveLength(20);

    expect((await act("EV-01", "tick")).status).toBe(200);
    const closed = await (await act("EV-01", "close")).json();
    expect(closed.data.closed).toBe(true);
    const sent = closed.data.emails.map((e: { subject: string }) => e.subject);
    expect(sent).toContain("[EV-01] Final headcount");
    expect((await (await act("EV-01", "close")).json()).data.emails).toEqual([]);
    expect((await act("EV-01", "bogus")).status).toBe(404);
    expect((await act("EV-404", "tick")).status).toBe(404);
  });

  it("a bad workbook creates nothing and contacts nobody", async () => {
    const f = new FormData();
    f.set("file", new File([new Uint8Array([1, 2, 3])], "bad.xlsx"));
    const res = await call(createEvent, `${BASE}/events`, { body: f, headers: bearer(ADMIN) });
    expect(res.status).toBe(422);
    expect((await res.json()).error.details.guests_contacted).toBe(0);
  });
});
