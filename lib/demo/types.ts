/**
 * Demo-only types (M1). Everything under lib/demo is SYNTHETIC fixture data used to
 * render the UI shell. It is not read from, or written to, any backend.
 */

export type RsvpStatus = "CONFIRMED" | "PENDING" | "DECLINED" | "WAITLISTED";

export type AttentionIssue =
  | "CLARIFICATION_REQUIRED"
  | "PLUS_ONE_AMBIGUITY"
  | "VIP_PENDING"
  | "DIETARY_CONFIRMATION"
  | "CONFLICTING_RESPONSE"
  | "CAPACITY_EXCEPTION";

export type Priority = "HIGH" | "MEDIUM" | "LOW";

export interface DemoGuest {
  id: string;
  name: string;
  email: string;
  vip: boolean;
  status: RsvpStatus;
  /** Additional guests brought by the primary invitee. */
  plusOnes: number;
  dietary: string | null;
  issue: AttentionIssue | null;
  updatedMinutesAgo: number;
}

export interface DemoEvent {
  id: string;
  name: string;
  category: string;
  /** ISO-8601 with offset, or null when the date has not been set. */
  startsAt: string | null;
  venue: string;
  capacity: number;
  hostEmail: string;
  reminderGapMinutes: number;
  rsvpWindowMinutes: number;
  guests: DemoGuest[];
}

export interface EventSummary {
  invited: number;
  confirmed: number;
  pending: number;
  declined: number;
  waitlisted: number;
  /** Plus-ones travelling with CONFIRMED guests. A separate metric: never part of `invited`. */
  plusOnes: number;
  /** Parties (primary invitee + plus-ones) of size > 1 that are confirmed or waitlisted. */
  groups: number;
  /** confirmed guests + their plus-ones. */
  seatsUsed: number;
  seatsRemaining: number;
  confirmationPercent: number;
  activityCount: number;
  attention: AttentionItem[];
}

export interface AttentionItem {
  guestId: string;
  guestName: string;
  issue: AttentionIssue;
  priority: Priority;
  updatedMinutesAgo: number;
}
