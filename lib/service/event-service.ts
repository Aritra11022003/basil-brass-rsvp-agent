// The event service: applies the pure RSVP engine to the event held in a repository and records an activity trace for every operation.
// It owns no storage and does no I/O of its own except through the injected repository and interpreter, so the same service runs against
// the browser adapter today and a database adapter later. It never sends email: "communications" are the engine's simulated outbox.

import {
  activateEvent,
  closeEvent,
  currentAllocation,
  messageKindLabel,
  processReply,
  sendReminders,
} from "@/lib/rsvp/engine";
import { decide } from "@/lib/rsvp/interpretation";
import type {
  ActionOutcome,
  EventConfig,
  EventState,
  GuestRecord,
  InterpretationResult,
} from "@/lib/rsvp/types";
import type {
  ActivityKind,
  ActivityRecord,
  ActivityStep,
  EventRepository,
  EventSnapshot,
  GuestSummary,
} from "./types";

export type Interpret = (message: string) => Promise<InterpretationResult>;

export interface ServiceResult {
  snapshot: EventSnapshot | null;
  outcome: ActionOutcome;
  activity: ActivityRecord | null;
}

export interface EventServiceOptions {
  repository: EventRepository;
  interpret: Interpret;
  /** Real clock, injectable for tests. */
  now?: () => number;
  /** High-resolution timer in milliseconds, injectable for tests. */
  timer?: () => number;
}

const MAX_BODY = 2000;
const round = (n: number) => Math.round(n * 100) / 100;

function summarise(state: EventState, guestId: string | null): GuestSummary | null {
  if (!guestId) return null;
  const g = state.guests.find((x) => x.guest.guestId === guestId);
  if (!g) return null;
  const seat = currentAllocation(state).rows.find((r) => r.guestId === guestId)?.outcome ?? null;
  return { status: g.status, plusOnes: g.plusOnes, seat };
}

export class EventService {
  private readonly repo: EventRepository;
  private readonly interpret: Interpret;
  private readonly now: () => number;
  private readonly timer: () => number;
  private seq = 0;

  constructor(options: EventServiceOptions) {
    this.repo = options.repository;
    this.interpret = options.interpret;
    this.now = options.now ?? (() => Date.now());
    this.timer =
      options.timer ??
      (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  }

  getSnapshot() {
    return this.repo.load();
  }
  listActivity(limit?: number) {
    return this.repo.listActivity(limit);
  }

  /** Simulated "now": the real clock plus the stored offset. */
  clock(snapshot: EventSnapshot | null) {
    return this.now() + (snapshot?.clockOffsetMs ?? 0);
  }

  async activate(
    config: EventConfig,
    guests: GuestRecord[],
    source: string,
  ): Promise<ServiceResult> {
    const t0 = this.timer();
    const at = this.now();
    const state = activateEvent(config, guests, at, source);
    const snapshot = { state, clockOffsetMs: 0 };
    await this.repo.clear();
    await this.repo.save(snapshot);
    const outcome: ActionOutcome = {
      ok: true,
      code: "activated",
      message: `Event activated. ${state.guests.length} simulated invitation(s) were written to the communication history. No email was sent.`,
    };
    const activity = await this.record({
      kind: "activation",
      title: `Activated ${config.eventName}`,
      before: null,
      after: state,
      guestId: null,
      message: null,
      interpretation: null,
      outcome,
      t0,
      at,
      stepsFor: (b) => [
        b.step("request", "Workbook accepted", "ok", `${guests.length} guests validated`, 0),
        b.step(
          "rules",
          "Business rules",
          "ok",
          "All guests start as invited; nobody holds a seat yet",
          0,
        ),
        b.step(
          "communication",
          "Invitations",
          "ok",
          `${state.messages.length} simulated invitation(s) prepared`,
          0,
        ),
        b.step("final", "Final state", "ok", `Event ${config.eventId} is active`, 0),
      ],
    });
    return { snapshot, outcome, activity };
  }

  async reply(input: { from: string; body: string; guestId?: string }): Promise<ServiceResult> {
    const snapshot = await this.repo.load();
    if (!snapshot) return { snapshot: null, outcome: noEvent(), activity: null };
    const before = snapshot.state;
    const at = this.clock(snapshot);
    const t0 = this.timer();
    let interp: InterpretationResult | null = null;
    let interpStart = 0;
    let interpMs = 0;
    const result = await processReply(
      before,
      input,
      async (m) => {
        interpStart = this.timer() - t0;
        const s = this.timer();
        const r = await this.interpret(m);
        interpMs = this.timer() - s;
        interp = r;
        return r;
      },
      at,
    );
    const after = result.state;
    const next = { state: after, clockOffsetMs: snapshot.clockOffsetMs };
    if (after !== before) await this.repo.save(next);

    const touched =
      after.guests.find((g, i) => g.replyCount !== before.guests[i]?.replyCount)?.guest.guestId ??
      input.guestId ??
      null;
    const decision = interp ? decide((interp as InterpretationResult).interpretation) : null;
    const kind: ActivityKind = interp || result.outcome.ok ? "reply" : "rejected_reply";
    const guestName = touched
      ? (after.guests.find((g) => g.guest.guestId === touched)?.guest.name ?? null)
      : null;
    const activity = await this.record({
      kind,
      title: kind === "rejected_reply" ? "Rejected reply" : `Reply from ${guestName ?? "guest"}`,
      before,
      after,
      guestId: touched,
      message: { from: input.from.slice(0, 200), body: input.body.slice(0, MAX_BODY) },
      interpretation: interp,
      outcome: result.outcome,
      t0,
      at,
      stepsFor: (b) => {
        const rejected = !touched && !result.outcome.ok;
        const steps: ActivityStep[] = [
          b.step(
            "received",
            "Message received",
            "ok",
            `${input.body.length} characters from ${input.from.slice(0, 80) || "(no address)"}`,
            0,
          ),
          b.step(
            "sender",
            "Sender and event check",
            rejected ? "error" : "ok",
            rejected
              ? result.outcome.message
              : `Matched an invited guest of ${before.config.eventId}`,
            0,
          ),
        ];
        const i = interp as InterpretationResult | null;
        if (i) {
          const low =
            i.interpretation.contradictory ||
            ["maybe", "conditional", "unclear"].includes(i.interpretation.attendance.value);
          steps.push(
            b.step(
              "interpretation",
              `Interpretation (${i.provider === "gemini" ? "Gemini" : "deterministic reader"})`,
              low ? "warn" : "ok",
              `Attendance “${i.interpretation.attendance.value}”, confidence ${i.interpretation.attendance.confidence.toFixed(2)}`,
              interpMs,
              interpStart,
            ),
          );
        } else {
          steps.push(
            b.step("interpretation", "Interpretation", "skipped", skippedReason(result.outcome), 0),
          );
        }
        steps.push(
          b.step(
            "rules",
            "Business rules",
            !decision ? "skipped" : decision.needsClarification ? "warn" : "ok",
            decision
              ? `${decision.optOut ? "Opt-out requested. " : ""}Attendance ${decision.attendance}${decision.plusOnesAccepted !== null ? `, plus-ones ${decision.plusOnesAccepted}` : decision.plusOneAmbiguous ? ", plus-ones unclear" : ""}${decision.needsClarification ? "; one clarification needed" : ""}`
              : "No rules applied",
            0,
          ),
          b.step(
            "allocation",
            "Seat allocation",
            "ok",
            `Headcount ${b.headcountBefore} to ${b.headcountAfter} of ${b.capacity}${
              touched
                ? `; this guest: ${summarise(after, touched)?.seat?.toLowerCase() ?? "n/a"}`
                : ""
            }`,
            0,
          ),
          b.step(
            "communication",
            "Communication",
            b.communications.length ? "ok" : "skipped",
            b.communications.length
              ? b.communications.map((c) => messageKindLabel(c.kind)).join(", ") +
                  " (simulated, nothing sent)"
              : "No outbound message needed",
            0,
          ),
          b.step(
            "final",
            "Final state",
            result.outcome.ok ? "ok" : "error",
            touched
              ? `${summarise(after, touched)?.status ?? ""}. ${result.outcome.message}`
              : result.outcome.message,
            0,
          ),
        );
        return steps;
      },
    });
    return { snapshot: next, outcome: result.outcome, activity };
  }

  async reminders(): Promise<ServiceResult> {
    const snapshot = await this.repo.load();
    if (!snapshot) return { snapshot: null, outcome: noEvent(), activity: null };
    const t0 = this.timer();
    const at = this.clock(snapshot);
    const r = sendReminders(snapshot.state, at);
    const next = { state: r.state, clockOffsetMs: snapshot.clockOffsetMs };
    await this.repo.save(next);
    const activity = await this.record({
      kind: "reminders",
      title: `Reminders: ${r.sent} prepared`,
      before: snapshot.state,
      after: r.state,
      guestId: null,
      message: null,
      interpretation: null,
      outcome: r.outcome,
      t0,
      at,
      stepsFor: (b) => [
        b.step("request", "Reminder run requested", "ok", "Operator action", 0),
        b.step(
          "rules",
          "Business rules",
          "ok",
          "Only guests with no reply, never opted out, at most 2 each, none after the window closes",
          0,
        ),
        b.step(
          "communication",
          "Communication",
          r.sent ? "ok" : "skipped",
          `${r.sent} simulated reminder(s)`,
          0,
        ),
        b.step("final", "Final state", r.outcome.ok ? "ok" : "warn", r.outcome.message, 0),
      ],
    });
    return { snapshot: next, outcome: r.outcome, activity };
  }

  async advanceClock(minutes: number): Promise<ServiceResult> {
    const snapshot = await this.repo.load();
    if (!snapshot) return { snapshot: null, outcome: noEvent(), activity: null };
    const next = { ...snapshot, clockOffsetMs: snapshot.clockOffsetMs + minutes * 60_000 };
    await this.repo.save(next);
    return {
      snapshot: next,
      outcome: {
        ok: true,
        code: "time_advanced",
        message: `Simulated clock moved forward ${minutes} minute(s). Real time is unchanged.`,
      },
      activity: null,
    };
  }

  async jumpToWindowEnd(): Promise<ServiceResult> {
    const snapshot = await this.repo.load();
    if (!snapshot) return { snapshot: null, outcome: noEvent(), activity: null };
    const delta = snapshot.state.windowEndsAt + 60_000 - this.clock(snapshot);
    const next = {
      ...snapshot,
      clockOffsetMs: snapshot.clockOffsetMs + Math.max(0, delta),
    };
    await this.repo.save(next);
    return {
      snapshot: next,
      outcome: {
        ok: true,
        code: "time_advanced",
        message:
          "Simulated clock moved to just after the RSVP window. The window closes now, which closes the event.",
      },
      activity: null,
    };
  }

  /** Closes the event. `auto` marks the closure that happens by itself when the window passes. */
  async close(auto = false): Promise<ServiceResult> {
    const snapshot = await this.repo.load();
    if (!snapshot) return { snapshot: null, outcome: noEvent(), activity: null };
    const t0 = this.timer();
    const at = this.clock(snapshot);
    const r = closeEvent(snapshot.state, at);
    const next = { state: r.state, clockOffsetMs: snapshot.clockOffsetMs };
    if (r.state !== snapshot.state) await this.repo.save(next);
    const already = r.state === snapshot.state;
    const activity = already
      ? null
      : await this.record({
          kind: auto ? "auto_close" : "close",
          title: auto ? "Window closed: event closed automatically" : "Event closed",
          before: snapshot.state,
          after: r.state,
          guestId: null,
          message: null,
          interpretation: null,
          outcome: r.outcome,
          t0,
          at,
          stepsFor: (b) => [
            b.step(
              "request",
              auto ? "RSVP window passed" : "Close requested",
              "ok",
              auto ? "Closed by the simulated clock" : "Operator action",
              0,
            ),
            b.step(
              "rules",
              "Business rules",
              "ok",
              "Final allocation, waitlist, VIP escalation, unresolved cases",
              0,
            ),
            b.step(
              "allocation",
              "Seat allocation",
              "ok",
              `Final headcount ${b.headcountAfter} of ${b.capacity}`,
              0,
            ),
            b.step(
              "communication",
              "Communication",
              "ok",
              `${b.communications.map((c) => messageKindLabel(c.kind)).join(", ") || "none"} (simulated)`,
              0,
            ),
            b.step("final", "Final state", "ok", "Event closed; report frozen", 0),
          ],
        });
    return { snapshot: next, outcome: r.outcome, activity };
  }

  /** Closes the event when the simulated window has passed. Returns null when nothing was due. */
  async closeIfDue(): Promise<ServiceResult | null> {
    const snapshot = await this.repo.load();
    if (!snapshot || snapshot.state.closed) return null;
    if (this.clock(snapshot) < snapshot.state.windowEndsAt) return null;
    return this.close(true);
  }

  async reset() {
    await this.repo.clear();
  }

  // ---- trace building -----------------------------------------------------------------------------------------------------

  private async record(p: {
    kind: ActivityKind;
    title: string;
    before: EventState | null;
    after: EventState;
    guestId: string | null;
    message: ActivityRecord["message"];
    interpretation: InterpretationResult | null;
    outcome: ActionOutcome;
    t0: number;
    at: number;
    stepsFor: (b: {
      step: (
        id: string,
        label: string,
        status: ActivityStep["status"],
        detail: string,
        durationMs: number,
        startMs?: number,
      ) => ActivityStep;
      headcountBefore: number;
      headcountAfter: number;
      capacity: number;
      communications: ActivityRecord["communications"];
    }) => ActivityStep[];
  }): Promise<ActivityRecord> {
    const totalMs = round(this.timer() - p.t0);
    const headcountBefore = p.before ? currentAllocation(p.before).allocatedHeadcount : 0;
    const headcountAfter = currentAllocation(p.after).allocatedHeadcount;
    const communications = p.after.messages
      .slice(p.before ? p.before.messages.length : 0)
      .filter((m) => m.direction === "outbound")
      .map((m) => ({ kind: m.kind, address: m.address, subject: m.subject }));
    let cursor = 0;
    const step = (
      id: string,
      label: string,
      status: ActivityStep["status"],
      detail: string,
      durationMs: number,
      startMs?: number,
    ): ActivityStep => {
      const start = startMs ?? cursor;
      const dur = round(durationMs);
      cursor = Math.max(cursor, start + dur);
      return { id, label, status, detail, startMs: round(start), durationMs: dur };
    };
    const steps = p.stepsFor({
      step,
      headcountBefore,
      headcountAfter,
      capacity: p.after.config.venueCapacity,
      communications,
    });
    const guestName = p.guestId
      ? (p.after.guests.find((g) => g.guest.guestId === p.guestId)?.guest.name ?? null)
      : null;
    this.seq += 1;
    const record: ActivityRecord = {
      id: `act-${p.at}-${this.seq}-${Math.floor(Math.random() * 1e6)}`,
      at: p.at,
      kind: p.kind,
      title: p.title,
      eventId: p.after.config.eventId,
      guestId: p.guestId,
      guestName,
      message: p.message,
      interpretation: p.interpretation,
      decision: null,
      outcome: p.outcome,
      before: p.before ? summarise(p.before, p.guestId) : null,
      after: summarise(p.after, p.guestId),
      headcountBefore,
      headcountAfter,
      capacity: p.after.config.venueCapacity,
      communications,
      steps,
      totalMs: Math.max(totalMs, round(cursor)),
      environment: "simulation",
    };
    if (p.interpretation) record.decision = decide(p.interpretation.interpretation);
    await this.repo.appendActivity(record);
    return record;
  }
}

function noEvent(): ActionOutcome {
  return { ok: false, code: "no_event", message: "No event is loaded. Import a workbook first." };
}

function skippedReason(o: ActionOutcome): string {
  switch (o.code) {
    case "event_closed":
      return "Skipped: the event is closed";
    case "unknown_guest":
    case "ambiguous_sender":
      return "Skipped: sender not recognised, so no AI call was made";
    case "empty_reply":
    case "reply_too_long":
      return "Skipped: message not acceptable";
    default:
      return `Skipped: ${o.message}`;
  }
}
