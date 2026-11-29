// Deterministic seat allocation. The AI never decides seats.
//
// Rules (assignment):
//  1. Confirmed VIP parties are considered first, ordered by the order in which they confirmed (ties: guest id).
//  2. Confirmed non-VIP parties follow, in the order in which they confirmed (ties: guest id).
//  3. A party is indivisible: guest plus accepted plus-ones, all seated or none.
//  4. If the whole party does not fit in the remaining seats it is waitlisted; later (smaller) parties are still considered,
//     so seats are not wasted. This "skip and continue" choice is documented in KNOWN-LIMITATIONS.
//  5. Declined guests use no seats. Opted-out guests use no seats and are excluded.
//  6. Unanswered, unsure, conditional or unclear guests (VIPs included) are not confirmed attendees and use no seats.
//  7. The total never exceeds the venue capacity.
// Allocation is recomputed from scratch from the guest states, so a later decline or opt-out automatically promotes the
// first waitlisted party that now fits, and the result never depends on how many times it is recomputed.

import { partySize, vipNeedsEscalation } from "./rules";
import type { AllocationResult, AllocationRow, GuestState } from "./types";

const byConfirmation = (a: GuestState, b: GuestState) =>
  (a.confirmedSeq ?? Number.MAX_SAFE_INTEGER) - (b.confirmedSeq ?? Number.MAX_SAFE_INTEGER) ||
  (a.guest.guestId < b.guest.guestId ? -1 : a.guest.guestId > b.guest.guestId ? 1 : 0);

export function allocate(guests: GuestState[], capacity: number): AllocationResult {
  const rows = new Map<string, AllocationRow>();
  const confirmed = guests.filter((g) => g.status === "CONFIRMED");
  const ordered = [
    ...confirmed.filter((g) => g.guest.vip).sort(byConfirmation),
    ...confirmed.filter((g) => !g.guest.vip).sort(byConfirmation),
  ];

  let remaining = capacity;
  let allocated = 0;
  ordered.forEach((g, i) => {
    const size = partySize(g);
    const order = i + 1;
    const who = g.guest.vip ? "VIP priority" : "reply order";
    const note = g.plusOneUnresolved
      ? "; plus-one unresolved, party size not guessed (seated as 1)"
      : "";
    if (size <= remaining) {
      const before = remaining;
      remaining -= size;
      allocated += size;
      rows.set(g.guest.guestId, {
        guestId: g.guest.guestId,
        outcome: "ALLOCATED",
        partySize: size,
        order,
        escalated: g.escalated,
        reason: `Allocated: ${who}, confirmation #${g.confirmedSeq}, party of ${size}; seats left ${before} to ${remaining}${note}`,
      });
    } else {
      rows.set(g.guest.guestId, {
        guestId: g.guest.guestId,
        outcome: "WAITLISTED",
        partySize: size,
        order,
        escalated: g.escalated,
        reason: `Waitlisted: the whole party of ${size} does not fit in the ${remaining} remaining seat(s); parties are never split${note}`,
      });
    }
  });

  for (const g of guests) {
    if (rows.has(g.guest.guestId)) continue;
    const base = { guestId: g.guest.guestId, partySize: 0, order: null, escalated: g.escalated };
    switch (g.status) {
      case "DECLINED":
        rows.set(g.guest.guestId, {
          ...base,
          outcome: "DECLINED",
          reason: "Declined: uses no seats",
        });
        break;
      case "OPTED_OUT":
        rows.set(g.guest.guestId, {
          ...base,
          outcome: "OPTED_OUT",
          reason: "Excluded: opted out, never contacted again, uses no seats",
        });
        break;
      default: {
        const vip = vipNeedsEscalation(g);
        const why: Record<string, string> = {
          INVITED: "no reply yet",
          NOT_INVITED: "not invited",
          MAYBE: "replied that they are not sure",
          CONDITIONAL: "attendance depends on a condition",
          UNCLEAR: "the reply was unclear or contradictory",
        };
        const ambiguous =
          g.status === "MAYBE" || g.status === "CONDITIONAL" || g.status === "UNCLEAR";
        rows.set(g.guest.guestId, {
          ...base,
          outcome: "UNRESOLVED",
          reason: ambiguous
            ? `Counted as not attending: ${why[g.status]}, and the one clarification question${g.clarificationsSent > 0 ? " did not settle it" : " was not answered"}; uses no seats`
            : `Unresolved: ${why[g.status] ?? g.status.toLowerCase()}; not a confirmed attendee, uses no seats${vip ? "; VIP escalated to the host" : ""}`,
        });
      }
    }
  }

  const list = guests.map((g) => rows.get(g.guest.guestId) as AllocationRow);
  return { rows: list, allocatedHeadcount: allocated, remainingCapacity: remaining, capacity };
}
