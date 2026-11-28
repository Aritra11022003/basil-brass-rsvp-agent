// The event workflow engine: activation, simulated invitations, reply processing, reminders, escalation and closure.
// Pure and immutable: every function returns a new EventState and never mutates its input. Time is passed in, never read.
// No email is ever sent: every "message" is an entry in the simulated communication history.

import { allocate } from "./allocation";
import { decide } from "./interpretation";
import { buildReport } from "./report";
import {
  MS_PER_MINUTE,
  canContact,
  canSendClarification,
  isWindowOpen,
  nextStatus,
  partySize,
  reminderEligible,
  vipNeedsEscalation,
} from "./rules";
import type {
  ActionOutcome,
  AllocationResult,
  DietaryItem,
  EventConfig,
  EventState,
  GuestRecord,
  GuestState,
  InterpretationResult,
  Message,
  MessageKind,
  ReplyDecision,
} from "./types";
import { MAX_MESSAGE_LENGTH } from "./interpretation";

const ok = (code: string, message: string): ActionOutcome => ({ ok: true, code, message });
const bad = (code: string, message: string): ActionOutcome => ({ ok: false, code, message });

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

function newGuestState(guest: GuestRecord, at: number): GuestState {
  return {
    guest,
    status: "INVITED",
    plusOnes: 0,
    plusOneUnresolved: false,
    dietary: [],
    unverifiedNotes: [],
    confirmedSeq: null,
    replyCount: 0,
    lastReplyBody: null,
    clarificationsSent: 0,
    remindersSent: 0,
    lastContactAt: at,
    escalated: false,
    escalationReason: null,
    lateReply: false,
    lastProvider: null,
  };
}

function withMessage(state: EventState, at: number, m: Omit<Message, "id" | "at">): EventState {
  const id = state.messageSeq + 1;
  return { ...state, messageSeq: id, messages: [...state.messages, { id, at, ...m }] };
}

function replaceGuest(state: EventState, index: number, g: GuestState): EventState {
  const guests = state.guests.slice();
  guests[index] = g;
  return { ...state, guests };
}

/** Activates an event from a validated roster and "sends" one simulated invitation per guest. */
export function activateEvent(
  config: EventConfig,
  guests: GuestRecord[],
  at: number,
  source: string,
): EventState {
  let state: EventState = {
    version: 1,
    config,
    guests: guests.map((g) => newGuestState(g, at)),
    messages: [],
    now: at,
    activatedAt: at,
    windowEndsAt: at + config.rsvpWindowMinutes * MS_PER_MINUTE,
    closed: false,
    closedAt: null,
    report: null,
    confirmSeq: 0,
    messageSeq: 0,
    source,
  };
  for (const g of state.guests) {
    state = withMessage(state, at, {
      direction: "outbound",
      kind: "invitation",
      guestId: g.guest.guestId,
      address: g.guest.email,
      subject: `You are invited: ${config.eventName}`,
      body:
        `Dear ${g.guest.name}, you are invited to ${config.eventName}. Please reply to this email to say whether you can attend, ` +
        `how many additional guests (if any) will join you, and any dietary requirements or allergies. ` +
        `Please reply within ${config.rsvpWindowMinutes} minutes. To stop receiving emails, reply and ask to opt out.`,
    });
  }
  return state;
}

export function currentAllocation(state: EventState): AllocationResult {
  return allocate(state.guests, state.config.venueCapacity);
}

// ---- replies ----------------------------------------------------------------------------------------------------------

export interface ReplyInput {
  /** Sender address as typed or selected. */
  from: string;
  body: string;
  /** Optional explicit guest id, to disambiguate shared addresses. */
  guestId?: string;
}

type Resolution =
  { kind: "ok"; index: number } | { kind: "reject"; code: string; message: string; log: boolean };

/** Cheap checks done before any interpreter (and so before any AI call). */
export function resolveReply(state: EventState, input: ReplyInput): Resolution {
  if (state.closed)
    return {
      kind: "reject",
      code: "event_closed",
      message: "The event is closed. Reset the event to start again.",
      log: false,
    };
  const body = input.body ?? "";
  if (body.trim().length === 0)
    return {
      kind: "reject",
      code: "empty_reply",
      message: "The reply is empty. Type a message to simulate a guest reply.",
      log: false,
    };
  if (body.length > MAX_MESSAGE_LENGTH)
    return {
      kind: "reject",
      code: "reply_too_long",
      message: `The reply is longer than ${MAX_MESSAGE_LENGTH} characters.`,
      log: false,
    };
  const from = norm(input.from ?? "");
  let matches = state.guests
    .map((g, i) => ({ g, i }))
    .filter(({ g }) =>
      input.guestId ? g.guest.guestId === input.guestId : norm(g.guest.email) === from,
    );
  if (input.guestId && from) matches = matches.filter(({ g }) => norm(g.guest.email) === from);
  if (matches.length === 0)
    return {
      kind: "reject",
      code: "unknown_guest",
      message: `No guest in this event has the address "${(input.from ?? "").slice(0, 80)}". The reply was recorded as rejected and nothing changed.`,
      log: true,
    };
  if (matches.length > 1)
    return {
      kind: "reject",
      code: "ambiguous_sender",
      message: `More than one guest shares the address "${input.from.slice(0, 80)}". Choose the guest by id so the reply is not applied to the wrong person.`,
      log: true,
    };
  return { kind: "ok", index: matches[0].i };
}

function mergeDietary(existing: DietaryItem[], added: DietaryItem[]): DietaryItem[] {
  const seen = new Set(existing.map((d) => `${d.kind}:${d.requirement.toLowerCase()}`));
  const out = existing.slice();
  for (const d of added) {
    const key = `${d.kind}:${d.requirement.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(d);
    }
  }
  return out;
}

function hostNotification(
  state: EventState,
  at: number,
  g: GuestState,
  reason: string,
): EventState {
  return withMessage(state, at, {
    direction: "outbound",
    kind: "host_notification",
    guestId: g.guest.guestId,
    address: state.config.hostEmail,
    subject: `Needs your attention: VIP ${g.guest.name}`,
    body: `VIP guest ${g.guest.name} (${g.guest.guestId}) needs a decision: ${reason}.`,
  });
}

function clarificationText(state: EventState, d: ReplyDecision): string {
  const parts: string[] = [];
  if (d.clarificationTopics.includes("attendance"))
    parts.push(
      `Could you please confirm with a clear yes or no whether you will attend ${state.config.eventName}?`,
    );
  if (d.clarificationTopics.includes("plus_ones"))
    parts.push("How many additional guests, if any, will join you? Please reply with a number.");
  return parts.join(" ");
}

export interface ProcessResult {
  state: EventState;
  outcome: ActionOutcome;
}

/**
 * Processes one simulated reply. `interpret` is called at most once and only when the reply is acceptable, so no AI call
 * is made for empty, unknown-guest, duplicate, late, closed or opted-out cases.
 */
export async function processReply(
  state: EventState,
  input: ReplyInput,
  interpret: (message: string) => Promise<InterpretationResult>,
  at: number,
): Promise<ProcessResult> {
  const resolved = resolveReply(state, input);
  if (resolved.kind === "reject") {
    const next = resolved.log
      ? withMessage({ ...state, now: at }, at, {
          direction: "inbound",
          kind: "rejected_reply",
          guestId: null,
          address: (input.from ?? "").slice(0, 200),
          subject: "Rejected reply",
          body: input.body.slice(0, MAX_MESSAGE_LENGTH),
          note: resolved.message,
        })
      : state;
    return { state: next, outcome: bad(resolved.code, resolved.message) };
  }

  const index = resolved.index;
  const g = state.guests[index];
  const body = input.body.trim();
  const inbound: Omit<Message, "id" | "at"> = {
    direction: "inbound",
    kind: "reply",
    guestId: g.guest.guestId,
    address: g.guest.email,
    subject: `Re: ${state.config.eventName}`,
    body,
  };

  // Opted-out guests are never contacted again, and a later reply cannot undo that.
  if (g.status === "OPTED_OUT") {
    const next = withMessage({ ...state, now: at }, at, {
      ...inbound,
      note: "guest has opted out: recorded only, no action and no reply sent",
    });
    return {
      state: replaceGuest(next, index, { ...g, replyCount: g.replyCount + 1 }),
      outcome: ok(
        "opted_out_ignored",
        `${g.guest.name} has opted out. The reply was recorded but nothing was changed or sent.`,
      ),
    };
  }

  // Duplicate of the previous reply: idempotent.
  if (g.lastReplyBody !== null && norm(g.lastReplyBody) === norm(body)) {
    const next = withMessage({ ...state, now: at }, at, {
      ...inbound,
      note: "duplicate of the previous reply, no change",
    });
    return {
      state: replaceGuest(next, index, { ...g, replyCount: g.replyCount + 1 }),
      outcome: ok("duplicate_reply", "This is the same reply as before. Nothing changed."),
    };
  }

  // Late: after the RSVP window. Recorded and flagged, never applied silently.
  if (!isWindowOpen(at, state.windowEndsAt)) {
    let next = withMessage({ ...state, now: at }, at, {
      ...inbound,
      note: "received after the RSVP window closed: recorded, not applied",
    });
    next = replaceGuest(next, index, {
      ...g,
      replyCount: g.replyCount + 1,
      lastReplyBody: body,
      lateReply: true,
    });
    return {
      state: next,
      outcome: ok(
        "late_reply",
        `${g.guest.name} replied after the RSVP window closed. It is recorded and listed as an unresolved case for the host; the RSVP was not changed.`,
      ),
    };
  }

  const result = await interpret(body);
  const decision = decide(result.interpretation);
  let next: EventState = withMessage({ ...state, now: at }, at, {
    ...inbound,
    provider: result.provider,
  });

  if (decision.optOut) {
    next = replaceGuest(next, index, {
      ...g,
      status: "OPTED_OUT",
      plusOnes: 0,
      plusOneUnresolved: false,
      confirmedSeq: null,
      replyCount: g.replyCount + 1,
      lastReplyBody: body,
      escalated: false,
      lastProvider: result.provider,
    });
    return {
      state: next,
      outcome: ok(
        "opted_out",
        `${g.guest.name} opted out (evidence: "${decision.optOutEvidence}"). No further messages will be sent to this guest and they use no seats.`,
      ),
    };
  }

  const status = nextStatus(g.status, decision);
  let confirmedSeq = g.confirmedSeq;
  let confirmSeq = next.confirmSeq;
  if (status === "CONFIRMED") {
    if (g.status !== "CONFIRMED" || confirmedSeq === null) {
      confirmSeq += 1;
      confirmedSeq = confirmSeq;
    }
  } else confirmedSeq = null;

  let plusOnes = g.plusOnes;
  let plusOneUnresolved = g.plusOneUnresolved;
  if (status === "CONFIRMED") {
    if (decision.plusOnesAccepted !== null) {
      plusOnes = decision.plusOnesAccepted;
      plusOneUnresolved = false;
    } else if (decision.plusOneAmbiguous) plusOneUnresolved = true;
  } else {
    plusOnes = 0;
    plusOneUnresolved = false;
  }

  const unverifiedNotes = g.unverifiedNotes.slice();
  for (const d of decision.dietaryUnverified)
    unverifiedNotes.push(
      `${d.requirement} (low confidence ${d.confidence.toFixed(2)}, evidence: "${d.evidence}")`,
    );

  let updated: GuestState = {
    ...g,
    status,
    plusOnes,
    plusOneUnresolved,
    dietary: mergeDietary(g.dietary, decision.dietaryAccepted),
    unverifiedNotes,
    confirmedSeq,
    replyCount: g.replyCount + 1,
    lastReplyBody: body,
    lastProvider: result.provider,
  };
  next = { ...next, confirmSeq };

  let outcomeMessage: string;
  if (decision.needsClarification) {
    if (canSendClarification(updated)) {
      updated = {
        ...updated,
        clarificationsSent: updated.clarificationsSent + 1,
        lastContactAt: at,
      };
      next = replaceGuest(next, index, updated);
      next = withMessage(next, at, {
        direction: "outbound",
        kind: "clarification",
        guestId: g.guest.guestId,
        address: g.guest.email,
        subject: `A quick question about ${state.config.eventName}`,
        body: clarificationText(next, decision),
      });
      outcomeMessage = `${g.guest.name}'s reply was not clear enough (${decision.attendanceReasons.join("; ") || "plus-one count unclear"}). One clarification question was sent.`;
    } else {
      next = replaceGuest(next, index, updated);
      outcomeMessage = `${g.guest.name}'s reply is still unclear and the single clarification was already used. It stays unresolved for the host.`;
    }
    if (updated.guest.vip && !updated.escalated) {
      const reason = decision.attendanceReasons.join("; ") || "plus-one count unclear";
      const escalated = { ...next.guests[index], escalated: true, escalationReason: reason };
      next = replaceGuest(next, index, escalated);
      next = hostNotification(next, at, escalated, reason);
      outcomeMessage += " The VIP was escalated to the host.";
    }
  } else {
    next = replaceGuest(next, index, updated);
    if (status === "CONFIRMED") {
      const n = partySize(updated);
      next = withMessage(next, at, {
        direction: "outbound",
        kind: "acknowledgement",
        guestId: g.guest.guestId,
        address: g.guest.email,
        subject: `Thank you: ${state.config.eventName}`,
        body: `Thank you, ${g.guest.name}. We have noted that you will attend${updated.plusOnes > 0 ? ` with ${updated.plusOnes} additional guest(s)` : ""} (party of ${n}). Seats are finalised when the event closes.`,
      });
      outcomeMessage = `${g.guest.name} confirmed (party of ${n}).`;
    } else {
      next = withMessage(next, at, {
        direction: "outbound",
        kind: "acknowledgement",
        guestId: g.guest.guestId,
        address: g.guest.email,
        subject: `Thank you: ${state.config.eventName}`,
        body: `Thank you for letting us know, ${g.guest.name}. We are sorry you cannot attend.`,
      });
      outcomeMessage = `${g.guest.name} declined.`;
    }
  }
  return { state: next, outcome: ok("reply_processed", outcomeMessage) };
}

// ---- reminders, escalation, closure -----------------------------------------------------------------------------------

export function sendReminders(state: EventState, at: number): ProcessResult & { sent: number } {
  if (state.closed)
    return {
      state,
      sent: 0,
      outcome: bad("event_closed", "The event is closed. Reset the event to start again."),
    };
  let next: EventState = { ...state, now: at };
  let sent = 0;
  state.guests.forEach((g, i) => {
    if (!canContact(g) || !reminderEligible(g, state.config, at, state.windowEndsAt)) return;
    next = replaceGuest(next, i, { ...g, remindersSent: g.remindersSent + 1, lastContactAt: at });
    next = withMessage(next, at, {
      direction: "outbound",
      kind: "reminder",
      guestId: g.guest.guestId,
      address: g.guest.email,
      subject: `Reminder: ${state.config.eventName}`,
      body: `Dear ${g.guest.name}, a friendly reminder to reply about ${state.config.eventName}. Please tell us whether you can attend.`,
    });
    sent += 1;
  });
  const message =
    sent > 0
      ? `${sent} simulated reminder(s) sent to guests who have not replied.`
      : at >= state.windowEndsAt
        ? "No reminders sent: the RSVP window has closed."
        : "No reminders were due: nobody is eligible yet (reminder gap not reached, already at the reminder limit, or everyone has replied).";
  return {
    state: next,
    sent,
    outcome: ok(sent > 0 ? "reminders_sent" : "no_reminders_due", message),
  };
}

/** Closes the event, escalates unresolved VIPs once, allocates seats and freezes the report. Idempotent. */
export function closeEvent(state: EventState, at: number): ProcessResult {
  if (state.closed)
    return {
      state,
      outcome: ok(
        "already_closed",
        "The event was already closed. The original final report is unchanged.",
      ),
    };
  let next: EventState = { ...state, now: at };
  next.guests.forEach((g, i) => {
    if (vipNeedsEscalation(g) && !g.escalated) {
      const reason = "VIP has no clear RSVP at closure";
      const e = { ...g, escalated: true, escalationReason: reason };
      next = replaceGuest(next, i, e);
      next = hostNotification(next, at, e, reason);
    }
  });
  const allocation = allocate(next.guests, next.config.venueCapacity);
  const report = buildReport(next, allocation, at);
  next = { ...next, closed: true, closedAt: at, report };
  return {
    state: next,
    outcome: ok(
      "closed",
      `Event closed. Final headcount ${report.allocatedHeadcount} of ${report.venueCapacity} seats; ${report.waitlistedParties.length} waitlisted part${report.waitlistedParties.length === 1 ? "y" : "ies"}; ${report.unresolved.length} unresolved case(s).`,
    ),
  };
}

export function messageKindLabel(kind: MessageKind): string {
  return {
    invitation: "Invitation",
    reminder: "Reminder",
    clarification: "Clarification",
    acknowledgement: "Acknowledgement",
    host_notification: "Host notification",
    reply: "Reply",
    rejected_reply: "Rejected reply",
  }[kind];
}
