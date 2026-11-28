import type { AttentionIssue, AttentionItem, DemoEvent, EventSummary, Priority } from "./types";

export const ISSUE_LABEL: Record<AttentionIssue, string> = {
  CLARIFICATION_REQUIRED: "Guest clarification required",
  PLUS_ONE_AMBIGUITY: "Plus-one ambiguity",
  VIP_PENDING: "VIP pending response",
  DIETARY_CONFIRMATION: "Dietary information needs confirmation",
  CONFLICTING_RESPONSE: "Conflicting response",
  CAPACITY_EXCEPTION: "Capacity-related exception",
};

export const ISSUE_PRIORITY: Record<AttentionIssue, Priority> = {
  VIP_PENDING: "HIGH",
  CAPACITY_EXCEPTION: "HIGH",
  CLARIFICATION_REQUIRED: "MEDIUM",
  PLUS_ONE_AMBIGUITY: "MEDIUM",
  CONFLICTING_RESPONSE: "MEDIUM",
  DIETARY_CONFIRMATION: "LOW",
};

const PRIORITY_RANK: Record<Priority, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

/**
 * Derives every dashboard figure from the guest list.
 *
 * Invariant: invited = confirmed + pending + declined + waitlisted (mutually exclusive guest
 * states). Plus-ones are party members, not invitees, so they never inflate `invited`.
 */
export function summarizeEvent(event: DemoEvent): EventSummary {
  const count = (s: string) => event.guests.filter((g) => g.status === s).length;
  const confirmedGuests = event.guests.filter((g) => g.status === "CONFIRMED");

  const invited = event.guests.length;
  const confirmed = confirmedGuests.length;
  const plusOnes = confirmedGuests.reduce((sum, g) => sum + g.plusOnes, 0);
  const seatsUsed = confirmed + plusOnes;

  const attention: AttentionItem[] = event.guests
    .filter((g) => g.issue !== null)
    .map((g) => ({
      guestId: g.id,
      guestName: g.name,
      issue: g.issue as AttentionIssue,
      priority: ISSUE_PRIORITY[g.issue as AttentionIssue],
      updatedMinutesAgo: g.updatedMinutesAgo,
    }))
    .sort(
      (a, b) =>
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
        a.updatedMinutesAgo - b.updatedMinutesAgo ||
        a.guestId.localeCompare(b.guestId),
    );

  // An unanswered VIP (VIP_PENDING) has not replied, so it is not a reply.
  const replies = event.guests.filter(
    (g) => g.status !== "PENDING" || (g.issue !== null && g.issue !== "VIP_PENDING"),
  ).length;

  return {
    invited,
    confirmed,
    pending: count("PENDING"),
    declined: count("DECLINED"),
    waitlisted: count("WAITLISTED"),
    plusOnes,
    groups: event.guests.filter(
      (g) => (g.status === "CONFIRMED" || g.status === "WAITLISTED") && g.plusOnes > 0,
    ).length,
    seatsUsed,
    seatsRemaining: event.capacity - seatsUsed,
    confirmationPercent: invited === 0 ? 0 : Math.round((confirmed / invited) * 100),
    activityCount: invited + replies, // invitations sent + replies received (synthetic)
    attention,
  };
}
