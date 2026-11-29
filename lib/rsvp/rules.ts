// Deterministic business rules. Pure functions only: same input, same output, no clock, no I/O, no AI.
// The AI may suggest what a message means; these functions decide what happens.

import type { EventConfig, GuestState, GuestStatus, ReplyDecision } from "./types";

/** Reminders per guest. A product assumption (not in the workbook), documented in KNOWN-LIMITATIONS. */
export const MAX_REMINDERS = 2;
/** One clarification per guest, per the assignment. */
export const MAX_CLARIFICATIONS = 1;

export const MS_PER_MINUTE = 60_000;

/** Seats consumed by a confirmed guest: the guest plus accepted plus-ones. Never guessed. */
export function partySize(g: Pick<GuestState, "plusOnes">): number {
  return 1 + Math.max(0, g.plusOnes);
}

export function isTerminalForContact(status: GuestStatus): boolean {
  return status === "OPTED_OUT";
}

/** Opt-out suppresses every outbound communication, permanently, whatever else happens. */
export function canContact(g: Pick<GuestState, "status">): boolean {
  return g.status !== "OPTED_OUT" && g.status !== "NOT_INVITED";
}

/** One clarification per guest, never to opted-out guests, only when the reply needs it. */
export function canSendClarification(
  g: Pick<GuestState, "status" | "clarificationsSent">,
): boolean {
  return canContact(g) && g.clarificationsSent < MAX_CLARIFICATIONS;
}

/**
 * Reminder eligibility: only guests who have not replied at all, not opted out, under the reminder cap, after the reminder
 * gap since the last contact, and while the RSVP window is still open.
 */
export function reminderEligible(
  g: Pick<GuestState, "status" | "remindersSent" | "lastContactAt" | "replyCount">,
  config: Pick<EventConfig, "reminderGapMinutes">,
  at: number,
  windowEndsAt: number,
): boolean {
  if (g.status !== "INVITED") return false;
  if (g.replyCount > 0) return false;
  if (g.remindersSent >= MAX_REMINDERS) return false;
  if (at >= windowEndsAt) return false;
  if (g.lastContactAt === null) return false;
  return at - g.lastContactAt >= config.reminderGapMinutes * MS_PER_MINUTE;
}

export function isWindowOpen(at: number, windowEndsAt: number): boolean {
  return at <= windowEndsAt;
}

/**
 * The brief: if a VIP has not replied by the time the window closes, that is the host's call, the VIP is not counted, and the
 * host is told in a separate ESCALATION email. A VIP who replied unclearly gets the one clarification and is then counted as
 * not attending, like any other guest, so only a VIP with no reply at all is escalated.
 */
export function vipNeedsEscalation(g: Pick<GuestState, "guest" | "status">): boolean {
  return g.guest.vip && g.status === "INVITED";
}

/** RSVP state transition for a reply decision. Opt-out wins over everything. */
export function nextStatus(current: GuestStatus, decision: ReplyDecision): GuestStatus {
  if (current === "OPTED_OUT") return "OPTED_OUT"; // suppression is permanent
  if (decision.optOut) return "OPTED_OUT";
  switch (decision.attendance) {
    case "confirmed":
      return "CONFIRMED";
    case "declined":
      return "DECLINED";
    case "maybe":
      return "MAYBE";
    case "conditional":
      return "CONDITIONAL";
    default:
      return "UNCLEAR";
  }
}

/** Whether this status counts as a confirmed attendee (eligible for seats). */
export function countsAsAttending(status: GuestStatus): boolean {
  return status === "CONFIRMED";
}

/** Statuses that leave the guest's attendance unresolved at closure. */
export function isUnresolved(status: GuestStatus): boolean {
  return (
    status === "INVITED" ||
    status === "MAYBE" ||
    status === "CONDITIONAL" ||
    status === "UNCLEAR" ||
    status === "NOT_INVITED"
  );
}
