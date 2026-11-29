import { z } from "zod";
import type { EventState } from "./types";

// Validates an EventState sent back by a client of the stateless engine API. The server stores nothing, so the client carries the
// state between calls. The state only ever influences the response to that same caller, but it is still strictly shape- and
// size-checked so a hostile payload cannot reach the engine or exhaust memory.

const statusEnum = z.enum([
  "NOT_INVITED",
  "INVITED",
  "CONFIRMED",
  "DECLINED",
  "MAYBE",
  "CONDITIONAL",
  "UNCLEAR",
  "OPTED_OUT",
]);
const providerEnum = z.enum(["gemini", "deterministic-fallback"]);
const guestRecord = z.object({
  guestId: z.string().min(1).max(64),
  name: z.string().min(1).max(200),
  email: z.string().min(3).max(254),
  vip: z.boolean(),
  rowNumber: z.number().int().min(0),
});
const dietary = z.object({
  requirement: z.string().min(1).max(120),
  kind: z.enum(["allergy", "preference", "medical"]),
  confidence: z.number().min(0).max(1),
  evidence: z.string().max(400),
});
const guestState = z.object({
  guest: guestRecord,
  status: statusEnum,
  plusOnes: z.number().int().min(0).max(10),
  plusOneUnresolved: z.boolean(),
  dietary: z.array(dietary).max(50),
  unverifiedNotes: z.array(z.string().max(500)).max(50),
  confirmedSeq: z.number().int().min(0).nullable(),
  replyCount: z.number().int().min(0),
  lastReplyBody: z.string().max(2000).nullable(),
  clarificationsSent: z.number().int().min(0).max(5),
  remindersSent: z.number().int().min(0).max(5),
  lastContactAt: z.number().nullable(),
  escalated: z.boolean(),
  escalationReason: z.string().max(500).nullable(),
  lateReply: z.boolean(),
  waitlistNotice: z.enum(["none", "waitlisted", "promoted"]).optional(),
  lastProvider: providerEnum.nullable(),
});
const message = z.object({
  id: z.number().int().min(1),
  at: z.number(),
  direction: z.enum(["outbound", "inbound"]),
  kind: z.enum([
    "invitation",
    "reminder",
    "clarification",
    "acknowledgement",
    "host_notification",
    "waitlist",
    "final_headcount",
    "reply",
    "rejected_reply",
  ]),
  guestId: z.string().max(64).nullable(),
  address: z.string().max(254),
  subject: z.string().max(400),
  body: z.string().max(20000),
  note: z.string().max(1000).optional(),
  provider: providerEnum.optional(),
});
export const eventStateSchema = z.object({
  version: z.literal(1),
  config: z.object({
    eventId: z.string().min(1).max(64),
    eventName: z.string().min(1).max(200),
    venueCapacity: z.number().int().min(1).max(100000),
    hostEmail: z.string().min(3).max(254),
    reminderGapMinutes: z.number().int().min(1).max(525600),
    rsvpWindowMinutes: z.number().int().min(1).max(525600),
  }),
  guests: z.array(guestState).min(1).max(5000),
  messages: z.array(message).max(200000),
  now: z.number(),
  activatedAt: z.number(),
  windowEndsAt: z.number(),
  closed: z.boolean(),
  closedAt: z.number().nullable(),
  report: z.unknown().nullable(),
  confirmSeq: z.number().int().min(0),
  messageSeq: z.number().int().min(0),
  source: z.string().max(300),
});

export function parseEventState(
  raw: unknown,
): { ok: true; state: EventState } | { ok: false; error: string } {
  const r = eventStateSchema.safeParse(raw);
  if (!r.success) {
    const i = r.error.issues[0];
    return { ok: false, error: `${i?.path.join(".") || "state"}: ${i?.message ?? "invalid"}` };
  }
  const state = r.data as unknown as EventState;
  if (state.closed && !state.report)
    return { ok: false, error: "state: a closed event must carry its report" };
  const ids = new Set(state.guests.map((g) => g.guest.guestId.toLowerCase()));
  if (ids.size !== state.guests.length) return { ok: false, error: "guests: duplicate guest ids" };
  return { ok: true, state };
}
