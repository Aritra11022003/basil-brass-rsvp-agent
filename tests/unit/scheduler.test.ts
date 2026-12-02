import { describe, expect, it } from "vitest";
import { activateEvent } from "@/lib/rsvp/engine";
import type { EventConfig, GuestRecord } from "@/lib/rsvp/types";
import { enqueueOutbound, InMemoryDeliveryStore } from "@/lib/email/outbox";
import { closeKey, planJobs, remindKey } from "@/lib/scheduler/plan";
import { LEASE_MS, MAX_JOB_ATTEMPTS, runDueJobs } from "@/lib/scheduler/runner";
import { InMemoryAuditLog, InMemoryJobStore } from "@/lib/scheduler/stores";
import { formatInZone, isValidTimeZone, offsetMinutes } from "@/lib/scheduler/timezone";
import { InMemoryEventRepository } from "@/lib/service/memory-repository";
import type { EventRepository, EventSnapshot } from "@/lib/service/types";

// Server-side scheduler core: planning, idempotent jobs, leases and crash recovery, retries, duplicate-notification protection, audit, time zones.
// Everything runs against in-memory stores and a fake clock. No timers, no network, no database.

const MIN = 60_000;
const T0 = Date.UTC(2026, 10, 29, 9, 0, 0);
const config: EventConfig = {
  eventId: "EV-S",
  eventName: "Sched",
  venueCapacity: 4,
  hostEmail: "host@example.com",
  reminderGapMinutes: 30,
  rsvpWindowMinutes: 120,
};
const guests: GuestRecord[] = [1, 2, 3].map((n) => ({
  guestId: `G${n}`,
  name: `Guest ${n}`,
  email: `g${n}@example.com`,
  vip: n === 3,
  rowNumber: n + 1,
}));

async function setup() {
  const events = new InMemoryEventRepository();
  const state = activateEvent(config, guests, T0, "t");
  await events.save({ state, clockOffsetMs: 0 });
  const jobs = new InMemoryJobStore();
  for (const j of planJobs(state, T0)) await jobs.insertIfAbsent(j);
  return { events, jobs, audit: new InMemoryAuditLog(), state };
}
const tick = (
  s: Awaited<ReturnType<typeof setup>>,
  now: number,
  extra: Partial<Parameters<typeof runDueJobs>[0]> = {},
) => runDueJobs({ jobs: s.jobs, events: s.events, audit: s.audit, now, random: () => 1, ...extra });
const count = async (s: Awaited<ReturnType<typeof setup>>, kind: string) =>
  (await s.events.load())!.state.messages.filter((m) => m.kind === kind).length;

describe("planning", () => {
  it("plans the first reminder one gap after activation and the closure at the window end, with stable keys", () => {
    const state = activateEvent(config, guests, T0, "t");
    const jobs = planJobs(state, T0);
    expect(jobs.map((j) => j.key)).toEqual([remindKey("EV-S", 1), closeKey("EV-S")]);
    expect(jobs[0].runAt).toBe(T0 + 30 * MIN);
    expect(jobs[1].runAt).toBe(T0 + 120 * MIN);
    expect(planJobs(state, T0 + 999).map((j) => j.key)).toEqual(jobs.map((j) => j.key));
  });
  it("plans no reminder when the gap reaches past the window, and nothing for a closed event", () => {
    const short = activateEvent({ ...config, reminderGapMinutes: 200 }, guests, T0, "t");
    expect(planJobs(short, T0).map((j) => j.kind)).toEqual(["close"]);
  });
  it("planning twice inserts each job once", async () => {
    const s = await setup();
    const state = (await s.events.load())!.state;
    for (const j of planJobs(state, T0)) expect(await s.jobs.insertIfAbsent(j)).toBe(false);
    expect(await s.jobs.list("EV-S")).toHaveLength(2);
  });
});

describe("running", () => {
  it("does nothing before a job is due", async () => {
    const s = await setup();
    expect((await tick(s, T0 + 29 * MIN)).claimed).toBe(0);
  });
  it("sends the first reminder when due, exactly once, even if the tick runs again", async () => {
    const s = await setup();
    const a = await tick(s, T0 + 30 * MIN);
    expect(a.done).toBe(1);
    expect(await count(s, "reminder")).toBe(3);
    const b = await tick(s, T0 + 30 * MIN + 1000);
    expect(b.claimed).toBe(0);
    expect(await count(s, "reminder")).toBe(3);
  });
  it("schedules each later reminder relative to when the previous one actually ran, so a late tick cannot skip one", async () => {
    const s = await setup();
    await tick(s, T0 + 30 * MIN + 7_000); // seven seconds late
    const next = await s.jobs.get(remindKey("EV-S", 2));
    expect(next?.runAt).toBe(T0 + 60 * MIN + 7_000);
    await tick(s, T0 + 60 * MIN + 7_000);
    expect(await count(s, "reminder")).toBe(6); // two reminders to each of three guests
    expect(await s.jobs.get(remindKey("EV-S", 3))).toBeNull(); // never a third
  });
  it("closes the event at the window end and a repeated tick changes nothing", async () => {
    const s = await setup();
    await tick(s, T0 + 30 * MIN);
    await tick(s, T0 + 60 * MIN);
    const r = await tick(s, T0 + 120 * MIN);
    expect(r.done).toBeGreaterThan(0);
    const snap = (await s.events.load())!;
    expect(snap.state.closed).toBe(true);
    expect(await count(s, "final_headcount")).toBe(1);
    expect(await count(s, "host_notification")).toBe(1); // silent VIP escalated once
    await tick(s, T0 + 130 * MIN);
    expect(await count(s, "final_headcount")).toBe(1);
    expect(await count(s, "host_notification")).toBe(1);
    const report = JSON.stringify(snap.state.report);
    await tick(s, T0 + 500 * MIN);
    expect(JSON.stringify((await s.events.load())!.state.report)).toBe(report);
  });
  it("a closed event gets no further reminders even if a reminder job is still pending", async () => {
    const s = await setup();
    await tick(s, T0 + 120 * MIN); // the reminder and the closure are both overdue
    const snap = (await s.events.load())!;
    expect(snap.state.closed).toBe(true);
    expect(
      snap.state.messages
        .filter((m) => m.kind === "reminder")
        .every((m) => m.at <= snap.state.closedAt!),
    ).toBe(true);
  });
});

describe("crash recovery and retries", () => {
  it("a worker that dies mid-job leaves a lease that expires; the job is then run again with no duplicate effect", async () => {
    const s = await setup();
    const claimed = await s.jobs.claimDue(T0 + 30 * MIN, LEASE_MS, 5); // claimed, then the worker "crashes"
    expect(claimed).toHaveLength(1);
    expect((await tick(s, T0 + 31 * MIN)).claimed).toBe(0); // lease still held
    const r = await tick(s, T0 + 30 * MIN + LEASE_MS + 1);
    expect(r.done).toBe(1);
    expect(await count(s, "reminder")).toBe(3);
    expect((await s.jobs.get(remindKey("EV-S", 1)))?.attempts).toBe(2);
  });
  it("a crash AFTER the effect was saved but before the job was marked done does not duplicate notifications", async () => {
    const s = await setup();
    await tick(s, T0 + 30 * MIN);
    const done = (await s.jobs.get(remindKey("EV-S", 1)))!;
    await s.jobs.put({ ...done, state: "running", leaseUntil: T0 + 30 * MIN + LEASE_MS }); // as if the final write was lost
    await tick(s, T0 + 30 * MIN + LEASE_MS + 5);
    expect(await count(s, "reminder")).toBe(3);
  });
  it("a failing handler is retried with backoff and finally marked failed, each step audited", async () => {
    const s = await setup();
    let calls = 0;
    const broken: EventRepository = {
      load: async () => {
        calls += 1;
        throw new Error("storage unavailable");
      },
      save: async () => undefined,
      clear: async () => undefined,
      appendActivity: async () => undefined,
      listActivity: async () => [],
    };
    let now = T0 + 120 * MIN;
    for (let i = 0; i < MAX_JOB_ATTEMPTS + 2; i += 1) {
      await tick(s, now, { events: broken });
      now += 3_600_000;
    }
    const close = (await s.jobs.get(closeKey("EV-S")))!;
    expect(close.state).toBe("failed");
    expect(close.attempts).toBe(MAX_JOB_ATTEMPTS);
    expect(close.lastError).toMatch(/storage unavailable/);
    expect(calls).toBeGreaterThanOrEqual(MAX_JOB_ATTEMPTS);
    const actions = (await s.audit.list("EV-S")).map((e) => e.action);
    expect(actions).toContain("job_retry");
    expect(actions).toContain("job_failed");
    // once the storage is back, nothing was damaged: a manual retry of the failed job is possible
    await s.jobs.put({ ...close, state: "pending", attempts: 0, runAt: now });
    await tick(s, now);
    expect((await s.events.load())!.state.closed).toBe(true);
  });
  it("a job for an event that is no longer present is skipped, not failed", async () => {
    const s = await setup();
    await s.events.clear();
    const r = await tick(s, T0 + 120 * MIN);
    expect(r.skipped).toBe(2);
    expect(r.failed).toBe(0);
  });
});

describe("audit log", () => {
  it("records every start, schedule and completion, and is append-only", async () => {
    const s = await setup();
    await tick(s, T0 + 30 * MIN);
    const entries = await s.audit.list("EV-S");
    expect(entries.map((e) => e.action)).toEqual(["job_started", "job_scheduled", "job_done"]);
    expect(entries.every((e) => e.actor === "scheduler" && e.eventId === "EV-S")).toBe(true);
    expect((s.audit as unknown as Record<string, unknown>).update).toBeUndefined();
    expect((s.audit as unknown as Record<string, unknown>).delete).toBeUndefined();
    const first = (await s.audit.list())[0];
    first.detail = "tampered";
    expect((await s.audit.list())[0].detail).not.toBe("tampered");
  });
});

describe("scheduler and email outbox together", () => {
  it("each reminder and the closure report become exactly one delivery record, however many ticks run", async () => {
    const s = await setup();
    const outbox = new InMemoryDeliveryStore();
    const onStateChanged = async (st: EventSnapshot["state"]) =>
      void (await enqueueOutbound(st, outbox, T0));
    await onStateChanged((await s.events.load())!.state);
    for (const t of [30, 30, 60, 60, 120, 120, 121])
      await tick(s, T0 + t * MIN, { onStateChanged });
    const rows = await outbox.list("EV-S");
    expect(rows.filter((r) => r.kind === "invitation")).toHaveLength(3);
    expect(rows.filter((r) => r.kind === "reminder")).toHaveLength(6);
    expect(rows.filter((r) => r.kind === "final_headcount")).toHaveLength(1);
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  });
});

describe("time zones", () => {
  it("validates zone names and formats an instant in a zone", () => {
    expect(isValidTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    expect(() => formatInZone(T0, "Mars/Olympus")).toThrow(RangeError);
    expect(formatInZone(T0, "Asia/Kolkata")).toMatch(/14:30/);
    expect(offsetMinutes(T0, "Asia/Kolkata")).toBe(330);
  });
  it("a two-hour RSVP window stays two hours across a daylight-saving change, while local wall time jumps", () => {
    const tz = "America/New_York";
    const start = Date.UTC(2027, 2, 14, 6, 30, 0); // 01:30 EST, the night clocks go forward at 02:00
    const state = activateEvent(config, guests, start, "t");
    expect(state.windowEndsAt - start).toBe(120 * MIN);
    expect(offsetMinutes(start, tz)).toBe(-300);
    expect(offsetMinutes(state.windowEndsAt, tz)).toBe(-240);
    expect(formatInZone(state.windowEndsAt, tz)).toMatch(/04:30/); // wall clock moved three hours, the window two
    const jobs = planJobs(state, start);
    expect(jobs[1].runAt).toBe(start + 120 * MIN);
  });
  it("the same instant is the same deadline for hosts in different zones", () => {
    const end = T0 + 120 * MIN;
    expect(offsetMinutes(end, "Asia/Kolkata") - offsetMinutes(end, "UTC")).toBe(330);
    expect(formatInZone(end, "UTC")).toMatch(/11:00/);
    expect(formatInZone(end, "Asia/Kolkata")).toMatch(/16:30/);
  });
});
