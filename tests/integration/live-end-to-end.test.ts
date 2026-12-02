import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import ExcelJS from "exceljs";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// END-TO-END SCENARIO through the real route handlers, the real engine, the real migration (PGlite) and a MOCKED Resend. It follows the production flow:
// workbook -> event created and guests stored -> invitations sent -> a guest reply arrives through the automation endpoint -> RSVP processed ->
// acknowledgement sent -> dashboard counts update -> scheduled reminders -> closure -> final delivery log. No network, no Supabase project, no real email.

const held = vi.hoisted(() => ({
  rpc: null as
    | null
    | ((fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>),
  sends: [] as Array<{ from: string; to: string[]; subject: string; text: string; key?: string }>,
}));
vi.mock("resend", () => ({
  Resend: class {
    emails = {
      send: async (
        payload: { from: string; to: string[]; subject: string; text: string },
        options?: { idempotencyKey?: string },
      ) => {
        held.sends.push({ ...payload, key: options?.idempotencyKey });
        return { data: { id: `re_e2e_${held.sends.length}` }, error: null };
      },
    };
  },
}));

import { POST as inbound } from "@/app/api/v1/integrations/inbound-rsvp/route";
import { POST as createEvent } from "@/app/api/v1/integrations/events/route";
import { GET as operatorRead } from "@/app/api/v1/integrations/events/[eventId]/route";
import { POST as operatorAct } from "@/app/api/v1/integrations/events/[eventId]/[action]/route";
import { GET as liveList } from "@/app/api/v1/integrations/live/events/route";
import { GET as liveSummary } from "@/app/api/v1/integrations/live/events/[eventId]/route";
import { LIVE_STORE_ENV, setLiveClientFactory } from "@/lib/integrations/runtime";
import { resetRateLimits } from "@/lib/security/rate-limit";

const MIGRATION = readFileSync(
  path.join(import.meta.dirname, "../../db/live/20261201000100_bb_live_integration.sql"),
  "utf8",
);
const D = "basilbrass-fixture.dev";
const INBOUND = "e2e-inbound-secret-0123456789abc";
const ADMIN = "e2e-admin-secret-9876543210abcd";
const VIEW = "e2e-view-secret-0123456789abcde";
const T0 = 1_800_000_000_000;

let db: PGlite;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(
    "create role anon nologin; create role authenticated nologin; create role service_role nologin;",
  );
  await db.exec(MIGRATION);
  setLiveClientFactory(
    () => ({ rpc: (fn: string, args?: Record<string, unknown>) => held.rpc!(fn, args) }) as never,
  );
  held.rpc = async (fn, args = {}) => {
    const names = Object.keys(args);
    const params = names.map((n) =>
      args[n] !== null && typeof args[n] === "object" ? JSON.stringify(args[n]) : args[n],
    );
    try {
      const res = await db.query<{ data: unknown }>(
        `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as data`,
        params as never[],
      );
      return { data: res.rows[0]?.data ?? null, error: null };
    } catch (e) {
      const err = e as { message?: string; code?: string };
      return { data: null, error: { message: err.message, code: err.code } };
    }
  };
}, 120_000);
afterAll(async () => {
  setLiveClientFactory(null);
  await db.close();
});

beforeEach(() => {
  resetRateLimits();
  held.sends.length = 0;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  vi.stubEnv("EMAIL_SEND_MODE", "live");
  vi.stubEnv("RESEND_API_KEY", "re_e2e_fixture_key_0123456789");
  vi.stubEnv("RESEND_FROM_EMAIL", `Basil & Brass <events@sender.${D}>`);
  vi.stubEnv("EMAIL_ALLOWLIST", "*");
  vi.stubEnv("LIVE_STORE", "supabase");
  vi.stubEnv(LIVE_STORE_ENV.url, "https://abcdefghijklmnopqrst.supabase.co");
  vi.stubEnv(LIVE_STORE_ENV.key, "e2e-service-role-fixture-key-0123456789");
  vi.stubEnv("INBOUND_RSVP_SECRET", INBOUND);
  vi.stubEnv("LIVE_ADMIN_SECRET", ADMIN);
  vi.stubEnv("LIVE_VIEW_SECRET", VIEW);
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

const guests = [
  ["G001", "Asha Rao", `asha@guests.${D}`, "No"],
  ["G002", "Bimal Sen", `bimal@guests.${D}`, "No"],
  ["G003", "Chitra Iyer", `chitra@guests.${D}`, "Yes"],
  ["G004", "Dev Patel", `dev@guests.${D}`, "No"],
];
async function workbook() {
  const wb = new ExcelJS.Workbook();
  const g = wb.addWorksheet("Guests");
  g.addRow(["guest_id", "name", "email", "vip"]);
  for (const r of guests) g.addRow(r);
  const e = wb.addWorksheet("Event");
  e.addRow([
    "event_id",
    "event_name",
    "venue_capacity",
    "host_email",
    "reminder_gap_minutes",
    "rsvp_window_minutes",
  ]);
  e.addRow(["EV-E2E", "End To End Dinner", 3, `host@hosts.${D}`, 30, 120]);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
const bearer = (s: string) => ({ authorization: `Bearer ${s}` });
const req = (
  url: string,
  init: { method?: string; body?: BodyInit; headers?: Record<string, string> } = {},
) =>
  new NextRequest(url, {
    method: init.method ?? "GET",
    body: init.body,
    headers: init.headers,
  } as never);
const BASE = "http://localhost/api/v1/integrations";
const ctx = (eventId: string, action?: string) =>
  ({ params: Promise.resolve({ eventId, action }) }) as never;
const q = (sql: string) => db.query<Record<string, number>>(sql);
/* eslint-disable @typescript-eslint/no-explicit-any */
const json = async (r: Response) =>
  (await r.json()) as { success: boolean; data: any; error?: any };
/* eslint-enable @typescript-eslint/no-explicit-any */

describe("the whole flow, through the real routes", () => {
  it("runs from workbook to final delivery log with every step verified", async () => {
    // 1-3. create the event from a workbook: guests imported, invitations sent through the (mocked) provider
    const form = new FormData();
    form.set("file", new File([await workbook()], "e2e.xlsx"));
    const created = await createEvent(
      req(`${BASE}/events`, { method: "POST", body: form, headers: bearer(ADMIN) }),
    );
    expect(created.status).toBe(201);
    const c = await json(created);
    expect(c.data).toMatchObject({
      event_id: "EV-E2E",
      invited: 4,
      email: { mode: "live", degraded: false },
    });
    expect(held.sends.map((s) => s.to[0]).sort()).toEqual(guests.map((g) => g[2]).sort());
    expect(
      held.sends.every(
        (s) => s.subject.startsWith("[EV-E2E]") && s.from === `Basil & Brass <events@sender.${D}>`,
      ),
    ).toBe(true);
    expect((await q("select count(*)::int n from bb_live.guests")).rows[0]).toEqual({
      n: 4,
    });
    expect(
      c.data.emails.every(
        (e: { state: string; provider_message_id: string }) =>
          e.state === "sent" && /^re_e2e_/.test(e.provider_message_id),
      ),
    ).toBe(true);

    // dashboard, before any reply
    let list = await json(await liveList(req(`${BASE}/live/events`, { headers: bearer(VIEW) })));
    expect(list.data.events).toEqual([
      expect.objectContaining({ event_id: "EV-E2E", status: "active", guests: 4 }),
    ]);
    let sum = (
      await json(
        await liveSummary(
          req(`${BASE}/live/events/EV-E2E`, { headers: bearer(VIEW) }),
          ctx("EV-E2E"),
        ),
      )
    ).data.summary;
    expect(sum.guests).toMatchObject({ total: 4, awaiting_reply: 4, allocated_headcount: 0 });
    expect(sum.deliveries).toMatchObject({ pending: 0, by_state: { sent: 4, failed: 0 } });

    // 4-6. a guest reply arrives through the automation; the RSVP is processed; the acknowledgement goes to that guest
    held.sends.length = 0;
    vi.setSystemTime(T0 + 5 * 60_000);
    const reply = await inbound(
      req(`${BASE}/inbound-rsvp`, {
        method: "POST",
        headers: { ...bearer(INBOUND), "content-type": "application/json" },
        body: JSON.stringify({
          message_id: "<reply-1@guest-mail>",
          event_id: "EV-E2E",
          from: guests[0][2],
          body: "Yes, bringing 1 friend. We are vegetarian.",
        }),
      }),
    );
    expect(reply.status).toBe(200);
    const r = await json(reply);
    expect(r.data).toMatchObject({ duplicate: false, guest_id: "G001", guest_status: "CONFIRMED" });
    expect(held.sends).toHaveLength(1);
    expect(held.sends[0]).toMatchObject({
      to: [guests[0][2]],
      subject: "[EV-E2E] Thank you: End To End Dinner",
    });
    // the automation retries the same email: harmless
    const again = await inbound(
      req(`${BASE}/inbound-rsvp`, {
        method: "POST",
        headers: { ...bearer(INBOUND), "content-type": "application/json" },
        body: JSON.stringify({
          message_id: "<reply-1@guest-mail>",
          event_id: "EV-E2E",
          from: guests[0][2],
          body: "Yes, bringing 1 friend. We are vegetarian.",
        }),
      }),
    );
    expect((await json(again)).data.duplicate).toBe(true);
    expect(held.sends).toHaveLength(1);

    // 7. dashboard counts update
    sum = (
      await json(
        await liveSummary(
          req(`${BASE}/live/events/EV-E2E`, { headers: bearer(VIEW) }),
          ctx("EV-E2E"),
        ),
      )
    ).data.summary;
    expect(sum.guests).toMatchObject({
      replied: 1,
      awaiting_reply: 3,
      allocated_headcount: 2,
      remaining_capacity: 1,
      plus_ones_seated: 1,
      silent_vips: 1,
    });
    expect(sum.guests.by_status).toMatchObject({ CONFIRMED: 1, INVITED: 3 });
    expect(sum.deliveries.by_kind.acknowledgement).toMatchObject({ sent: 1 });

    // 8. scheduled reminders: two beats, to the guests who have not replied, never to the one who has
    held.sends.length = 0;
    for (const minutes of [40, 75]) {
      vi.setSystemTime(T0 + minutes * 60_000);
      const beat = await operatorAct(
        req(`${BASE}/events/EV-E2E/tick`, { method: "POST", headers: bearer(ADMIN) }),
        ctx("EV-E2E", "tick"),
      );
      expect(beat.status).toBe(200);
    }
    const reminders = held.sends.filter((s) => s.subject.includes("Reminder"));
    expect(reminders).toHaveLength(6); // three silent guests, two rounds each
    expect(reminders.map((s) => s.to[0])).not.toContain(guests[0][2]);
    // a third beat inside the window adds nothing (two reminders at most)
    vi.setSystemTime(T0 + 110 * 60_000);
    await operatorAct(
      req(`${BASE}/events/EV-E2E/tick`, { method: "POST", headers: bearer(ADMIN) }),
      ctx("EV-E2E", "tick"),
    );
    expect(held.sends.filter((s) => s.subject.includes("Reminder"))).toHaveLength(6);
    sum = (
      await json(
        await liveSummary(
          req(`${BASE}/live/events/EV-E2E`, { headers: bearer(VIEW) }),
          ctx("EV-E2E"),
        ),
      )
    ).data.summary;
    expect(sum.reminders).toMatchObject({
      sent_total: 6,
      guests_reminded: 3,
      by_round: { "1": 3, "2": 3 },
    });

    // 9. closure: the window ends, the next beat closes the event; the host gets the final headcount and the silent VIP's escalation
    held.sends.length = 0;
    vi.setSystemTime(T0 + 125 * 60_000);
    const closing = await operatorAct(
      req(`${BASE}/events/EV-E2E/tick`, { method: "POST", headers: bearer(ADMIN) }),
      ctx("EV-E2E", "tick"),
    );
    expect((await json(closing)).data).toMatchObject({ closed: true, action: "closed" });
    expect(held.sends.map((s) => [s.to[0], s.subject]).sort()).toEqual([
      [`host@hosts.${D}`, "[EV-E2E] ESCALATION [G003]"],
      [`host@hosts.${D}`, "[EV-E2E] Final headcount"],
    ]);
    expect(held.sends.find((s) => s.subject.endsWith("Final headcount"))!.text).toContain(
      "Total headcount (including plus-ones): 2",
    );
    // closing again, and a reply after closure, send nothing
    held.sends.length = 0;
    await operatorAct(
      req(`${BASE}/events/EV-E2E/close`, { method: "POST", headers: bearer(ADMIN) }),
      ctx("EV-E2E", "close"),
    );
    const late = await inbound(
      req(`${BASE}/inbound-rsvp`, {
        method: "POST",
        headers: { ...bearer(INBOUND), "content-type": "application/json" },
        body: JSON.stringify({
          message_id: "<late@guest-mail>",
          event_id: "EV-E2E",
          from: guests[1][2],
          body: "Yes",
        }),
      }),
    );
    expect(late.status).toBe(409);
    expect(held.sends).toEqual([]);

    // 10. the final delivery log
    const log = await json(
      await operatorRead(req(`${BASE}/events/EV-E2E`, { headers: bearer(ADMIN) }), ctx("EV-E2E")),
    );
    const deliveries = log.data.deliveries as Array<{
      kind: string;
      state: string;
      to: string;
      provider_message_id: string;
      attempts: number;
    }>;
    expect(
      deliveries.every(
        (d) => d.state === "sent" && /^re_e2e_/.test(d.provider_message_id) && d.attempts === 1,
      ),
    ).toBe(true);
    const kinds = deliveries.reduce<Record<string, number>>(
      (n, d) => ({ ...n, [d.kind]: (n[d.kind] ?? 0) + 1 }),
      {},
    );
    expect(kinds).toEqual({
      invitation: 4,
      acknowledgement: 1,
      reminder: 6,
      host_notification: 1,
      final_headcount: 1,
    });
    expect(log.data.state.closed).toBe(true);
    // every email ever sent went to a guest or to the host: never anybody else, and never the caterer
    const everyone = new Set([...guests.map((g) => g[2]), `host@hosts.${D}`]);
    expect(deliveries.every((d) => everyone.has(d.to))).toBe(true);
    // the database agrees: each message exactly once, with its idempotency key, one closure, an audit trail without addresses
    expect(
      (await q("select count(*)::int n, count(distinct key)::int k from bb_live.deliveries"))
        .rows[0],
    ).toEqual({ n: 13, k: 13 });
    expect((await q("select count(*)::int n from bb_live.reminder_history")).rows[0]).toEqual({
      n: 6,
    });
    expect(
      (await q("select count(*)::int n from bb_live.inbound_messages")).rows[0].n,
    ).toBeGreaterThanOrEqual(1);
    expect(
      (
        await db.query(
          "select count(*)::int n from bb_live.audit_log where action = 'event_closed'",
        )
      ).rows[0],
    ).toEqual({ n: 1 });
    expect(
      (
        await db.query(
          "select count(*)::int n from bb_live.audit_log where coalesce(detail, '') like '%@%'",
        )
      ).rows[0],
    ).toEqual({ n: 0 });
    list = await json(await liveList(req(`${BASE}/live/events`, { headers: bearer(VIEW) })));
    expect(list.data.events[0]).toMatchObject({ status: "closed" });
    sum = (
      await json(
        await liveSummary(
          req(`${BASE}/live/events/EV-E2E`, { headers: bearer(VIEW) }),
          ctx("EV-E2E"),
        ),
      )
    ).data.summary;
    expect(sum.closure).toMatchObject({
      closed: true,
      final_headcount: 2,
      escalations: 1,
      final_headcount_delivery: "sent",
    });
    expect(sum.deliveries).toMatchObject({ pending: 0, by_state: { sent: 13, failed: 0 } });
  }, 120_000);
});
