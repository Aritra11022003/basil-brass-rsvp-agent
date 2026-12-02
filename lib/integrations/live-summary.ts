// A read-only, privacy-minimised summary of a live event for the dashboard: counts, statuses and dates. It contains NO guest name, address, reply text or
// message body. Everything is read from the engine's own state and the delivery log; the only calculation reused is the engine's allocation.

import { currentAllocation } from "@/lib/rsvp/engine";
import type { EventState, GuestStatus } from "@/lib/rsvp/types";
import type { DeliveryRecord } from "@/lib/email/types";
import type { InboundResult } from "./event-store";
import type { SuppressionRecord } from "./ops-store";

export const GUEST_STATUSES: GuestStatus[] = [
  "INVITED",
  "CONFIRMED",
  "MAYBE",
  "CONDITIONAL",
  "UNCLEAR",
  "DECLINED",
  "OPTED_OUT",
];
const DELIVERY_STATES = ["queued", "sending", "sent", "simulated", "failed", "suppressed"] as const;
const MAX_FAILED_LISTED = 20;

export interface LiveEventSummary {
  event: {
    event_id: string;
    name: string;
    status: "active" | "closed";
    capacity: number;
    reminder_gap_minutes: number;
    rsvp_window_minutes: number;
    activated_at: number;
    window_ends_at: number;
    closed_at: number | null;
    window_open: boolean;
    version: number;
  };
  guests: {
    total: number;
    vip: number;
    by_status: Record<string, number>;
    replied: number;
    awaiting_reply: number;
    allocated_headcount: number;
    remaining_capacity: number;
    waitlisted_parties: number;
    plus_ones_seated: number;
    silent_vips: number;
  };
  deliveries: {
    total: number;
    by_state: Record<string, number>;
    pending: number;
    by_kind: Record<string, Record<string, number>>;
    oldest_pending_age_seconds: number | null;
    failed: Array<{
      key: string;
      kind: string;
      guest_id: string | null;
      attempts: number;
      last_error: string | null;
    }>;
    failed_more: number;
  };
  reminders: {
    sent_total: number;
    guests_reminded: number;
    by_round: { "1": number; "2": number };
    last_sent_at: number | null;
  };
  closure: {
    closed: boolean;
    closed_at: number | null;
    final_headcount: number | null;
    escalations: number;
    final_headcount_delivery: string | null;
  };
  /** Addresses of this event that must receive no further email (hard bounce, complaint, provider suppression, or a temporary soft-bounce suppression). */
  suppression: {
    addresses: number;
    guests_unreachable: number;
    host_unreachable: boolean;
    by_kind: Record<string, number>;
  };
  /** Inbound messages the automation sent us, and what became of them. */
  inbound: {
    total: number;
    applied: number;
    ignored_auto_replies: number;
    ignored_delivery_notices: number;
    held_for_review: number;
  };
}

export function summariseEvent(
  state: EventState,
  version: number,
  deliveries: DeliveryRecord[],
  now: number,
  extras: { suppressed: SuppressionRecord[]; processed: Record<string, InboundResult> },
): LiveEventSummary {
  const allocation = currentAllocation(state);
  const byStatus: Record<string, number> = Object.fromEntries(GUEST_STATUSES.map((s) => [s, 0]));
  for (const g of state.guests) byStatus[g.status] = (byStatus[g.status] ?? 0) + 1;
  const seated = allocation.rows.filter((r) => r.outcome === "ALLOCATED");
  const plusOnes = new Map(state.guests.map((g) => [g.guest.guestId, g.plusOnes]));
  const reminders = state.messages.filter(
    (m) => m.direction === "outbound" && m.kind === "reminder",
  );

  const byState: Record<string, number> = Object.fromEntries(DELIVERY_STATES.map((s) => [s, 0]));
  const byKind: Record<string, Record<string, number>> = {};
  for (const d of deliveries) {
    byState[d.state] = (byState[d.state] ?? 0) + 1;
    (byKind[d.kind] ??= Object.fromEntries(DELIVERY_STATES.map((s) => [s, 0])))[d.state] += 1;
  }
  const pendingRows = deliveries.filter((d) => d.state === "queued" || d.state === "sending");
  const failed = deliveries.filter((d) => d.state === "failed");
  const closing = deliveries.find((d) => d.kind === "final_headcount");
  const suppressedByAddress = new Map(extras.suppressed.map((x) => [x.address, x]));
  const outcomes = Object.values(extras.processed).map((p) => p.outcome.code);
  const count = (code: string) => outcomes.filter((c) => c === code).length;
  const suppressedByKind: Record<string, number> = {};
  for (const x of extras.suppressed) suppressedByKind[x.kind] = (suppressedByKind[x.kind] ?? 0) + 1;

  return {
    event: {
      event_id: state.config.eventId,
      name: state.config.eventName,
      status: state.closed ? "closed" : "active",
      capacity: state.config.venueCapacity,
      reminder_gap_minutes: state.config.reminderGapMinutes,
      rsvp_window_minutes: state.config.rsvpWindowMinutes,
      activated_at: state.activatedAt,
      window_ends_at: state.windowEndsAt,
      closed_at: state.closedAt,
      window_open: !state.closed && now < state.windowEndsAt,
      version,
    },
    guests: {
      total: state.guests.length,
      vip: state.guests.filter((g) => g.guest.vip).length,
      by_status: byStatus,
      replied: state.guests.length - byStatus.INVITED,
      awaiting_reply: byStatus.INVITED,
      allocated_headcount: allocation.allocatedHeadcount,
      remaining_capacity: allocation.remainingCapacity,
      waitlisted_parties: allocation.rows.filter((r) => r.outcome === "WAITLISTED").length,
      plus_ones_seated: seated.reduce((n, r) => n + (plusOnes.get(r.guestId) ?? 0), 0),
      silent_vips: state.guests.filter((g) => g.guest.vip && g.status === "INVITED").length,
    },
    deliveries: {
      total: deliveries.length,
      by_state: byState,
      pending: byState.queued + byState.sending,
      by_kind: byKind,
      oldest_pending_age_seconds: pendingRows.length
        ? Math.max(0, Math.round((now - Math.min(...pendingRows.map((d) => d.createdAt))) / 1000))
        : null,
      failed: failed.slice(0, MAX_FAILED_LISTED).map((d) => ({
        key: d.key,
        kind: d.kind,
        guest_id: d.guestId,
        attempts: d.attempts,
        last_error: d.lastError ?? null,
      })),
      failed_more: Math.max(0, failed.length - MAX_FAILED_LISTED),
    },
    reminders: {
      sent_total: reminders.length,
      guests_reminded: new Set(reminders.map((m) => m.guestId)).size,
      by_round: {
        "1": state.guests.filter((g) => g.remindersSent >= 1).length,
        "2": state.guests.filter((g) => g.remindersSent >= 2).length,
      },
      last_sent_at: reminders.length ? Math.max(...reminders.map((m) => m.at)) : null,
    },
    closure: {
      closed: state.closed,
      closed_at: state.closedAt,
      final_headcount: state.report ? state.report.allocatedHeadcount : null,
      escalations: state.messages.filter(
        (m) => m.direction === "outbound" && m.kind === "host_notification",
      ).length,
      final_headcount_delivery: closing ? closing.state : null,
    },
    suppression: {
      addresses: extras.suppressed.length,
      guests_unreachable: state.guests.filter((g) =>
        suppressedByAddress.has(g.guest.email.trim().toLowerCase()),
      ).length,
      host_unreachable: suppressedByAddress.has(state.config.hostEmail.trim().toLowerCase()),
      by_kind: suppressedByKind,
    },
    inbound: {
      total: outcomes.length,
      applied:
        outcomes.length -
        count("ignored_auto_reply") -
        count("ignored_delivery_notice") -
        count("held_possible_auto_reply"),
      ignored_auto_replies: count("ignored_auto_reply"),
      ignored_delivery_notices: count("ignored_delivery_notice"),
      held_for_review: count("held_possible_auto_reply"),
    },
  };
}
