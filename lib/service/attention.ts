// Cases a person should look at, derived from the real event state. Never estimated or invented.

import type { EventState, GuestState } from "@/lib/rsvp/types";

export interface AttentionItem {
  guest: GuestState;
  kind: "unsure" | "plus_one" | "late" | "vip_silent";
  reason: string;
  action: string;
}

export function attentionItems(state: EventState): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const g of state.guests) {
    if ((g.status === "OPTED_OUT" || g.status === "DECLINED") && !g.lateReply) continue;
    if (g.status === "MAYBE" || g.status === "CONDITIONAL" || g.status === "UNCLEAR")
      items.push({
        guest: g,
        kind: "unsure",
        reason:
          g.status === "MAYBE"
            ? "Replied that they are not sure"
            : g.status === "CONDITIONAL"
              ? "Attendance depends on a condition"
              : "Reply was unclear or contradictory",
        action:
          g.clarificationsSent > 0
            ? "The one clarification was sent. If they stay unclear they are counted as not attending."
            : "Counted as not attending unless they clarify.",
      });
    if (g.plusOneUnresolved)
      items.push({
        guest: g,
        kind: "plus_one",
        reason: "Plus-one count is unclear",
        action: "Seated as the guest alone. Confirm the party size with them.",
      });
    if (g.lateReply)
      items.push({
        guest: g,
        kind: "late",
        reason: "Replied after the RSVP window closed",
        action: "Recorded but not applied. The host decides.",
      });
    if (g.guest.vip && g.status === "INVITED")
      items.push({
        guest: g,
        kind: "vip_silent",
        reason: "VIP has not replied",
        action: state.closed
          ? "Not counted. The host was sent an ESCALATION email."
          : "Will be escalated to the host when the window closes. Not counted until they reply.",
      });
  }
  return items;
}
