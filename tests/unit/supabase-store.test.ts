import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as inbound } from "@/app/api/v1/integrations/inbound-rsvp/route";
import { POST as createEvent } from "@/app/api/v1/integrations/events/route";
import { DatabaseUnavailableError } from "@/lib/database/errors";
import { InMemoryDeliveryStore } from "@/lib/email/outbox";
import { createEmailService } from "@/lib/email/service";
import { InMemoryLiveEventStore, type LiveEventStore } from "@/lib/integrations/event-store";
import { InMemoryLiveOpsStore } from "@/lib/integrations/ops-store";
import {
  handleInboundRsvp,
  tickLiveEvent,
  activateLiveEvent,
  getLiveEvent,
  type LiveDeps,
} from "@/lib/integrations/live-service";
import {
  LIVE_STORE_ENV,
  describeLiveStore,
  liveStores,
  setLiveClientFactory,
} from "@/lib/integrations/runtime";
import {
  LiveStoreRuleError,
  SupabaseDeliveryStore,
  SupabaseLiveEventStore,
  type SupabaseRpc,
} from "@/lib/integrations/supabase-store";
import { activateEvent } from "@/lib/rsvp/engine";
import { fallbackResult } from "@/lib/rsvp/fallback";
import type { EventConfig, GuestRecord } from "@/lib/rsvp/types";
import { resetRateLimits } from "@/lib/security/rate-limit";

// The Supabase adapters against a MOCK client (no network, no database): argument shapes, error mapping, configuration, cold starts, and the service's
// behaviour when the store fails and recovers. The SQL itself is exercised in tests/integration/live-store-pglite.test.ts.

const D = "basilbrass-fixture.dev";
const config: EventConfig = {
  eventId: "EV-77",
  eventName: "Fixture Dinner",
  venueCapacity: 4,
  hostEmail: `host@hosts.${D}`,
  reminderGapMinutes: 30,
  rsvpWindowMinutes: 120,
};
const guest = (n: number, name: string): GuestRecord => ({
  guestId: `G00${n}`,
  name,
  email: `${name.split(" ")[0].toLowerCase()}@guests.${D}`,
  vip: n === 3,
  rowNumber: n + 1,
});
const guests = [guest(1, "Asha Rao"), guest(2, "Bimal Sen"), guest(3, "Chitra Iyer")];
const state = () => activateEvent(config, guests, 1_700_000_000_000, "fixture");

const URL_OK = "https://abcdefghijklmnopqrst.supabase.co";
const KEY = "service-role-fixture-key-0123456789";
const SECRET = "fixture-inbound-secret-0123456789";

type Rpc = SupabaseRpc & { fn: ReturnType<typeof vi.fn> };
const asEnv = (o: Record<string, string>) => o as NodeJS.ProcessEnv;
function mockRpc(
  handler: (
    fn: string,
    args: Record<string, unknown>,
  ) => { data: unknown; error: { message: string; code?: string } | null } | Promise<never>,
): Rpc {
  const fn = vi.fn(async (name: string, args: Record<string, unknown> = {}) => handler(name, args));
  return { rpc: fn as unknown as SupabaseRpc["rpc"], fn };
}

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetRateLimits();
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

describe("event store: calls and mapping", () => {
  it("creates an event with its configuration and a roster of identities only, and never sends credentials as arguments", async () => {
    const rpc = mockRpc(() => ({ data: true, error: null }));
    expect(
      await new SupabaseLiveEventStore(rpc).create("EV-77", {
        state: state(),
        version: 1,
        processed: {},
      }),
    ).toBe(true);
    const [fn, args] = rpc.fn.mock.calls[0] as [string, Record<string, unknown>];
    expect(fn).toBe("bb_live_create_event");
    expect(args).toMatchObject({
      p_ref: "EV-77",
      p_name: "Fixture Dinner",
      p_host_email: config.hostEmail,
      p_capacity: 4,
      p_gap_minutes: 30,
      p_window_minutes: 120,
      p_activated_ms: 1_700_000_000_000,
      p_window_ends_ms: 1_700_000_000_000 + 120 * 60_000,
    });
    expect(args.p_guests).toEqual(
      guests.map((g) => ({
        guestId: g.guestId,
        name: g.name,
        email: g.email,
        vip: g.vip,
        rowNumber: g.rowNumber,
      })),
    );
    expect(JSON.stringify(args)).not.toMatch(/service_role|apikey|authorization/i);
  });

  it("maps get/update results, and treats anything unexpected as 'not found' / 'not applied'", async () => {
    const good = {
      version: 3,
      state: state(),
      processed: {
        "m-1": { at: 1, outcome: { ok: true, code: "x", message: "y" }, guestId: "G001" },
      },
    };
    expect(
      await new SupabaseLiveEventStore(mockRpc(() => ({ data: good, error: null }))).get("EV-77"),
    ).toEqual(good);
    expect(
      await new SupabaseLiveEventStore(
        mockRpc(() => ({ data: JSON.stringify(good), error: null })),
      ).get("EV-77"),
    ).toEqual(good);
    for (const data of [null, "not json {", { version: "3" }, [], 5])
      expect(
        await new SupabaseLiveEventStore(mockRpc(() => ({ data, error: null }))).get("EV-77"),
      ).toBeNull();
    const rec = { state: state(), version: 2, processed: {} };
    expect(
      await new SupabaseLiveEventStore(mockRpc(() => ({ data: true, error: null }))).update(
        "EV-77",
        rec,
        1,
      ),
    ).toBe(true);
    expect(
      await new SupabaseLiveEventStore(mockRpc(() => ({ data: false, error: null }))).update(
        "EV-77",
        rec,
        1,
      ),
    ).toBe(false);
    const rpc = mockRpc(() => ({ data: true, error: null }));
    await new SupabaseLiveEventStore(rpc).update("EV-77", rec, 1);
    expect(rpc.fn.mock.calls[0]).toEqual([
      "bb_live_commit_event",
      { p_ref: "EV-77", p_expected: 1, p_state: rec.state, p_processed: {} },
    ]);
  });

  it("a database error is an outage (503) that leaks nothing; a thrown error is the same; a reopen attempt is a rule violation", async () => {
    const secretish =
      "connection to https://abcdefghijklmnopqrst.supabase.co failed using key service-role-fixture-key-0123456789";
    const failing = new SupabaseLiveEventStore(
      mockRpc(() => ({ data: null, error: { message: secretish, code: "08006" } })),
    );
    const err = await failing.get("EV-77").catch((e) => e);
    expect(err).toBeInstanceOf(DatabaseUnavailableError);
    expect(String(err.message)).not.toMatch(/supabase\.co|service-role|connection to/);
    const thrown = new SupabaseLiveEventStore(
      mockRpc(() => Promise.reject(new Error(secretish)) as never),
    );
    const err2 = await thrown.get("EV-77").catch((e) => e);
    expect(err2).toBeInstanceOf(DatabaseUnavailableError);
    expect(String(err2.message)).not.toMatch(/supabase\.co|service-role/);
    const reopen = new SupabaseLiveEventStore(
      mockRpc(() => ({ data: null, error: { message: "EVENT_REOPEN_FORBIDDEN", code: "P0001" } })),
    );
    await expect(
      reopen.update("EV-77", { state: state(), version: 3, processed: {} }, 2),
    ).rejects.toBeInstanceOf(LiveStoreRuleError);
  });
});

describe("delivery store: calls and mapping", () => {
  const rec = {
    key: "EV-77:1",
    eventId: "EV-77",
    messageId: 1,
    guestId: "G001",
    kind: "invitation" as const,
    to: guests[0].email,
    subject: "s",
    body: "b",
    state: "queued" as const,
    attempts: 0,
    dueAt: 1000.6,
    createdAt: 1,
    updatedAt: 2.4,
  };

  it("sends whole-millisecond timestamps and the original key, and reports a refused write as false", async () => {
    const rpc = mockRpc(() => ({ data: false, error: null }));
    const store = new SupabaseDeliveryStore(rpc);
    expect(await store.put({ ...rec, state: "sending", attempts: 1 })).toBe(false);
    const sent = (rpc.fn.mock.calls[0] as [string, { p: typeof rec }])[1].p;
    expect(sent).toMatchObject({ key: "EV-77:1", attempts: 1, dueAt: 1001, updatedAt: 2 });
    expect(await store.insertIfAbsent(rec)).toBe(false);
    expect(await store.insertManyIfAbsent([])).toBe(0);
    expect(rpc.fn).toHaveBeenCalledTimes(2); // an empty batch makes no call
  });

  it("reads records back, ignoring rows it cannot understand", async () => {
    const wire = { ...rec, dueAt: 1001, lastError: null, providerMessageId: "re_1" };
    const store = (data: unknown) =>
      new SupabaseDeliveryStore(mockRpc(() => ({ data, error: null })));
    expect(await store(wire).get("EV-77:1")).toMatchObject({
      key: "EV-77:1",
      providerMessageId: "re_1",
      lastError: undefined,
    });
    expect(await store([wire, { nope: 1 }, null]).listDue(1, 5)).toHaveLength(1);
    expect(await store("[]").list("EV-77")).toEqual([]);
    expect(await store("garbage").list("EV-77")).toEqual([]);
  });
});

describe("choosing the store (and cold starts)", () => {
  it("is in memory by default and never builds a Supabase client", () => {
    const make = vi.fn();
    expect(liveStores(asEnv({}), make).events).toBeInstanceOf(InMemoryLiveEventStore);
    expect(
      liveStores(
        asEnv({ LIVE_STORE: "memory", SUPABASE_URL: URL_OK, SUPABASE_SERVICE_ROLE_KEY: KEY }),
        make,
      ).events,
    ).toBeInstanceOf(InMemoryLiveEventStore);
    expect(make).not.toHaveBeenCalled();
  });

  it.each([
    ["no URL and no key", {}],
    ["no key", { SUPABASE_URL: URL_OK }],
    ["a short key", { SUPABASE_URL: URL_OK, SUPABASE_SERVICE_ROLE_KEY: "short" }],
    [
      "a URL that is not a Supabase project",
      { SUPABASE_URL: "https://evil.example.com", SUPABASE_SERVICE_ROLE_KEY: KEY },
    ],
    [
      "an http URL",
      { SUPABASE_URL: "http://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: KEY },
    ],
    ["a URL with a path", { SUPABASE_URL: `${URL_OK}/rest/v1`, SUPABASE_SERVICE_ROLE_KEY: KEY }],
  ])("fails, and does not fall back to memory, with %s", (_n, env) => {
    const make = vi.fn();
    expect(() => liveStores(asEnv({ LIVE_STORE: "supabase", ...env }), make)).toThrow(
      DatabaseUnavailableError,
    );
    expect(make).not.toHaveBeenCalled();
  });

  it("builds a client only from a valid URL and key; each invocation builds its own and shares nothing but the database", async () => {
    const db = mockRpc((fn) => ({
      data: fn === "bb_live_get_event" ? { version: 4, state: state(), processed: {} } : true,
      error: null,
    }));
    const make = vi.fn(() => db);
    const env = { LIVE_STORE: "supabase", SUPABASE_URL: URL_OK, SUPABASE_SERVICE_ROLE_KEY: KEY };
    const first = liveStores(asEnv(env), make);
    const second = liveStores(asEnv(env), make); // a cold start in another instance
    expect(make).toHaveBeenCalledTimes(2);
    expect(make).toHaveBeenCalledWith(URL_OK, KEY);
    expect(first.events).not.toBe(second.events);
    expect((await second.events.get("EV-77"))?.version).toBe(4);
  });

  it("the routes answer 503 STORE_UNAVAILABLE when the store is selected but not configured, and leak nothing", async () => {
    vi.stubEnv("INBOUND_RSVP_SECRET", SECRET);
    vi.stubEnv("LIVE_ADMIN_SECRET", "fixture-admin-secret-9876543210");
    vi.stubEnv("LIVE_STORE", "supabase");
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const res = await inbound(
      new NextRequest("http://localhost/api/v1/integrations/inbound-rsvp", {
        method: "POST",
        headers: { authorization: `Bearer ${SECRET}`, "content-type": "application/json" },
        body: JSON.stringify({
          message_id: "m-1",
          event_id: "EV-77",
          from: guests[0].email,
          body: "Yes",
        }),
      }),
    );
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text).error.code).toBe("STORE_UNAVAILABLE");
    expect(text).not.toMatch(/SUPABASE|service_role|key/i);

    const form = new FormData();
    form.set("file", new File([new Uint8Array([1, 2, 3])], "bad.xlsx"));
    // a bad workbook is rejected before the store is touched; the store matters only once the workbook is valid
    const created = await createEvent(
      new NextRequest("http://localhost/api/v1/integrations/events", {
        method: "POST",
        headers: { authorization: "Bearer fixture-admin-secret-9876543210" },
        body: form,
      }),
    );
    expect(created.status).toBe(422);
  });
});

describe("the service when the store fails and recovers", () => {
  /** A store that fails on demand and otherwise behaves like memory. */
  class FlakyEvents implements LiveEventStore {
    inner = new InMemoryLiveEventStore();
    failNext = 0;
    private maybeFail() {
      if (this.failNext > 0) {
        this.failNext -= 1;
        throw new DatabaseUnavailableError("event store unreachable");
      }
    }
    async list(limit: number) {
      this.maybeFail();
      return this.inner.list(limit);
    }
    async get(id: string) {
      this.maybeFail();
      return this.inner.get(id);
    }
    async create(id: string, r: Parameters<LiveEventStore["create"]>[1]) {
      this.maybeFail();
      return this.inner.create(id, r);
    }
    async update(id: string, r: Parameters<LiveEventStore["update"]>[1], v: number) {
      this.maybeFail();
      return this.inner.update(id, r, v);
    }
  }
  const make = (events: LiveEventStore): LiveDeps => ({
    events,
    deliveries: new InMemoryDeliveryStore(),
    ops: new InMemoryLiveOpsStore(),
    email: createEmailService({}, () => {
      throw new Error("no client in simulated mode");
    }),
    interpret: async (m) => fallbackResult(m, "fixture reader"),
    now: () => 1_700_000_000_000,
  });

  it("an outage changes nothing, and the same reply succeeds once the store is back", async () => {
    const events = new FlakyEvents();
    const deps = make(events);
    await activateLiveEvent(deps, { config, guests, source: "fixture" });
    const payload = {
      message_id: "<m-1@mail>",
      event_id: "EV-77",
      from: guests[0].email,
      body: "Yes",
    };
    events.failNext = 1;
    await expect(handleInboundRsvp(deps, payload)).rejects.toBeInstanceOf(DatabaseUnavailableError);
    const untouched = await getLiveEvent(deps, "EV-77");
    expect(untouched.ok && untouched.data.state.guests[0].status).toBe("INVITED");
    const ok = await handleInboundRsvp(deps, payload);
    expect(ok).toMatchObject({ ok: true, data: { duplicate: false, guest_status: "CONFIRMED" } });
    expect(await handleInboundRsvp(deps, payload)).toMatchObject({
      ok: true,
      data: { duplicate: true },
    });
  });

  it("a stale write is retried against the fresh event, and gives up with 409 only after repeated conflicts", async () => {
    const events = new FlakyEvents();
    const deps = make(events);
    await activateLiveEvent(deps, { config, guests, source: "fixture" });
    const realUpdate = events.update.bind(events);
    let conflicts = 1;
    events.update = async (id, r, v) => (conflicts-- > 0 ? false : realUpdate(id, r, v));
    expect(
      await handleInboundRsvp(deps, {
        message_id: "m-1",
        event_id: "EV-77",
        from: guests[0].email,
        body: "Yes",
      }),
    ).toMatchObject({ ok: true });
    events.update = async () => false; // never wins
    expect(
      await handleInboundRsvp(deps, {
        message_id: "m-2",
        event_id: "EV-77",
        from: guests[1].email,
        body: "Yes",
      }),
    ).toMatchObject({ ok: false, status: 409, code: "CONFLICT" });
  });

  it("a scheduler beat during an outage fails cleanly and the next one works", async () => {
    const events = new FlakyEvents();
    const deps = make(events);
    await activateLiveEvent(deps, { config, guests, source: "fixture" });
    events.failNext = 1;
    await expect(tickLiveEvent(deps, "EV-77")).rejects.toBeInstanceOf(DatabaseUnavailableError);
    expect(await tickLiveEvent(deps, "EV-77")).toMatchObject({ ok: true });
  });
});

describe("the runtime module's seams", () => {
  const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

  it("describes the store configuration as booleans and never returns the credential", () => {
    expect(describeLiveStore(env({}))).toEqual({
      selected: false,
      urlOk: false,
      keyPresent: false,
    });
    const ok = describeLiveStore(
      env({ LIVE_STORE: "supabase", [LIVE_STORE_ENV.url]: URL_OK, [LIVE_STORE_ENV.key]: KEY }),
    );
    expect(ok).toEqual({ selected: true, urlOk: true, keyPresent: true });
    expect(JSON.stringify(ok)).not.toContain(KEY);
    expect(
      describeLiveStore(
        env({
          LIVE_STORE: "supabase",
          [LIVE_STORE_ENV.url]: "https://evil.example.com",
          [LIVE_STORE_ENV.key]: "short",
        }),
      ),
    ).toEqual({ selected: true, urlOk: false, keyPresent: false });
  });

  it("builds the client through the replaceable factory, and restores the real one when cleared", () => {
    const made = vi.fn(() => mockRpc(() => ({ data: true, error: null })));
    setLiveClientFactory(made);
    try {
      liveStores(
        env({ LIVE_STORE: "supabase", [LIVE_STORE_ENV.url]: URL_OK, [LIVE_STORE_ENV.key]: KEY }),
      );
      expect(made).toHaveBeenCalledWith(URL_OK, KEY);
    } finally {
      setLiveClientFactory(null);
    }
  });
});
