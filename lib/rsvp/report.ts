// Final event report and CSV export. Pure functions.

import { isUnresolved } from "./rules";
import type {
  AllocationOutcome,
  AllocationResult,
  EventState,
  FinalReport,
  GuestState,
} from "./types";

const dietaryText = (g: GuestState) =>
  g.dietary.map((d) => `${d.requirement} [${d.kind}]`).join("; ");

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
    };
  });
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
