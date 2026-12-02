// Live event service: the server-side counterpart of the browser console, for events whose guests really are emailed. It adds NO business rule.
// Every decision comes from the existing engine (activateEvent, processReply, sendReminders, closeEvent, allocation); this module only
//   1. keeps the event on the server (behind LiveEventStore),
//   2. matches an inbound reply to its event and guest and protects against duplicates,
//   3. hands the engine's outbound messages to the delivery outbox, which sends them once through the configured provider.
// Dependencies are injected, so tests run with mocks and no network.

import { enqueueOutbound, processDue, optedOutGuestIds, type Verdict } from "@/lib/email/outbox";
import { bareAddress, isReservedAddress } from "@/lib/email/recipients";
import type { EmailService } from "@/lib/email/service";
import type { DeliveryRecord, DeliveryStore } from "@/lib/email/types";
import {
  activateEvent,
  closeEvent,
  currentAllocation,
  processReply,
  sendReminders,
} from "@/lib/rsvp/engine";
import type {
  ActionOutcome,
  EventConfig,
  EventState,
  GuestRecord,
  InterpretationResult,
  Message,
} from "@/lib/rsvp/types";
import { classifyInbound } from "./inbound-filter";
import type { InboundRsvp } from "./inbound-schema";
import {
  DEFAULT_SOFT_POLICY,
  type HeartbeatSummary,
  type LiveOpsStore,
  type ProviderEvent,
  type ProviderEventResult,
  type SoftBouncePolicy,
} from "./ops-store";
import type { InboundResult, LiveEventRecord, LiveEventStore } from "./event-store";

export interface LiveDeps {
  events: LiveEventStore;
  deliveries: DeliveryStore;
  email: EmailService;
  /** Suppression list, applied provider events and the scheduler heartbeat. Required: without it a bounced address could be emailed again. */
  ops: LiveOpsStore;
  interpret: (message: string) => Promise<InterpretationResult>;
  now: () => number;
  /** A dedicated monitored address for guests' replies. Set on guest-directed mail only. */
  replyTo?: string;
  /** Send one short thank-you to a guest whose reply put them in a seat. Default true. */
  acknowledge?: boolean;
}

export interface EmailSummary {
  kind: string;
  to: string;
  subject: string;
  guest_id: string | null;
  event_id: string;
  /** queued, sending, sent, simulated, failed or suppressed. "sent" means the provider accepted it; "simulated" means nothing left this system. */
  state: string;
  provider_message_id: string | null;
  attempts: number;
  last_error: string | null;
}

export type ServiceResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; code: string; message: string; details?: unknown };

const fail = (status: number, code: string, message: string, details?: unknown) => ({
  ok: false as const,
  status,
  code,
  message,
  details,
});

const MAX_CONFLICT_RETRIES = 3;

/** A delivery is suppressed at send time for a guest who has since declined or opted out. Host messages (no guest id) are never suppressed. */
function suppressor(state: EventState) {
  const out = optedOutGuestIds(state);
  const declined = new Set(
    state.guests.filter((g) => g.status === "DECLINED").map((g) => g.guest.guestId),
  );
  return (r: DeliveryRecord) =>
    r.guestId !== null && (out.has(r.guestId) || declined.has(r.guestId));
}

/** Queues deliveries for the messages after `afterMessageId` only, so a request costs one write per NEW message, not one per message ever sent. */
async function enqueueAfter(deps: LiveDeps, state: EventState, afterMessageId: number) {
  await enqueueOutbound(
    { ...state, messages: state.messages.filter((m) => m.id > afterMessageId) },
    deps.deliveries,
    deps.now(),
  );
}

/**
 * Repairs a crash between "event saved" and "deliveries queued": any outbound message without a delivery record is queued now. One read, then
 * writes only for what is missing. The scheduler beat runs this, so a message can be late but never lost.
 */
async function enqueueMissing(deps: LiveDeps, state: EventState) {
  const have = new Set((await deps.deliveries.list(state.config.eventId)).map((r) => r.messageId));
  await enqueueOutbound(
    { ...state, messages: state.messages.filter((m) => !have.has(m.id)) },
    deps.deliveries,
    deps.now(),
  );
}

/**
 * Headers on every message we send. Auto-Submitted (RFC 3834) tells compliant auto-responders not to answer; X-Auto-Response-Suppress does the same
 * for Exchange. Together they keep out-of-office replies from coming back to us.
 */
export const AUTOMATION_HEADERS = {
  "Auto-Submitted": "auto-generated",
  "X-Auto-Response-Suppress": "OOF, AutoReply, RN, NRN",
} as const;

/**
 * Sends what is due, once each. A message is withheld at SEND time (not when it was queued) if the guest has since declined or opted out, or if its
 * recipient is on the suppression list (a hard bounce, a complaint, a provider suppression, or a temporary soft-bounce suppression): nothing reaches a
 * suppressed address, for any kind of message, guest or host.
 */
async function deliver(
  deps: LiveDeps,
  state: EventState,
  opts: { deadline?: number; limit?: number } = {},
): Promise<{ truncated: boolean; attempted: number }> {
  const byState = suppressor(state);
  const checked = new Map<string, Verdict>();
  const out = await processDue(deps.deliveries, {
    provider: deps.email.provider,
    from: deps.email.from,
    now: deps.now(),
    ...(opts.limit ? { limit: opts.limit } : {}),
    ...(opts.deadline ? { deadline: opts.deadline } : {}),
    replyTo: deps.replyTo,
    headers: { ...AUTOMATION_HEADERS },
    suppressed: async (r) => {
      if (byState(r)) return true;
      const key = r.to.trim().toLowerCase();
      if (!checked.has(key)) {
        const hit = (await deps.ops.checkSuppressed([r.to], deps.now()))[0];
        // A permanent suppression is final. A temporary one (repeated soft bounces) only postpones the message until it expires.
        checked.set(
          key,
          !hit
            ? false
            : hit.untilMs !== null
              ? { deferUntil: hit.untilMs }
              : `address suppressed (${hit.kind.replace(/_/g, " ")})`,
        );
      }
      return checked.get(key) ?? false;
    },
  });
  return { truncated: out.truncated === true, attempted: out.attempted };
}

async function summarise(
  deps: LiveDeps,
  state: EventState,
  afterMessageId: number,
): Promise<EmailSummary[]> {
  const records = new Map(
    (await deps.deliveries.list(state.config.eventId)).map((r) => [r.messageId, r]),
  );
  return state.messages
    .filter((m) => m.direction === "outbound" && m.id > afterMessageId)
    .map((m) => {
      const r = records.get(m.id);
      return {
        kind: m.kind,
        to: m.address,
        subject: m.subject,
        guest_id: m.guestId,
        event_id: state.config.eventId,
        state: r?.state ?? "queued",
        provider_message_id: r?.providerMessageId ?? null,
        attempts: r?.attempts ?? 0,
        last_error: r?.lastError ?? null,
      };
    });
}

const emailMode = (deps: LiveDeps) => ({
  mode: deps.email.mode,
  degraded: deps.email.degraded,
  reasons: deps.email.reasons,
});

// ---- activation ----------------------------------------------------------------------------------------------------------

export async function activateLiveEvent(
  deps: LiveDeps,
  input: { config: EventConfig; guests: GuestRecord[]; source: string },
): Promise<
  ServiceResult<{
    event_id: string;
    invited: number;
    emails: EmailSummary[];
    email: ReturnType<typeof emailMode>;
  }>
> {
  if (await deps.events.get(input.config.eventId))
    return fail(
      409,
      "EVENT_EXISTS",
      `Event ${input.config.eventId} already exists. Nothing was sent.`,
    );
  if (deps.email.provider.live) {
    const bad = [input.config.hostEmail, ...input.guests.map((g) => g.email)].filter(
      isReservedAddress,
    );
    if (bad.length > 0)
      return fail(
        422,
        "RESERVED_RECIPIENTS",
        "Live sending is on, and the workbook contains placeholder or reserved addresses (for example example.com). Nothing was sent.",
        { count: bad.length },
      );
  }
  const state = activateEvent(input.config, input.guests, deps.now(), input.source);
  const created = await deps.events.create(input.config.eventId, {
    state,
    version: 1,
    processed: {},
  });
  if (!created) return fail(409, "EVENT_EXISTS", "The event already exists. Nothing was sent.");
  await enqueueAfter(deps, state, 0);
  await deliver(deps, state);
  return {
    ok: true,
    status: 201,
    data: {
      event_id: state.config.eventId,
      invited: state.guests.length,
      emails: await summarise(deps, state, 0),
      email: emailMode(deps),
    },
  };
}

// ---- inbound replies -------------------------------------------------------------------------------------------------------

export interface InboundData {
  event_id: string;
  guest_id: string | null;
  duplicate: boolean;
  outcome: { ok: boolean; code: string; message: string };
  guest_status: string | null;
  emails: EmailSummary[];
  email: ReturnType<typeof emailMode>;
  /** Present when the message was recognised as automatic and NOT applied to the event (nothing was sent). */
  ignored?: {
    kind: "auto_reply" | "bounce" | "possible_auto_reply";
    held: boolean;
    reasons: string[];
  };
}

function acknowledgement(
  state: EventState,
  guestIndex: number,
  partySize: number,
): Omit<Message, "id" | "at"> {
  const g = state.guests[guestIndex];
  const party =
    partySize > 1
      ? `a party of ${partySize} (you and ${partySize - 1} guest${partySize > 2 ? "s" : ""})`
      : "one seat";
  return {
    direction: "outbound",
    kind: "acknowledgement",
    guestId: g.guest.guestId,
    address: g.guest.email,
    subject: `[${state.config.eventId}] Thank you: ${state.config.eventName}`,
    body: `Dear ${g.guest.name}, thank you for your reply. We have you down for ${state.config.eventName}: ${party}. If anything changes, simply reply to this email.`,
  };
}

function withAck(state: EventState, at: number, guestIndex: number, partySize: number): EventState {
  const id = state.messageSeq + 1;
  return {
    ...state,
    messageSeq: id,
    messages: [...state.messages, { id, at, ...acknowledgement(state, guestIndex, partySize) }],
  };
}

export async function handleInboundRsvp(
  deps: LiveDeps,
  payload: InboundRsvp,
): Promise<ServiceResult<InboundData>> {
  for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt += 1) {
    const rec = await deps.events.get(payload.event_id);
    if (!rec) return fail(404, "EVENT_NOT_FOUND", `No live event ${payload.event_id}.`);
    const seen = rec.processed[payload.message_id];
    if (seen)
      return {
        ok: true,
        status: 200,
        data: {
          event_id: payload.event_id,
          guest_id: seen.guestId,
          duplicate: true,
          outcome: seen.outcome,
          guest_status: null,
          emails: [],
          email: emailMode(deps),
        },
      };

    const { state } = rec;
    // `from` may be a bare address or the raw header value ("Name <a@b.c>"): either way the guest is matched on the address alone.
    const wanted = payload.from
      ? (bareAddress(payload.from) ?? payload.from.trim().toLowerCase())
      : undefined;

    // Automatic messages (out-of-office, delivery notices, no-reply systems) never reach the engine, so they can never trigger a clarification email.
    if (!payload.treat_as_human) {
      const verdict = classifyInbound({
        from: payload.from,
        subject: payload.subject,
        body: payload.body,
        headers: payload.headers,
      });
      if (verdict.kind !== "human") {
        const held = verdict.kind === "possible_auto_reply";
        const known = state.guests.find(
          (g) =>
            (payload.guest_id && g.guest.guestId === payload.guest_id) ||
            (wanted && g.guest.email.trim().toLowerCase() === wanted),
        );
        const outcome = {
          ok: true,
          code: held
            ? "held_possible_auto_reply"
            : verdict.kind === "bounce"
              ? "ignored_delivery_notice"
              : "ignored_auto_reply",
          message: held
            ? "The message looks automatic (wording only), so it was held, not applied, and nothing was sent. Resubmit with treat_as_human=true after checking it."
            : "The message is an automatic reply or a delivery notice, so it was ignored and nothing was sent.",
        };
        const saved = await deps.events.update(
          payload.event_id,
          {
            state: rec.state,
            version: rec.version + 1,
            processed: {
              ...rec.processed,
              [payload.message_id]: {
                at: deps.now(),
                outcome,
                guestId: known?.guest.guestId ?? null,
              },
            },
          },
          rec.version,
        );
        if (!saved) continue;
        return {
          ok: true,
          status: 200,
          data: {
            event_id: payload.event_id,
            guest_id: known?.guest.guestId ?? null,
            duplicate: false,
            outcome,
            guest_status: null,
            emails: [],
            email: emailMode(deps),
            ignored: { kind: verdict.kind, held, reasons: verdict.reasons },
          },
        };
      }
    }

    const byId = payload.guest_id
      ? state.guests.findIndex((g) => g.guest.guestId === payload.guest_id)
      : -1;
    const byEmail = wanted
      ? state.guests.findIndex((g) => g.guest.email.trim().toLowerCase() === wanted)
      : -1;
    const idx = payload.guest_id ? byId : byEmail;
    if (idx < 0)
      return fail(
        422,
        "GUEST_NOT_FOUND",
        "No guest in this event matches that guest_id or sender address. The reply was not applied.",
      );
    if (payload.guest_id && wanted && state.guests[idx].guest.email.trim().toLowerCase() !== wanted)
      return fail(
        422,
        "GUEST_MISMATCH",
        "The sender address does not belong to the guest named by guest_id. The reply was not applied.",
      );

    const guest = state.guests[idx];
    const now = deps.now();
    const beforeRow = currentAllocation(state).rows.find((r) => r.guestId === guest.guest.guestId);
    const result = await processReply(
      state,
      { from: guest.guest.email, body: payload.body, guestId: guest.guest.guestId },
      deps.interpret,
      now,
    );
    let next = result.state;
    const outcome: ActionOutcome = result.outcome;

    if (outcome.ok && deps.acknowledge !== false) {
      const afterRow = currentAllocation(next).rows.find((r) => r.guestId === guest.guest.guestId);
      const nowSeated = afterRow?.outcome === "ALLOCATED";
      const changed =
        beforeRow?.outcome !== "ALLOCATED" || beforeRow.partySize !== afterRow?.partySize;
      if (nowSeated && changed && afterRow) next = withAck(next, now, idx, afterRow.partySize);
    }

    const processed: Record<string, InboundResult> = {
      ...rec.processed,
      [payload.message_id]: { at: now, outcome, guestId: guest.guest.guestId },
    };
    const saved = await deps.events.update(
      payload.event_id,
      { state: next, version: rec.version + 1, processed },
      rec.version,
    );
    if (!saved) continue; // another request changed the event first: start again from the fresh copy

    await enqueueAfter(deps, next, state.messageSeq);
    await deliver(deps, next);
    const emails = await summarise(deps, next, state.messageSeq);
    const status = outcome.ok ? 200 : outcome.code === "event_closed" ? 409 : 422;
    if (!outcome.ok)
      return fail(status, outcome.code.toUpperCase(), outcome.message, {
        guest_id: guest.guest.guestId,
      });
    return {
      ok: true,
      status: 200,
      data: {
        event_id: payload.event_id,
        guest_id: guest.guest.guestId,
        duplicate: false,
        outcome,
        guest_status: next.guests[idx].status,
        emails,
        email: emailMode(deps),
      },
    };
  }
  return fail(409, "CONFLICT", "The event was busy. Please send the reply again.");
}

// ---- reminders, closure, retries ---------------------------------------------------------------------------------------------

async function mutate(
  deps: LiveDeps,
  eventId: string,
  change: (state: EventState, now: number) => { state: EventState; extra: Record<string, unknown> },
  options: { reconcile?: boolean; deadline?: number } = {},
): Promise<
  ServiceResult<
    {
      event_id: string;
      closed: boolean;
      emails: EmailSummary[];
      email: ReturnType<typeof emailMode>;
    } & Record<string, unknown>
  >
> {
  for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt += 1) {
    const rec = await deps.events.get(eventId);
    if (!rec) return fail(404, "EVENT_NOT_FOUND", `No live event ${eventId}.`);
    const now = deps.now();
    const { state: next, extra } = change(rec.state, now);
    if (next !== rec.state) {
      const saved = await deps.events.update(
        eventId,
        { ...rec, state: next, version: rec.version + 1 },
        rec.version,
      );
      if (!saved) continue;
      await enqueueAfter(deps, next, rec.state.messageSeq);
    }
    if (options.reconcile) await enqueueMissing(deps, next);
    const sent = await deliver(deps, next, { deadline: options.deadline });
    return {
      ok: true,
      status: 200,
      data: {
        event_id: eventId,
        closed: next.closed,
        emails: await summarise(deps, next, rec.state.messageSeq),
        email: emailMode(deps),
        truncated: sent.truncated,
        attempted: sent.attempted,
        ...extra,
      },
    };
  }
  return fail(409, "CONFLICT", "The event was busy. Please try again.");
}

/** Sends the reminders that are due. The engine enforces the gap, the two-reminder limit, no reminders to guests who replied, declined or opted out. */
export const runReminders = (deps: LiveDeps, eventId: string) =>
  mutate(deps, eventId, (state, now) => {
    if (state.closed) return { state, extra: { sent: 0, note: "The event is closed." } };
    const r = sendReminders(state, now);
    return { state: r.state, extra: { sent: r.sent } };
  });

export const closeLiveEvent = (deps: LiveDeps, eventId: string) =>
  mutate(deps, eventId, (state, now) => {
    const r = closeEvent(state, now);
    return { state: r.state, extra: { outcome: r.outcome } };
  });

/** One scheduler beat: close when the window has ended, otherwise send due reminders; then (re)try any queued deliveries. */
export const tickLiveEvent = (deps: LiveDeps, eventId: string, opts: { deadline?: number } = {}) =>
  mutate(
    deps,
    eventId,
    (state, now) => {
      if (state.closed) return { state, extra: { action: "none" } };
      if (now >= state.windowEndsAt) {
        const r = closeEvent(state, now);
        return { state: r.state, extra: { action: "closed", outcome: r.outcome } };
      }
      const r = sendReminders(state, now);
      return { state: r.state, extra: { action: "reminders", sent: r.sent } };
    },
    { reconcile: true, deadline: opts.deadline },
  );

export interface TickAllResult {
  events: Array<{
    event_id: string;
    action: string;
    reminders_sent: number;
    attempted: number;
    error?: string;
  }>;
  totals: HeartbeatSummary;
  /** Events or sends were left for the next beat because the time budget ran out. */
  truncated: boolean;
}
const RECENTLY_CLOSED_MS = 7 * 86_400_000;

/**
 * One scheduler beat over every live event: active events first, then recently closed ones that may still have mail queued. A failure on one event is
 * recorded and does not stop the others. Always records a heartbeat, so the dashboard can tell a stopped scheduler from a quiet one.
 */
export async function tickAllLive(
  deps: LiveDeps,
  opts: { budgetMs: number; maxEvents?: number },
): Promise<TickAllResult> {
  const startedAt = Date.now();
  const deadline = startedAt + opts.budgetMs;
  const now = deps.now();
  const all = await deps.events.list(200);
  const eligible = [
    ...all.filter((e) => e.status === "active"),
    ...all.filter((e) => e.status === "closed" && (e.closedAt ?? 0) > now - RECENTLY_CLOSED_MS),
  ];
  const ordered = eligible.slice(0, opts.maxEvents ?? 25);
  const events: TickAllResult["events"] = [];
  const totals: HeartbeatSummary = {
    events: 0,
    reminders_sent: 0,
    closed: 0,
    deliveries_attempted: 0,
    truncated: eligible.length > ordered.length,
    duration_ms: 0,
  };
  for (const e of ordered) {
    if (Date.now() > deadline) {
      totals.truncated = true;
      break;
    }
    try {
      const r = await tickLiveEvent(deps, e.eventId, { deadline });
      if (!r.ok) {
        events.push({
          event_id: e.eventId,
          action: "error",
          reminders_sent: 0,
          attempted: 0,
          error: r.code,
        });
        continue;
      }
      const d = r.data as {
        action?: string;
        sent?: number;
        attempted?: number;
        truncated?: boolean;
      };
      totals.events += 1;
      totals.reminders_sent += d.sent ?? 0;
      totals.deliveries_attempted += d.attempted ?? 0;
      if (d.action === "closed") totals.closed += 1;
      if (d.truncated) totals.truncated = true;
      events.push({
        event_id: e.eventId,
        action: d.action ?? "none",
        reminders_sent: d.sent ?? 0,
        attempted: d.attempted ?? 0,
      });
    } catch (error) {
      if (error instanceof Error && error.name === "DatabaseUnavailableError") throw error;
      events.push({
        event_id: e.eventId,
        action: "error",
        reminders_sent: 0,
        attempted: 0,
        error: "exception",
      });
    }
  }
  totals.duration_ms = Date.now() - startedAt;
  await deps.ops.recordHeartbeat(deps.now(), totals);
  return { events, totals, truncated: totals.truncated };
}

export async function handleProviderEvent(
  deps: LiveDeps,
  event: ProviderEvent,
  policy: SoftBouncePolicy = DEFAULT_SOFT_POLICY,
): Promise<ProviderEventResult> {
  return deps.ops.applyProviderEvent(event, policy);
}

export async function getLiveEvent(
  deps: LiveDeps,
  eventId: string,
): Promise<
  ServiceResult<{
    state: EventState;
    version: number;
    deliveries: EmailSummary[];
    email: ReturnType<typeof emailMode>;
  }>
> {
  const rec: LiveEventRecord | null = await deps.events.get(eventId);
  if (!rec) return fail(404, "EVENT_NOT_FOUND", `No live event ${eventId}.`);
  const records = await deps.deliveries.list(eventId);
  return {
    ok: true,
    status: 200,
    data: {
      state: rec.state,
      version: rec.version,
      deliveries: records
        .sort((a, b) => a.messageId - b.messageId)
        .map((r) => ({
          kind: r.kind,
          to: r.to,
          subject: r.subject,
          guest_id: r.guestId,
          event_id: r.eventId,
          state: r.state,
          provider_message_id: r.providerMessageId ?? null,
          attempts: r.attempts,
          last_error: r.lastError ?? null,
        })),
      email: emailMode(deps),
    },
  };
}
