import {
  activateEvent,
  closeEvent,
  currentAllocation,
  processReply,
  sendReminders,
} from "@/lib/rsvp/engine";
import { fallbackResult } from "@/lib/rsvp/fallback";
import type { EventConfig, EventState, GuestRecord } from "@/lib/rsvp/types";
import type { Assertion, Comparison, Metric, RunResult, Scenario, TestCase } from "./types";

const FIRST = [
  "Aarav",
  "Meera",
  "Rohan",
  "Isha",
  "Kabir",
  "Naina",
  "Vivaan",
  "Anika",
  "Arjun",
  "Diya",
];

export function syntheticGuests(n: number, vipEvery: number): GuestRecord[] {
  return Array.from({ length: n }, (_, i) => ({
    guestId: `G${String(i + 1).padStart(4, "0")}`,
    name: `${FIRST[i % FIRST.length]} Test${i + 1}`,
    email: `guest${i + 1}@example.com`,
    vip: vipEvery > 0 && (i + 1) % vipEvery === 0,
    rowNumber: i + 2,
  }));
}

const BASE_TIME = 1_800_000_000_000;

export interface Execution {
  state: EventState;
  guests: GuestRecord[];
}

/** Runs a scenario against the real engine with the deterministic reader and a fixed clock. Pure apart from the engine itself. */
export async function execute(s: Scenario): Promise<Execution> {
  const guests = syntheticGuests(s.guests, s.vipEvery);
  const config: EventConfig = {
    eventId: "EVAL",
    eventName: "Evaluation scenario",
    venueCapacity: s.capacity,
    hostEmail: "host@example.com",
    reminderGapMinutes: 30,
    rsvpWindowMinutes: 120,
  };
  let t = BASE_TIME;
  let state = activateEvent(config, guests, t, "Evaluation scenario");
  for (const step of s.steps) {
    t += 1000;
    if (step.type === "reply" || step.type === "stranger") {
      const from = step.type === "reply" ? guests[step.guest - 1].email : step.from;
      const r = await processReply(
        state,
        {
          from,
          body: step.text,
          guestId: step.type === "reply" ? guests[step.guest - 1].guestId : undefined,
        },
        async (m) => fallbackResult(m),
        t,
      );
      state = r.state;
    } else if (step.type === "remind") {
      t += step.afterMinutes * 60_000;
      state = sendReminders(state, t).state;
    } else {
      state = closeEvent(state, t).state;
    }
  }
  return { state, guests };
}

export function measure(state: EventState, guests: GuestRecord[], a: Assertion): string | number {
  const alloc = currentAllocation(state);
  const idx = (a.guest ?? 1) - 1;
  const g = guests[idx]
    ? state.guests.find((x) => x.guest.guestId === guests[idx].guestId)
    : undefined;
  const outbound = (id?: string) =>
    state.messages.filter((m) => m.direction === "outbound" && (id ? m.guestId === id : true));
  const metrics: Record<Metric, () => string | number> = {
    allocated_headcount: () => alloc.allocatedHeadcount,
    remaining_capacity: () => alloc.remainingCapacity,
    confirmed_parties: () => state.guests.filter((x) => x.status === "CONFIRMED").length,
    waitlisted_parties: () => alloc.rows.filter((r) => r.outcome === "WAITLISTED").length,
    declined_guests: () => state.guests.filter((x) => x.status === "DECLINED").length,
    opted_out_guests: () => state.guests.filter((x) => x.status === "OPTED_OUT").length,
    escalations: () => state.guests.filter((x) => x.escalated).length,
    rejected_replies: () => state.messages.filter((m) => m.kind === "rejected_reply").length,
    reminders_total: () => state.messages.filter((m) => m.kind === "reminder").length,
    guest_status: () => g?.status ?? "NOT_FOUND",
    guest_seat: () =>
      alloc.rows.find((r) => r.guestId === g?.guest.guestId)?.outcome ?? "NOT_FOUND",
    reminders_to_guest: () =>
      outbound(g?.guest.guestId).filter((m) => m.kind === "reminder").length,
    emails_to_guest: () => outbound(g?.guest.guestId).length,
  };
  return metrics[a.metric]();
}

export function evaluate(observed: string | number, a: Assertion): boolean {
  const want =
    typeof observed === "number" ? Number(a.value) : String(a.value).trim().toUpperCase();
  const got = typeof observed === "number" ? observed : String(observed).toUpperCase();
  if (typeof want === "number" && Number.isNaN(want)) return false;
  switch (a.operator) {
    case "equals":
      return got === want;
    case "not_equals":
      return got !== want;
    case "at_most":
      return typeof got === "number" && typeof want === "number" && got <= want;
    case "at_least":
      return typeof got === "number" && typeof want === "number" && got >= want;
  }
}

export async function runCase(tc: TestCase, now: () => number = Date.now): Promise<RunResult> {
  const t0 = typeof performance !== "undefined" ? performance.now() : now();
  const base = {
    id: `run-${now()}-${Math.floor(Math.random() * 1e6)}`,
    caseId: tc.id,
    at: now(),
    environment: "sandbox" as const,
    reader: "deterministic-fallback" as const,
  };
  try {
    const { state, guests } = await execute(tc.scenario);
    const observed = measure(state, guests, tc.assertion);
    const alloc = currentAllocation(state);
    return {
      ...base,
      durationMs:
        Math.round(((typeof performance !== "undefined" ? performance.now() : now()) - t0) * 100) /
        100,
      observed,
      passed: evaluate(observed, tc.assertion),
      summary: {
        headcount: alloc.allocatedHeadcount,
        capacity: alloc.capacity,
        waitlisted: alloc.rows.filter((r) => r.outcome === "WAITLISTED").length,
        messages: state.messages.length,
        rejected: state.messages.filter((m) => m.kind === "rejected_reply").length,
      },
    };
  } catch (e) {
    return {
      ...base,
      durationMs: 0,
      observed: null,
      passed: false,
      error: e instanceof Error ? e.message.slice(0, 200) : "The scenario could not run.",
      summary: {
        headcount: 0,
        capacity: tc.scenario.capacity,
        waitlisted: 0,
        messages: 0,
        rejected: 0,
      },
    };
  }
}

/** Compares the latest run of a case with its baseline: the previous run, or a pinned run, depending on the case. */
export function compare(tc: TestCase, runs: RunResult[]): Comparison {
  const mine = runs.filter((r) => r.caseId === tc.id).sort((a, b) => a.at - b.at);
  const latest = mine.at(-1);
  if (tc.baseline === "none" || !latest) return { kind: "none" };
  const base =
    tc.baseline === "pinned"
      ? mine.find((r) => r.id === tc.pinnedRunId)
      : mine.length > 1
        ? mine.at(-2)
        : undefined;
  if (!base || base.id === latest.id) return { kind: "no_baseline" };
  if (base.passed && !latest.passed)
    return { kind: "regressed", baselineId: base.id, was: base.observed };
  if (!base.passed && latest.passed)
    return { kind: "fixed", baselineId: base.id, was: base.observed };
  if (base.observed !== latest.observed)
    return { kind: "changed", baselineId: base.id, was: base.observed };
  return { kind: "unchanged", baselineId: base.id };
}

export function describeAssertion(a: Assertion): string {
  const label: Record<Metric, string> = {
    allocated_headcount: "Allocated headcount",
    remaining_capacity: "Remaining capacity",
    confirmed_parties: "Confirmed parties",
    waitlisted_parties: "Waitlisted parties",
    declined_guests: "Declined guests",
    opted_out_guests: "Opted-out guests",
    escalations: "Escalations to the host",
    rejected_replies: "Rejected replies",
    reminders_total: "Reminders sent",
    guest_status: "Guest status",
    guest_seat: "Guest seat outcome",
    reminders_to_guest: "Reminders to guest",
    emails_to_guest: "Emails to guest",
  };
  const op = {
    equals: "equals",
    not_equals: "does not equal",
    at_most: "is at most",
    at_least: "is at least",
  }[a.operator];
  const guest =
    a.metric.includes("guest") && !a.metric.endsWith("guests") && a.guest ? ` #${a.guest}` : "";
  return `${label[a.metric]}${guest} ${op} ${a.value}`;
}

export const GUEST_METRICS: Metric[] = [
  "guest_status",
  "guest_seat",
  "reminders_to_guest",
  "emails_to_guest",
];
