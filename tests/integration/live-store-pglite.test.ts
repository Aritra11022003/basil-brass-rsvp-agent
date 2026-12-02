import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseUnavailableError } from "@/lib/database/errors";
import { createEmailService } from "@/lib/email/service";
import type { ResendLike } from "@/lib/email/resend-sdk";
import type { DeliveryRecord } from "@/lib/email/types";
import { activateEvent } from "@/lib/rsvp/engine";
import { fallbackResult } from "@/lib/rsvp/fallback";
import type { EventConfig, GuestRecord, Message } from "@/lib/rsvp/types";
import {
  LiveStoreRuleError,
  SupabaseDeliveryStore,
  SupabaseLiveEventStore,
  SupabaseLiveOpsStore,
  type SupabaseRpc,
} from "@/lib/integrations/supabase-store";
import {
  activateLiveEvent,
  closeLiveEvent,
  getLiveEvent,
  handleInboundRsvp,
  tickLiveEvent,
  type LiveDeps,
} from "@/lib/integrations/live-service";

// Integration tests against a REAL PostgreSQL engine (PGlite, running in this process; no network, no Supabase project). The actual migration file is
// applied, and the adapters call the real functions through a shim that behaves like supabase.rpc(). Resend is a mock. This verifies the SQL itself:
// constraints, compare-and-swap, claims, privileges and the audit log. It does not verify Supabase-specific behaviour (PostgREST, pooling).

const MIGRATION = readFileSync(
  path.join(import.meta.dirname, "../../db/live/20261201000100_bb_live_integration.sql"),
  "utf8",
);
const ROLLBACK = readFileSync(
  path.join(import.meta.dirname, "../../db/live/20261201000100_bb_live_integration.down.sql"),
  "utf8",
);

let db: PGlite;

/** supabase.rpc(): named arguments, objects sent as JSON, errors returned (not thrown). */
const rpc: SupabaseRpc = {
  async rpc(fn, args = {}) {
    const names = Object.keys(args);
    const params = names.map((n) => {
      const v = args[n];
      return v !== null && typeof v === "object" ? JSON.stringify(v) : v;
    });
    const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as data`;
    try {
      const res = await db.query<{ data: unknown }>(sql, params as never[]);
      return { data: res.rows[0]?.data ?? null, error: null };
    } catch (e) {
      const err = e as { message?: string; code?: string };
      return { data: null, error: { message: err.message ?? "error", code: err.code } };
    }
  },
};

beforeAll(async () => {
  db = new PGlite();
  // The platform roles that exist on every Supabase project.
  await db.exec(
    "create role anon nologin; create role authenticated nologin; create role service_role nologin;",
  );
  await db.exec(MIGRATION);
}, 120_000);
afterAll(async () => {
  await db.close();
});

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(async () => {
  fetchSpy = vi.fn(() => {
    throw new Error("network must not be used in tests");
  });
  vi.stubGlobal("fetch", fetchSpy);
  await db.exec("truncate bb_live.events cascade; truncate bb_live.audit_log;").catch(async () => {
    // audit_log is append-only: the trigger blocks truncate-by-row, but TRUNCATE is statement level
  });
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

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
];

const events = () => new SupabaseLiveEventStore(rpc);
const deliveries = () => new SupabaseDeliveryStore(rpc);
const newRecord = () => ({
  state: activateEvent(config, guests, 1_700_000_000_000, "fixture"),
  version: 1,
  processed: {},
});
const q = async <T = Record<string, unknown>>(sql: string) => (await db.query<T>(sql)).rows;

describe("events and roster", () => {
  it("creates an event once, stores the roster relationally, and reads everything back", async () => {
    expect(await events().create("EV-77", newRecord())).toBe(true);
    expect(await events().create("EV-77", newRecord())).toBe(false);
    const got = await events().get("EV-77");
    expect(got?.version).toBe(1);
    expect(got?.state.config.eventName).toBe("Fixture Dinner");
    expect(got?.state.guests).toHaveLength(4);
    const ev = (
      await q<{ status: string; venue_capacity: number; window_ends_at: Date; id: string }>(
        "select * from bb_live.events",
      )
    )[0];
    expect(ev).toMatchObject({ status: "active", venue_capacity: 4 });
    expect(ev.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Date(ev.window_ends_at).getTime()).toBe(1_700_000_000_000 + 120 * 60_000);
    expect(await q("select guest_ref, vip from bb_live.guests order by guest_ref")).toEqual([
      { guest_ref: "G001", vip: false },
      { guest_ref: "G002", vip: false },
      { guest_ref: "G003", vip: true },
      { guest_ref: "G004", vip: false },
    ]);
    expect(await events().get("EV-00")).toBeNull();
  });

  it("commits with a compare-and-swap: a stale version loses, a fresh one wins and bumps the version", async () => {
    await events().create("EV-77", newRecord());
    const rec = newRecord();
    expect(await events().update("EV-77", { ...rec, version: 2 }, 1)).toBe(true);
    expect(await events().update("EV-77", { ...rec, version: 2 }, 1)).toBe(false); // stale
    expect(await events().update("EV-00", { ...rec, version: 2 }, 1)).toBe(false); // unknown
    expect((await events().get("EV-77"))?.version).toBe(2);
  });

  it("closing sets status and closed_at together, and a closed event can never be reopened", async () => {
    await events().create("EV-77", newRecord());
    const base = newRecord().state;
    const closed = { ...base, closed: true, closedAt: 1_700_000_100_000 };
    expect(await events().update("EV-77", { state: closed, version: 2, processed: {} }, 1)).toBe(
      true,
    );
    const ev = (
      await q<{ status: string; closed_at: Date }>("select status, closed_at from bb_live.events")
    )[0];
    expect(ev.status).toBe("closed");
    expect(new Date(ev.closed_at).getTime()).toBe(1_700_000_100_000);
    await expect(
      events().update("EV-77", { state: { ...base, closed: false }, version: 3, processed: {} }, 2),
    ).rejects.toBeInstanceOf(LiveStoreRuleError);
    expect((await q<{ status: string }>("select status from bb_live.events"))[0].status).toBe(
      "closed",
    );
    // updating a closed event while it stays closed is fine
    expect(await events().update("EV-77", { state: closed, version: 3, processed: {} }, 2)).toBe(
      true,
    );
  });

  it("the database rejects an inconsistent event (closed without a closing time)", async () => {
    await expect(
      db.exec(`update bb_live.events set status = 'closed' where false`),
    ).resolves.toBeDefined();
    await events().create("EV-77", newRecord());
    await expect(db.exec(`update bb_live.events set status = 'closed'`)).rejects.toThrow(
      /events_closed_matches_status/,
    );
  });
});

describe("inbound replies and reminder history", () => {
  const processed = (id: string, guestId: string | null) => ({
    [id]: {
      at: 1_700_000_050_000,
      outcome: { ok: true, code: "reply_processed", message: "ok" },
      guestId,
    },
  });

  it("stores each inbound message id once per event and returns them as the processed map", async () => {
    await events().create("EV-77", newRecord());
    expect(
      await events().update(
        "EV-77",
        { ...newRecord(), version: 2, processed: processed("<m-1@mail>", "G001") },
        1,
      ),
    ).toBe(true);
    // the same id arrives again inside a later commit: still exactly one row
    expect(
      await events().update(
        "EV-77",
        {
          ...newRecord(),
          version: 3,
          processed: { ...processed("<m-1@mail>", "G001"), ...processed("<m-2@mail>", "G002") },
        },
        2,
      ),
    ).toBe(true);
    expect(await q("select message_id from bb_live.inbound_messages order by message_id")).toEqual([
      { message_id: "<m-1@mail>" },
      { message_id: "<m-2@mail>" },
    ]);
    const got = await events().get("EV-77");
    expect(Object.keys(got?.processed ?? {})).toEqual(["<m-1@mail>", "<m-2@mail>"]);
    expect(got?.processed["<m-1@mail>"]).toMatchObject({
      guestId: "G001",
      outcome: { ok: true, code: "reply_processed" },
      at: 1_700_000_050_000,
    });
    await expect(
      db.exec(`insert into bb_live.inbound_messages (event_id, message_id, outcome_ok, outcome_code, outcome_message, processed_at)
      select id, '<m-1@mail>', true, 'x', 'x', now() from bb_live.events`),
    ).rejects.toThrow(/inbound_event_message_key/);
  });

  it("a reply for a guest that is not on the roster is refused by the database and nothing is applied", async () => {
    await events().create("EV-77", newRecord());
    await expect(
      events().update(
        "EV-77",
        { ...newRecord(), version: 2, processed: processed("<m-9@mail>", "G999") },
        1,
      ),
    ).rejects.toBeInstanceOf(DatabaseUnavailableError);
    expect((await events().get("EV-77"))?.version).toBe(1); // the whole commit rolled back
    expect(await q("select * from bb_live.inbound_messages")).toEqual([]);
  });

  it("records reminders by round and refuses a third reminder for one guest", async () => {
    await events().create("EV-77", newRecord());
    const reminder = (id: number, guestId: string): Message => ({
      id,
      at: 1_700_000_000_000 + id * 1000,
      direction: "outbound",
      kind: "reminder",
      guestId,
      address: "x",
      subject: "s",
      body: "b",
    });
    const base = newRecord().state;
    const two = {
      ...base,
      messages: [
        ...base.messages,
        reminder(100, "G001"),
        reminder(101, "G001"),
        reminder(102, "G002"),
      ],
    };
    expect(await events().update("EV-77", { state: two, version: 2, processed: {} }, 1)).toBe(true);
    expect(await events().update("EV-77", { state: two, version: 3, processed: {} }, 2)).toBe(true); // replay: no duplicates
    expect(
      await q("select guest_ref, round from bb_live.reminder_history order by guest_ref, round"),
    ).toEqual([
      { guest_ref: "G001", round: 1 },
      { guest_ref: "G001", round: 2 },
      { guest_ref: "G002", round: 1 },
    ]);
    const three = { ...two, messages: [...two.messages, reminder(103, "G001")] };
    await expect(
      events().update("EV-77", { state: three, version: 4, processed: {} }, 3),
    ).rejects.toBeInstanceOf(DatabaseUnavailableError);
    expect((await events().get("EV-77"))?.version).toBe(3);
  });

  it("the audit log is append-only and holds no addresses or reply text", async () => {
    await events().create("EV-77", newRecord());
    await events().update(
      "EV-77",
      { ...newRecord(), version: 2, processed: processed("<secret-id@mail>", "G001") },
      1,
    );
    const rows = await q<{ action: string; detail: string | null }>(
      "select action, detail from bb_live.audit_log order by id",
    );
    expect(rows.map((r) => r.action)).toEqual(["event_created", "inbound_processed"]);
    expect(JSON.stringify(rows)).not.toMatch(/@|asha|fixture/i);
    await expect(db.exec("update bb_live.audit_log set detail = 'x'")).rejects.toThrow(
      /append-only/,
    );
    await expect(db.exec("delete from bb_live.audit_log")).rejects.toThrow(/append-only/);
  });
});

describe("deliveries", () => {
  const rec = (n: number, over: Partial<DeliveryRecord> = {}): DeliveryRecord => ({
    key: `EV-77:${n}`,
    eventId: "EV-77",
    messageId: n,
    guestId: "G001",
    kind: "invitation",
    to: guests[0].email,
    subject: "[EV-77] Hello",
    body: "Body",
    state: "queued",
    attempts: 0,
    dueAt: 1_700_000_000_000 + n * 1000,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...over,
  });

  beforeEach(async () => {
    await events().create("EV-77", newRecord());
  });

  it("inserts once per key, round-trips every field, and lists due records oldest first", async () => {
    expect(await deliveries().insertIfAbsent(rec(2))).toBe(true);
    expect(await deliveries().insertIfAbsent(rec(2, { subject: "changed" }))).toBe(false);
    await deliveries().insertIfAbsent(rec(1));
    await deliveries().insertIfAbsent(
      rec(3, { guestId: null, to: config.hostEmail, kind: "final_headcount" }),
    );
    expect(await deliveries().get("EV-77:2")).toEqual(rec(2));
    expect(await deliveries().get("EV-77:9")).toBeNull();
    expect((await deliveries().listDue(1_700_000_002_500, 10)).map((d) => d.messageId)).toEqual([
      1, 2,
    ]);
    expect((await deliveries().list("EV-77")).map((d) => d.messageId)).toEqual([1, 2, 3]);
    expect(await deliveries().list("EV-00")).toEqual([]);
  });

  it("inserts many deliveries in one call, skips existing keys, and rejects the whole batch for an unknown event", async () => {
    await deliveries().insertIfAbsent(rec(1));
    expect(await deliveries().insertManyIfAbsent?.([rec(1), rec(2), rec(3)])).toBe(2);
    expect(await deliveries().insertManyIfAbsent?.([rec(2), rec(3)])).toBe(0);
    expect((await deliveries().list("EV-77")).map((d) => d.messageId)).toEqual([1, 2, 3]);
    await expect(
      deliveries().insertManyIfAbsent?.([rec(4), rec(5, { eventId: "EV-00", key: "EV-00:5" })]),
    ).rejects.toBeInstanceOf(DatabaseUnavailableError);
    expect((await deliveries().list("EV-77")).map((d) => d.messageId)).toEqual([1, 2, 3]); // nothing from the failed batch
  });

  it("refuses a duplicate message id, an unknown guest and an unknown event", async () => {
    await deliveries().insertIfAbsent(rec(1));
    expect(await deliveries().insertIfAbsent(rec(1, { key: "EV-77:1b" }))).toBe(false); // same (event, message id) under another key
    await expect(deliveries().insertIfAbsent(rec(5, { guestId: "G999" }))).rejects.toBeInstanceOf(
      DatabaseUnavailableError,
    );
    await expect(
      deliveries().insertIfAbsent(rec(6, { eventId: "EV-00", key: "EV-00:6" })),
    ).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });

  it("only one of two racing workers can claim a message; a finished record can never change", async () => {
    await deliveries().insertIfAbsent(rec(1));
    const claim = {
      ...rec(1),
      state: "sending" as const,
      attempts: 1,
      dueAt: 1_700_000_100_000,
      updatedAt: 1_700_000_050_000,
    };
    const results = await Promise.all([
      deliveries().put(claim),
      deliveries().put(claim),
      deliveries().put(claim),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    // the winner records the result; a late duplicate result and a re-claim are refused
    const sent = {
      ...claim,
      state: "sent" as const,
      providerMessageId: "re_abc",
      updatedAt: 1_700_000_060_000,
    };
    expect(await deliveries().put(sent)).toBe(true);
    expect(await deliveries().put(sent)).toBe(false);
    expect(await deliveries().put({ ...claim, attempts: 2 })).toBe(false);
    expect(await deliveries().put({ ...sent, state: "failed" })).toBe(false);
    expect(await deliveries().get("EV-77:1")).toMatchObject({
      state: "sent",
      attempts: 1,
      providerMessageId: "re_abc",
    });
    expect(await deliveries().listDue(1_800_000_000_000, 10)).toEqual([]);
  });

  it("keeps the attempt count and key across a retry", async () => {
    await deliveries().insertIfAbsent(rec(1));
    const claim1 = { ...rec(1), state: "sending" as const, attempts: 1, updatedAt: 2 };
    expect(await deliveries().put(claim1)).toBe(true);
    expect(
      await deliveries().put({
        ...claim1,
        state: "queued",
        dueAt: 1_700_000_900_000,
        lastError: "rate_limit_exceeded: slow down",
      }),
    ).toBe(true);
    const claim2 = { ...rec(1), state: "sending" as const, attempts: 2, updatedAt: 3 };
    expect(await deliveries().put(claim2)).toBe(true);
    expect(await deliveries().get("EV-77:1")).toMatchObject({
      key: "EV-77:1",
      attempts: 2,
      state: "sending",
    });
  });
});

describe("privileges", () => {
  it("anon and authenticated can neither read the tables nor call the functions; service_role can call the functions but not read the tables", async () => {
    await events().create("EV-77", newRecord());
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await expect(db.query("select * from bb_live.events")).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.bb_live_get_event('EV-77')")).rejects.toThrow(
        /permission denied/,
      );
      await expect(db.query("select public.bb_live_delivery_list('EV-77')")).rejects.toThrow(
        /permission denied/,
      );
      await db.exec("reset role");
    }
    await db.exec("set role service_role");
    expect((await db.query("select public.bb_live_get_event('EV-77') as r")).rows[0]).toBeTruthy();
    await expect(db.query("select * from bb_live.events")).rejects.toThrow(/permission denied/);
    await db.exec("reset role");
  });

  it("every table has row level security enabled and the functions pin their search_path", async () => {
    expect(
      (
        await q<{ relrowsecurity: boolean }>(
          "select relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'bb_live' and c.relkind = 'r'",
        )
      ).every((r) => r.relrowsecurity),
    ).toBe(true);
    const fns = await q<{ proname: string; proconfig: string[] | null; prosecdef: boolean }>(
      "select proname, proconfig, prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace where proname like 'bb_live_%'",
    );
    expect(fns).toHaveLength(14);
    expect(
      fns.every(
        (f) =>
          f.prosecdef && (f.proconfig ?? []).some((c) => c.startsWith("search_path=pg_catalog")),
      ),
    ).toBe(true);
  });
});

describe("the live service on Supabase storage, across independent invocations", () => {
  function mockResend() {
    const calls: Array<{ to: string; subject: string; key?: string }> = [];
    const client: ResendLike = {
      emails: {
        send: vi.fn(async (payload, options) => {
          // yield so concurrent callers genuinely interleave
          await new Promise((r) => setTimeout(r, 1));
          calls.push({ to: payload.to[0], subject: payload.subject, key: options?.idempotencyKey });
          return { data: { id: `re_msg_${calls.length}` }, error: null };
        }),
      },
    };
    return { client, calls };
  }
  const LIVE_ENV = {
    EMAIL_SEND_MODE: "live",
    RESEND_API_KEY: "re_fixture_key_0123456789",
    RESEND_FROM_EMAIL: `Basil & Brass <events@sender.${D}>`,
    EMAIL_ALLOWLIST: "*",
  };

  /** A fresh "server instance": new adapters and a new email service over the same database. */
  function instance(client: ResendLike, clock: { t: number }): LiveDeps {
    return {
      events: new SupabaseLiveEventStore(rpc),
      deliveries: new SupabaseDeliveryStore(rpc),
      ops: new SupabaseLiveOpsStore(rpc),
      email: createEmailService(LIVE_ENV, () => client),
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

  it("survives a cold start: another instance sees the event, applies a reply and the host's closing email, with no process memory shared", async () => {
    const { client, calls } = mockResend();
    const clock = { t: 1_700_000_000_000 };
    const a = await activateLiveEvent(instance(client, clock), {
      config,
      guests,
      source: "fixture",
    });
    expect(a.ok).toBe(true);
    expect(calls).toHaveLength(4);

    const r = await handleInboundRsvp(
      instance(client, clock),
      reply("<m-1@mail>", guests[0].email, "Yes, bringing 1 friend"),
    );
    expect(r.ok && r.data.guest_status).toBe("CONFIRMED");
    expect(calls.at(-1)).toMatchObject({
      to: guests[0].email,
      subject: "[EV-77] Thank you: Fixture Dinner",
    });

    const c = await closeLiveEvent(instance(client, clock), "EV-77");
    expect(c.ok && c.data.closed).toBe(true);
    const log = await getLiveEvent(instance(client, clock), "EV-77");
    if (!log.ok) throw new Error("log");
    expect(log.data.state.closed).toBe(true);
    expect(
      log.data.deliveries.every(
        (d) => d.state === "sent" && /^re_msg_/.test(d.provider_message_id ?? ""),
      ),
    ).toBe(true);
    expect((await q<{ status: string }>("select status from bb_live.events"))[0].status).toBe(
      "closed",
    );
    // a reply after closure is refused and sends nothing
    const before = calls.length;
    expect(
      await handleInboundRsvp(instance(client, clock), reply("<m-2@mail>", guests[1].email, "Yes")),
    ).toMatchObject({ ok: false, status: 409, code: "EVENT_CLOSED" });
    expect(calls).toHaveLength(before);
  }, 60_000);

  it("five simultaneous deliveries of the same inbound message are processed once and acknowledged once", async () => {
    const { client, calls } = mockResend();
    const clock = { t: 1_700_000_000_000 };
    await activateLiveEvent(instance(client, clock), { config, guests, source: "fixture" });
    calls.length = 0;
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        handleInboundRsvp(
          instance(client, clock),
          reply("<dup@mail>", guests[0].email, "Yes, bringing 1 friend"),
        ),
      ),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.filter((r) => r.ok && !r.data.duplicate)).toHaveLength(1);
    expect(results.filter((r) => r.ok && r.data.duplicate)).toHaveLength(4);
    expect(calls.filter((c) => c.subject.includes("Thank you"))).toHaveLength(1);
    expect(await q("select * from bb_live.inbound_messages")).toHaveLength(1);
    const log = await getLiveEvent(instance(client, clock), "EV-77");
    expect(log.ok && log.data.state.guests[0].replyCount).toBe(1);
  }, 60_000);

  it("overlapping scheduler beats send each reminder once, never more than two per guest, and close exactly once", async () => {
    const { client, calls } = mockResend();
    const clock = { t: 1_700_000_000_000 };
    await activateLiveEvent(instance(client, clock), { config, guests, source: "fixture" });
    calls.length = 0;
    for (let round = 0; round < 4; round += 1) {
      clock.t += 31 * 60_000 - (round === 3 ? 100 * 60_000 : 0); // the last beat stays inside the window
      await Promise.all([1, 2, 3].map(() => tickLiveEvent(instance(client, clock), "EV-77")));
    }
    const perGuest = new Map<string, number>();
    for (const c of calls.filter((x) => x.subject.includes("Reminder")))
      perGuest.set(c.to, (perGuest.get(c.to) ?? 0) + 1);
    expect([...perGuest.values()].every((n) => n <= 2)).toBe(true);
    expect(
      await q(
        "select guest_ref, count(*)::int as n from bb_live.reminder_history group by guest_ref having count(*) > 2",
      ),
    ).toEqual([]);

    await Promise.all([1, 2, 3, 4].map(() => closeLiveEvent(instance(client, clock), "EV-77")));
    expect(calls.filter((c) => c.subject === "[EV-77] Final headcount")).toHaveLength(1);
    expect(await q("select * from bb_live.deliveries where kind = 'final_headcount'")).toHaveLength(
      1,
    );
    expect(await q("select * from bb_live.audit_log where action = 'event_closed'")).toHaveLength(
      1,
    );
  }, 120_000);

  it("a crash between saving the event and queuing its emails loses nothing: the next scheduler beat queues and sends them", async () => {
    const { client, calls } = mockResend();
    const clock = { t: 1_700_000_000_000 };
    const live = instance(client, clock);
    await activateLiveEvent(live, { config, guests, source: "fixture" });
    calls.length = 0;
    // the store accepts the reply but the process dies before the acknowledgement is queued
    const crashing: LiveDeps = {
      ...live,
      deliveries: new (class extends SupabaseDeliveryStore {
        async insertManyIfAbsent(): Promise<number> {
          throw new Error("process killed");
        }
      })(rpc),
    };
    await expect(
      handleInboundRsvp(crashing, reply("<crash@mail>", guests[0].email, "Yes")),
    ).rejects.toThrow("process killed");
    expect(
      (await q<{ n: number }>("select count(*)::int as n from bb_live.inbound_messages"))[0].n,
    ).toBe(1); // the reply WAS applied
    expect(calls).toHaveLength(0);
    clock.t += 60_000;
    await tickLiveEvent(instance(client, clock), "EV-77");
    expect(calls.filter((c) => c.subject.includes("Thank you"))).toEqual([
      expect.objectContaining({ to: guests[0].email }),
    ]);
    clock.t += 60_000;
    await tickLiveEvent(instance(client, clock), "EV-77"); // and not again
    expect(calls.filter((c) => c.subject.includes("Thank you"))).toHaveLength(1);
    // retrying the same inbound message afterwards is a harmless duplicate
    expect(
      await handleInboundRsvp(
        instance(client, clock),
        reply("<crash@mail>", guests[0].email, "Yes"),
      ),
    ).toMatchObject({ ok: true, data: { duplicate: true } });
  }, 60_000);

  it("two workers draining the same outbox send every message exactly once, with the original idempotency key", async () => {
    const { client, calls } = mockResend();
    const clock = { t: 1_700_000_000_000 };
    // queue the messages without sending: a provider that is down for the first pass
    const down: ResendLike = {
      emails: {
        send: async () => ({
          data: null,
          error: { message: "down", name: "internal_server_error", statusCode: 500 },
        }),
      },
    };
    await activateLiveEvent(instance(down, clock), { config, guests, source: "fixture" });
    expect(
      (await q<{ state: string }>("select distinct state from bb_live.deliveries")).map(
        (r) => r.state,
      ),
    ).toEqual(["queued"]);
    clock.t += 10 * 60_000;
    await Promise.all([
      tickLiveEvent(instance(client, clock), "EV-77"),
      tickLiveEvent(instance(client, clock), "EV-77"),
    ]);
    expect(calls.filter((c) => c.subject.includes("invited"))).toHaveLength(4);
    const keys = calls.filter((c) => c.subject.includes("invited")).map((c) => c.key);
    expect(new Set(keys).size).toBe(4);
    expect(keys.every((k) => /^EV-77:\d+$/.test(k ?? ""))).toBe(true);
    expect(await q("select * from bb_live.deliveries where state <> 'sent'")).toEqual([]);
    expect(
      (await q<{ attempts: number }>("select attempts from bb_live.deliveries")).every(
        (r) => r.attempts === 2,
      ),
    ).toBe(true);
  }, 120_000);
});

describe("rollback script", () => {
  it("refuses while a live event is active, then removes every object once the events are closed, and the migration can be applied again", async () => {
    const scratch = new PGlite();
    try {
      await scratch.exec(
        "create role anon nologin; create role authenticated nologin; create role service_role nologin;",
      );
      await scratch.exec(MIGRATION);
      const st = activateEvent(config, guests, 1_700_000_000_000, "fixture");
      await scratch.query(
        "select public.bb_live_create_event($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb)",
        [
          "EV-77",
          config.eventName,
          config.hostEmail,
          4,
          30,
          120,
          1_700_000_000_000,
          1_700_000_000_000 + 120 * 60_000,
          JSON.stringify(st),
          JSON.stringify(
            guests.map((g) => ({
              guestId: g.guestId,
              name: g.name,
              email: g.email,
              vip: g.vip,
              rowNumber: g.rowNumber,
            })),
          ),
        ],
      );
      await expect(scratch.exec(ROLLBACK)).rejects.toThrow(/ROLLBACK_REFUSED: 1 active/);
      // nothing was dropped by the refused run
      expect(
        (await scratch.query<{ n: number }>("select count(*)::int as n from bb_live.events"))
          .rows[0].n,
      ).toBe(1);
      expect(
        (
          await scratch.query<{ n: number }>(
            "select count(*)::int as n from pg_proc where proname like 'bb_live_%'",
          )
        ).rows[0].n,
      ).toBe(14);

      await scratch.query(
        "select public.bb_live_commit_event('EV-77', 1, $1::jsonb, '{}'::jsonb)",
        [JSON.stringify({ ...st, closed: true, closedAt: 1_700_000_100_000 })],
      );
      await scratch.exec(ROLLBACK);
      expect(
        (
          await scratch.query<{ n: number }>(
            "select count(*)::int as n from pg_proc where proname like 'bb_live_%'",
          )
        ).rows[0].n,
      ).toBe(0);
      expect(
        (
          await scratch.query<{ n: number }>(
            "select count(*)::int as n from pg_namespace where nspname = 'bb_live'",
          )
        ).rows[0].n,
      ).toBe(0);
      await scratch.exec(ROLLBACK); // running it twice is harmless
      await scratch.exec(MIGRATION); // and the migration applies cleanly again
      expect(
        (
          await scratch.query<{ n: number }>(
            "select count(*)::int as n from pg_proc where proname like 'bb_live_%'",
          )
        ).rows[0].n,
      ).toBe(14);
    } finally {
      await scratch.close();
    }
  }, 120_000);

  it("drops nothing outside the feature: every dropped function is a bb_live_ function and the only schema dropped is bb_live", () => {
    const drops = ROLLBACK.split("\n").filter((l) => /^drop /i.test(l));
    expect(drops.length).toBe(15);
    for (const d of drops.slice(0, 14))
      expect(d).toMatch(/^drop function if exists public\.bb_live_\w+\(/);
    expect(drops[14]).toBe("drop schema if exists bb_live cascade;");
    expect(ROLLBACK).not.toMatch(/drop (table|role|owned|database)/i);
  });
});
