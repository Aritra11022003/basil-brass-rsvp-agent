// Final event report and CSV export. Pure functions.

import { isUnresolved } from "./rules";
import type {
  AllocationOutcome,
  HeadcountStatus,
  AllocationResult,
  EventState,
  FinalReport,
  GuestState,
} from "./types";

const dietaryText = (g: GuestState) =>
  g.dietary.map((d) => `${d.requirement} [${d.kind}]`).join("; ");

/**
 * The status used on one line of the host's Final headcount email (the brief's four values).
 * Allocated -> ATTENDING. Waitlisted -> WAITLISTED. No reply at all (including a late reply that could not be applied) -> NO_REPLY.
 * Declined, opted out, and unclear after the one clarification (counted as not attending) -> DECLINED.
 */
export function headcountStatus(g: GuestState, outcome: AllocationOutcome): HeadcountStatus {
  if (outcome === "ALLOCATED") return "ATTENDING";
  if (outcome === "WAITLISTED") return "WAITLISTED";
  if (g.status === "INVITED" || g.status === "NOT_INVITED") return "NO_REPLY";
  return "DECLINED";
}

/** "allergy: nut" reads better in the host's email as "nut allergy". The stored requirement and the counts are unchanged. */
function dietaryLabel(requirement: string): string {
  const m = /^allergy:\s*(.+)$/i.exec(requirement);
  return m ? `${m[1]} allergy` : requirement;
}

/** The single email sent to the host when the RSVP window closes. One line per guest, then the total and each dietary requirement. */
export function buildFinalEmail(
  eventId: string,
  hostEmail: string,
  lines: Array<{ guestId: string; status: HeadcountStatus; seats: number }>,
  total: number,
  dietaryCounts: Array<{ requirement: string; count: number }>,
): { to: string; subject: string; body: string } {
  const body = [
    ...lines.map((l) => `${l.guestId} | ${l.status} | ${l.seats}`),
    "",
    `Total headcount (including plus-ones): ${total}`,
    "",
    "Dietary requirements:",
    ...(dietaryCounts.length === 0
      ? ["none stated"]
      : dietaryCounts.map((d) => `${dietaryLabel(d.requirement)}: ${d.count}`)),
  ].join("\n");
  return { to: hostEmail, subject: `[${eventId}] Final headcount`, body };
}

export function buildReport(
  state: EventState,
  allocation: AllocationResult,
  closedAt: number,
): FinalReport {
  const byId = new Map(allocation.rows.map((r) => [r.guestId, r]));
  const counts: Record<AllocationOutcome, number> = {
    ALLOCATED: 0,
    WAITLISTED: 0,
    DECLINED: 0,
    OPTED_OUT: 0,
    UNRESOLVED: 0,
  };
  const waitlisted: FinalReport["waitlistedParties"] = [];
  const unresolved: FinalReport["unresolved"] = [];
  const dietarySummary: FinalReport["dietarySummary"] = [];
  const guests: FinalReport["guests"] = state.guests.map((g) => {
    const row = byId.get(g.guest.guestId)!;
    counts[row.outcome] += 1;
    if (row.outcome === "WAITLISTED")
      waitlisted.push({
        guestId: g.guest.guestId,
        name: g.guest.name,
        partySize: row.partySize,
        reason: row.reason,
      });
    const isUnres = row.outcome === "UNRESOLVED" || g.lateReply || g.plusOneUnresolved;
    if (row.outcome === "UNRESOLVED")
      unresolved.push({ guestId: g.guest.guestId, name: g.guest.name, reason: row.reason });
    if (g.lateReply)
      unresolved.push({
        guestId: g.guest.guestId,
        name: g.guest.name,
        reason: "Replied after the RSVP window closed; the reply was recorded but not applied",
      });
    if (g.plusOneUnresolved)
      unresolved.push({
        guestId: g.guest.guestId,
        name: g.guest.name,
        reason: "Plus-one count was unclear; seated as a party of 1, host should confirm",
      });
    for (const d of g.dietary)
      dietarySummary.push({
        guestId: g.guest.guestId,
        name: g.guest.name,
        requirement: d.requirement,
        kind: d.kind,
        evidence: d.evidence,
        allocated: row.outcome === "ALLOCATED",
      });
    return {
      guestId: g.guest.guestId,
      name: g.guest.name,
      email: g.guest.email,
      vip: g.guest.vip,
      status: g.status,
      partySize: row.partySize,
      plusOnes: g.status === "CONFIRMED" ? g.plusOnes : 0,
      outcome: row.outcome,
      reason: row.reason,
      dietary: dietaryText(g),
      unresolved: isUnres && (isUnresolved(g.status) || g.lateReply || g.plusOneUnresolved),
      headcountStatus: headcountStatus(g, row.outcome),
    };
  });
  const dietaryCountMap = new Map<string, number>();
  for (const d of dietarySummary)
    if (d.allocated)
      dietaryCountMap.set(d.requirement, (dietaryCountMap.get(d.requirement) ?? 0) + 1);
  const dietaryCounts = [...dietaryCountMap.entries()]
    .map(([requirement, count]) => ({ requirement, count }))
    .sort((x, y) => y.count - x.count || x.requirement.localeCompare(y.requirement));
  const finalEmail = buildFinalEmail(
    state.config.eventId,
    state.config.hostEmail,
    guests.map((g) => ({
      guestId: g.guestId,
      status: g.headcountStatus,
      seats: g.headcountStatus === "ATTENDING" ? g.partySize : 0,
    })),
    allocation.allocatedHeadcount,
    dietaryCounts,
  );
  return {
    eventId: state.config.eventId,
    eventName: state.config.eventName,
    venueCapacity: state.config.venueCapacity,
    closedAt,
    allocatedHeadcount: allocation.allocatedHeadcount,
    remainingCapacity: allocation.remainingCapacity,
    confirmedParties: counts.ALLOCATED,
    waitlistedParties: waitlisted,
    dietarySummary,
    guests,
    dietaryCounts,
    finalEmail,
    unresolved,
    counts,
  };
}

// ---- CSV ---------------------------------------------------------------------------------------------------------------

/** Escapes a CSV cell and neutralises spreadsheet formula injection (cells starting with = + - @ tab or CR). */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const row = (cells: unknown[]) => cells.map(csvCell).join(",");

export function guestsCsv(report: FinalReport): string {
  const header = [
    "event_id",
    "event_name",
    "venue_capacity",
    "guest_id",
    "name",
    "email",
    "vip",
    "final_status",
    "party_size",
    "plus_ones",
    "headcount_status",
    "allocation_outcome",
    "reason",
    "dietary",
    "unresolved",
  ];
  const lines = [row(header)];
  for (const g of report.guests)
    lines.push(
      row([
        report.eventId,
        report.eventName,
        report.venueCapacity,
        g.guestId,
        g.name,
        g.email,
        g.vip ? "TRUE" : "FALSE",
        g.status,
        g.partySize,
        g.plusOnes,
        g.headcountStatus,
        g.outcome,
        g.reason,
        g.dietary,
        g.unresolved ? "TRUE" : "FALSE",
      ]),
    );
  return lines.join("\r\n") + "\r\n";
}

export function summaryCsv(report: FinalReport): string {
  const lines = [row(["section", "key", "value", "detail"])];
  lines.push(row(["event", "event_id", report.eventId, ""]));
  lines.push(row(["event", "event_name", report.eventName, ""]));
  lines.push(row(["capacity", "venue_capacity", report.venueCapacity, ""]));
  lines.push(row(["capacity", "final_allocated_headcount", report.allocatedHeadcount, ""]));
  lines.push(row(["capacity", "remaining_capacity", report.remainingCapacity, ""]));
  for (const [k, v] of Object.entries(report.counts))
    lines.push(row(["guests", k.toLowerCase(), v, ""]));
  for (const w of report.waitlistedParties)
    lines.push(row(["waitlist", w.guestId, w.partySize, `${w.name}: ${w.reason}`]));
  for (const d of report.dietarySummary)
    lines.push(
      row([
        "dietary",
        d.guestId,
        d.requirement,
        `${d.name}; ${d.kind}; allocated=${d.allocated}; evidence: ${d.evidence}`,
      ]),
    );
  for (const u of report.unresolved) lines.push(row(["unresolved", u.guestId, u.name, u.reason]));
  return lines.join("\r\n") + "\r\n";
}
