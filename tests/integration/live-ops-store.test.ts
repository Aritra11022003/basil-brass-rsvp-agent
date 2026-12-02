import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmailService } from "@/lib/email/service";
import type { ResendLike } from "@/lib/email/resend-sdk";
import {
  activateLiveEvent,
  closeLiveEvent,
  handleProviderEvent,
  tickAllLive,
  type LiveDeps,
} from "@/lib/integrations/live-service";
import {
  DEFAULT_SOFT_POLICY,
  InMemoryLiveOpsStore,
  type LiveOpsStore,
  type ProviderEvent,
} from "@/lib/integrations/ops-store";
import {
  SupabaseDeliveryStore,
  SupabaseLiveEventStore,
  SupabaseLiveOpsStore,
  type SupabaseRpc,
} from "@/lib/integrations/supabase-store";
import { fallbackResult } from "@/lib/rsvp/fallback";
import type { EventConfig, GuestRecord } from "@/lib/rsvp/types";

// The operational store (suppressions, provider events, heartbeat): ONE contract suite run against the in-memory store and against the real SQL (PGlite),
// so the two cannot drift; then the scheduler beat and the suppression list against the real SQL with a mocked Resend.

const MIGRATION = readFileSync(
  path.join(import.meta.dirname, "../../db/live/20261201000100_bb_live_integration.sql"),
  "utf8",
);
let db: PGlite;
const rpc: SupabaseRpc = {
  async rpc(fn, args = {}) {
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
      return { data: null, error: { message: err.message ?? "error", code: err.code } };
    }
  },
};
beforeAll(async () => {
  db = new PGlite();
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
  await db.exec(
    "truncate bb_live.events cascade; truncate bb_live.suppressions, bb_live.provider_events cascade; truncate bb_live.scheduler_heartbeat;",
  );
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

const T0 = 1_800_000_000_000;
const ev = (
  id: string,
  type: ProviderEvent["type"],
  addresses: string[],
  at = T0,
): ProviderEvent => ({ id, type, addresses, providerMessageId: "re_1", at, detail: type });

describe.each([
  ["in-memory", () => new InMemoryLiveOpsStore() as LiveOpsStore],
  ["SQL (PGlite)", () => new SupabaseLiveOpsStore(rpc) as LiveOpsStore],
])("ops store contract: %s", (_name, make) => {
  it("hard bounces and complaints are permanent, matched case-insensitively, ranked, and never downgraded", async () => {
    const s = make();
    expect(
      (
        await s.applyProviderEvent(
          ev("e1", "hard_bounce", ["Guest@Example-Guest.dev"]),
          DEFAULT_SOFT_POLICY,
        )
      ).results[0],
    ).toMatchObject({ action: "suppressed_permanent", kind: "hard_bounce" });
    expect(
      await s.checkSuppressed(["guest@example-guest.dev", "other@example-guest.dev"], T0),
    ).toEqual([
      expect.objectContaining({
        address: "guest@example-guest.dev",
        kind: "hard_bounce",
        untilMs: null,
      }),
    ]);
    await s.applyProviderEvent(
      ev("e2", "complaint", ["guest@example-guest.dev"]),
      DEFAULT_SOFT_POLICY,
    );
    await s.applyProviderEvent(
      ev("e3", "hard_bounce", ["guest@example-guest.dev"]),
      DEFAULT_SOFT_POLICY,
    );
    await s.applyProviderEvent(
      ev("e4", "suppressed", ["guest@example-guest.dev"]),
      DEFAULT_SOFT_POLICY,
    );
    expect(
      (await s.checkSuppressed(["guest@example-guest.dev"], T0 + 900 * 86_400_000))[0],
    ).toMatchObject({ kind: "complaint", untilMs: null });
  });

  it("applies a provider event once, however often it is delivered", async () => {
    const s = make();
    expect(
      (
        await s.applyProviderEvent(
          ev("same", "soft_bounce", ["a@example-guest.dev"]),
          DEFAULT_SOFT_POLICY,
        )
      ).duplicate,
    ).toBe(false);
    expect(
      (
        await s.applyProviderEvent(
          ev("same", "soft_bounce", ["a@example-guest.dev"]),
          DEFAULT_SOFT_POLICY,
        )
      ).duplicate,
    ).toBe(true);
    expect(
      (
        await s.applyProviderEvent(
          ev("next", "soft_bounce", ["a@example-guest.dev"], T0 + 1000),
          DEFAULT_SOFT_POLICY,
        )
      ).results[0],
    ).toMatchObject({ action: "soft_strike", strikes: 2 });
  });

  it("soft bounces: strikes are per address and per window; the limit suppresses temporarily; it expires; a permanent record is never softened", async () => {
    const s = make();
    const soft = (id: string, at: number, a = "soft@example-guest.dev") =>
      s.applyProviderEvent(ev(id, "soft_bounce", [a], at), DEFAULT_SOFT_POLICY);
    const HOUR = 3_600_000;
    expect((await soft("s1", T0)).results[0].strikes).toBe(1);
    expect((await soft("s2", T0 + HOUR)).results[0].strikes).toBe(2);
    expect((await soft("x1", T0 + HOUR, "someone-else@example-guest.dev")).results[0].strikes).toBe(
      1,
    );
    expect(await s.checkSuppressed(["soft@example-guest.dev"], T0 + HOUR)).toEqual([]);
    expect((await soft("s3", T0 + 2 * HOUR)).results[0]).toMatchObject({
      action: "suppressed_temporary",
      kind: "soft_bounce_limit",
      strikes: 3,
    });
    const live = await s.checkSuppressed(["soft@example-guest.dev"], T0 + 3 * HOUR);
    expect(live[0]).toMatchObject({
      kind: "soft_bounce_limit",
      untilMs: T0 + 2 * HOUR + DEFAULT_SOFT_POLICY.suppressMs,
    });
    expect(
      await s.checkSuppressed(
        ["soft@example-guest.dev"],
        T0 + 2 * HOUR + DEFAULT_SOFT_POLICY.suppressMs + 1,
      ),
    ).toEqual([]);
    // strikes older than the window stop counting
    expect((await soft("s4", T0 + 20 * 86_400_000)).results[0].strikes).toBe(1);
    // a permanent suppression is never made temporary by a later soft bounce
    await s.applyProviderEvent(
      ev("h", "hard_bounce", ["soft@example-guest.dev"], T0 + 21 * 86_400_000),
      DEFAULT_SOFT_POLICY,
    );
    await soft("s5", T0 + 21 * 86_400_000 + 1000);
    await soft("s6", T0 + 21 * 86_400_000 + 2000);
    await soft("s7", T0 + 21 * 86_400_000 + 3000);
    expect(
      (await s.checkSuppressed(["soft@example-guest.dev"], T0 + 900 * 86_400_000))[0],
    ).toMatchObject({ kind: "hard_bounce", untilMs: null });
  });

  it("notes and out-of-range addresses change nothing; the policy is applied as given", async () => {
    const s = make();
    await s.applyProviderEvent(ev("n1", "note", ["note@example-guest.dev"]), DEFAULT_SOFT_POLICY);
    await s.applyProviderEvent(
      ev("n2", "hard_bounce", ["x", "y".repeat(300)]),
      DEFAULT_SOFT_POLICY,
    );
    expect(await s.checkSuppressed(["note@example-guest.dev", "x"], T0)).toEqual([]);
    const strict = { limit: 1, windowMs: 1000, suppressMs: 5000 };
    expect(
      (await s.applyProviderEvent(ev("p1", "soft_bounce", ["one@example-guest.dev"], T0), strict))
        .results[0].action,
    ).toBe("suppressed_temporary");
  });

  it("records the scheduler heartbeat in place: one row, the latest wins", async () => {
    const s = make();
    expect(await s.lastHeartbeat()).toBeNull();
    const sum = {
      events: 1,
      reminders_sent: 2,
      closed: 0,
      deliveries_attempted: 3,
      truncated: false,
      duration_ms: 40,
    };
    await s.recordHeartbeat(T0, sum);
    await s.recordHeartbeat(T0 + 60_000, { ...sum, events: 2, truncated: true });
    expect(await s.lastHeartbeat()).toEqual({
      at: T0 + 60_000,
      summary: { ...sum, events: 2, truncated: true },
    });
  });
});

describe("on the real SQL, end to end", () => {
  const D = "basilbrass-fixture.dev";
  const config = (id: string, windowMinutes = 120): EventConfig => ({
    eventId: id,
    eventName: "Fixture Dinner",
    venueCapacity: 4,
    hostEmail: `host@hosts.${D}`,
    reminderGapMinutes: 30,
    rsvpWindowMinutes: windowMinutes,
  });
  const guests: GuestRecord[] = ["Asha Rao", "Bimal Sen", "Chitra Iyer"].map((n, i) => ({
    guestId: `G00${i + 1}`,
    name: n,
    email: `${n.split(" ")[0].toLowerCase()}@guests.${D}`,
    vip: i === 2,
    rowNumber: i + 2,
  }));
  function setup() {
    const sent: Array<{ to: string; subject: string; key?: string }> = [];
    const client: ResendLike = {
      emails: {
        send: vi.fn(async (p, o) => {
          await new Promise((r) => setTimeout(r, 1));
          sent.push({ to: p.to[0], subject: p.subject, key: o?.idempotencyKey });
          return { data: { id: `re_${sent.length}` }, error: null };
        }),
      },
    };
    const clock = { t: T0 };
    const instance = (): LiveDeps => ({
      events: new SupabaseLiveEventStore(rpc),
      deliveries: new SupabaseDeliveryStore(rpc),
      ops: new SupabaseLiveOpsStore(rpc),
      email: createEmailService(
        {
          EMAIL_SEND_MODE: "live",
          RESEND_API_KEY: "re_fixture_key_0123456789",
          RESEND_FROM_EMAIL: `Basil & Brass <events@sender.${D}>`,
          EMAIL_ALLOWLIST: "*",
        },
        () => client,
      ),
      interpret: async (m) => fallbackResult(m, "fixture reader"),
      now: () => clock.t,
    });
    return { sent, clock, instance };
  }

  it("three overlapping scheduler beats send every reminder once and close the event once; each beat leaves a heartbeat", async () => {
    const { sent, clock, instance } = setup();
    await activateLiveEvent(instance(), { config: config("EV-77", 90), guests, source: "fixture" });
    sent.length = 0;
    clock.t += 31 * 60_000;
    await Promise.all([1, 2, 3].map(() => tickAllLive(instance(), { budgetMs: 20_000 })));
    expect(sent.filter((s) => s.subject.includes("Reminder"))).toHaveLength(3);
    expect(new Set(sent.map((s) => s.key)).size).toBe(sent.length);
    clock.t += 100 * 60_000;
    await Promise.all([1, 2, 3].map(() => tickAllLive(instance(), { budgetMs: 20_000 })));
    expect(
      (
        await db.query<{ n: number }>(
          "select count(*)::int n from bb_live.audit_log where action = 'event_closed'",
        )
      ).rows[0].n,
    ).toBe(1);
    expect(sent.filter((s) => s.subject === "[EV-77] Final headcount")).toHaveLength(1);
    expect(await new SupabaseLiveOpsStore(rpc).lastHeartbeat()).toMatchObject({
      at: clock.t,
      summary: { truncated: false },
    });
  }, 120_000);

  it("a bounce recorded through one invocation suppresses mail from another invocation, in a different event", async () => {
    const { sent, clock, instance } = setup();
    await handleProviderEvent(instance(), ev("b1", "hard_bounce", [guests[1].email.toUpperCase()]));
    await activateLiveEvent(instance(), { config: config("EV-A"), guests, source: "fixture" });
    expect(sent.map((s) => s.to).sort()).toEqual([guests[0].email, guests[2].email].sort());
    const rows = await new SupabaseDeliveryStore(rpc).list("EV-A");
    expect(rows.find((r) => r.to === guests[1].email)).toMatchObject({
      state: "suppressed",
      lastError: "address suppressed (hard bounce)",
    });
    clock.t += 5_000;
    await closeLiveEvent(instance(), "EV-A");
    expect(sent.some((s) => s.to === guests[1].email)).toBe(false);
  }, 60_000);

  it("a temporary suppression defers the message in the database and releases it once, after expiry", async () => {
    const { sent, clock, instance } = setup();
    const soft = (n: number, at: number) =>
      handleProviderEvent(instance(), ev(`soft-${n}`, "soft_bounce", [guests[0].email], at));
    await soft(1, T0 - 3000);
    await soft(2, T0 - 2000);
    await soft(3, T0 - 1000);
    await activateLiveEvent(instance(), {
      config: config("EV-D", 10_000),
      guests: [guests[0]],
      source: "fixture",
    });
    expect(sent).toHaveLength(0);
    const [row] = await new SupabaseDeliveryStore(rpc).list("EV-D");
    expect(row).toMatchObject({
      state: "queued",
      lastError: "deferred: recipient is temporarily suppressed",
    });
    expect(row.dueAt).toBe(T0 - 1000 + DEFAULT_SOFT_POLICY.suppressMs);
    clock.t = row.dueAt + 1000;
    await tickAllLive(instance(), { budgetMs: 20_000 });
    await tickAllLive(instance(), { budgetMs: 20_000 });
    expect(sent.filter((s) => s.subject.includes("invited"))).toHaveLength(1);
  }, 60_000);
});
