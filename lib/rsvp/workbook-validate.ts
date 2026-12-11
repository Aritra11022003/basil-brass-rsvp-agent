// Pure validation of the two workbook tables (no file I/O, no Excel library). The Excel reader in workbook.ts turns a file into
// RawTable values and calls this. Keeping it pure lets every rule be tested directly, at any guest count.

import type { EventConfig, GuestRecord, WorkbookIssue, WorkbookParseResult } from "./types";

export interface RawRow {
  /** 1-based spreadsheet row number (header is the first row of the sheet). */
  rowNumber: number;
  cells: unknown[];
}

export interface RawTable {
  headers: unknown[];
  rows: RawRow[];
}

export const GUEST_COLUMNS = ["guest_id", "name", "email", "vip"] as const;
export const EVENT_COLUMNS = [
  "event_id",
  "event_name",
  "venue_capacity",
  "host_email",
  "reminder_gap_minutes",
  "rsvp_window_minutes",
] as const;

export const LIMITS = {
  maxGuests: 5000,
  maxIssues: 200,
  maxNameLength: 200,
  maxEmailLength: 254,
  maxIdLength: 64,
  maxCapacity: 100000,
  maxMinutes: 525600,
} as const;

const EMAIL_RE =
  /^[^\s@,;<>()[\]\\:"]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

export function isValidEmail(value: string): boolean {
  if (value.length > LIMITS.maxEmailLength) return false;
  if (value.includes("..")) return false;
  const local = value.split("@")[0] ?? "";
  if (local.startsWith(".") || local.endsWith(".")) return false;
  return EMAIL_RE.test(value);
}

export function normalizeHeader(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

const isBlank = (v: unknown) =>
  v === null || v === undefined || (typeof v === "string" && v.trim() === "");

function text(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  return String(v).trim();
}

/** Parses a positive whole number from a number cell or a numeric string. Returns null when not a positive integer. */
export function parsePositiveInteger(v: unknown): number | null {
  if (typeof v === "number") return Number.isInteger(v) && v > 0 ? v : null;
  if (typeof v === "string") {
    const s = v.trim();
    if (!/^\d+$/.test(s)) return null;
    const n = Number(s);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

/** Accepts TRUE/FALSE, yes/no, y/n, t/f, 1/0 in any case. Returns null for anything else (including blank). */
export function parseVip(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v === 1 ? true : v === 0 ? false : null;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (["true", "yes", "y", "t", "1"].includes(s)) return true;
    if (["false", "no", "n", "f", "0"].includes(s)) return false;
  }
  return null;
}

export class IssueList {
  readonly items: WorkbookIssue[] = [];
  private suppressed = 0;
  add(issue: WorkbookIssue) {
    if (this.items.length < LIMITS.maxIssues) this.items.push(issue);
    else this.suppressed += 1;
  }
  finish(): WorkbookIssue[] {
    if (this.suppressed > 0)
      this.items.push({
        severity: "warning",
        sheet: "Workbook",
        code: "more_issues",
        message: `${this.suppressed} further issue(s) were not listed. Fix the issues above and upload again.`,
      });
    return this.items;
  }
}

function mapColumns(
  table: RawTable,
  required: readonly string[],
  sheet: "Guests" | "Event",
  issues: IssueList,
): Map<string, number> | null {
  const index = new Map<string, number>();
  table.headers.forEach((h, i) => {
    const key = normalizeHeader(h);
    if (key && !index.has(key)) index.set(key, i);
  });
  let missing = false;
  for (const column of required) {
    if (!index.has(column)) {
      missing = true;
      issues.add({
        severity: "error",
        sheet,
        row: 1,
        column,
        code: "missing_column",
        message: `The ${sheet} sheet is missing the required column "${column}". Expected columns: ${required.join(", ")}.`,
      });
    }
  }
  return missing ? null : index;
}

export function validateGuests(table: RawTable, issues: IssueList): GuestRecord[] {
  const cols = mapColumns(table, GUEST_COLUMNS, "Guests", issues);
  if (!cols) return [];
  const guests: GuestRecord[] = [];
  const seenIds = new Map<string, number>();
  const seenEmails = new Map<string, number>();
  let dataRows = 0;
  for (const row of table.rows) {
    const cell = (c: string) => row.cells[cols.get(c) as number];
    const used = GUEST_COLUMNS.map((c) => cell(c));
    if (used.every(isBlank)) continue; // empty row
    dataRows += 1;
    if (dataRows > LIMITS.maxGuests) {
      issues.add({
        severity: "error",
        sheet: "Guests",
        row: row.rowNumber,
        code: "too_many_guests",
        message: `The Guests sheet has more than ${LIMITS.maxGuests} guests, which this tool does not process.`,
      });
      break;
    }
    let rowOk = true;
    const err = (column: string, code: string, message: string) => {
      rowOk = false;
      issues.add({ severity: "error", sheet: "Guests", row: row.rowNumber, column, code, message });
    };
    const guestId = text(cell("guest_id"));
    const name = text(cell("name"));
    const email = text(cell("email"));
    if (!guestId) err("guest_id", "missing_guest_id", `Row ${row.rowNumber}: guest_id is missing.`);
    else if (guestId.length > LIMITS.maxIdLength)
      err(
        "guest_id",
        "guest_id_too_long",
        `Row ${row.rowNumber}: guest_id is longer than ${LIMITS.maxIdLength} characters.`,
      );
    if (!name) err("name", "missing_name", `Row ${row.rowNumber}: name is missing.`);
    else if (name.length > LIMITS.maxNameLength)
      err(
        "name",
        "name_too_long",
        `Row ${row.rowNumber}: name is longer than ${LIMITS.maxNameLength} characters.`,
      );
    if (!email) err("email", "missing_email", `Row ${row.rowNumber}: email is missing.`);
    else if (!isValidEmail(email))
      err(
        "email",
        "invalid_email",
        `Row ${row.rowNumber}: "${email.slice(0, 80)}" is not a valid email address.`,
      );
    let vip = parseVip(cell("vip"));
    if (isBlank(cell("vip"))) {
      vip = false;
      issues.add({
        severity: "warning",
        sheet: "Guests",
        row: row.rowNumber,
        column: "vip",
        code: "blank_vip",
        message: `Row ${row.rowNumber}: vip is blank, treated as not VIP. Use TRUE or FALSE to be explicit.`,
      });
    } else if (vip === null) {
      err(
        "vip",
        "invalid_vip",
        `Row ${row.rowNumber}: vip value "${text(cell("vip")).slice(0, 40)}" is not valid. Use TRUE or FALSE (yes/no, 1/0 are also accepted).`,
      );
    }
    if (guestId) {
      const key = guestId.toLowerCase();
      const first = seenIds.get(key);
      if (first !== undefined)
        err(
          "guest_id",
          "duplicate_guest_id",
          `Row ${row.rowNumber}: guest_id "${guestId}" duplicates row ${first}.`,
        );
      else seenIds.set(key, row.rowNumber);
    }
    if (email && isValidEmail(email)) {
      const key = email.toLowerCase();
      const first = seenEmails.get(key);
      if (first !== undefined)
        issues.add({
          severity: "warning",
          sheet: "Guests",
          row: row.rowNumber,
          column: "email",
          code: "duplicate_email",
          message: `Row ${row.rowNumber}: email "${email}" is also used in row ${first}. Replies from this address cannot be matched to one guest automatically.`,
        });
      else seenEmails.set(key, row.rowNumber);
    }
    if (rowOk && vip !== null) guests.push({ guestId, name, email, vip, rowNumber: row.rowNumber });
  }
  if (dataRows === 0)
    issues.add({
      severity: "error",
      sheet: "Guests",
      code: "empty_guest_list",
      message: "The Guests sheet has no guest rows. Add at least one guest.",
    });
  return guests;
}

/**
 * Validates every event row. The Guests sheet carries no event id, so every guest belongs to whichever event the operator
 * activates. Valid rows become selectable events. A broken row is an error only when no row is usable; otherwise it is a warning and is
 * skipped, so one bad row in a long event sheet does not block the whole workbook.
 */
export function validateEvents(table: RawTable, issues: IssueList): EventConfig[] {
  const cols = mapColumns(table, EVENT_COLUMNS, "Event", issues);
  if (!cols) return [];
  const dataRows = table.rows.filter(
    (r) => !EVENT_COLUMNS.every((c) => isBlank(r.cells[cols.get(c) as number])),
  );
  if (dataRows.length === 0) {
    issues.add({
      severity: "error",
      sheet: "Event",
      code: "missing_event_row",
      message: "The Event sheet has no event row. Add one row with the event configuration.",
    });
    return [];
  }
  const events: EventConfig[] = [];
  const problems: WorkbookIssue[] = [];
  const seenIds = new Set<string>();
  for (const row of dataRows) {
    const cell = (c: string) => row.cells[cols.get(c) as number];
    const rowProblems: WorkbookIssue[] = [];
    const err = (column: string, code: string, message: string) =>
      rowProblems.push({
        severity: "error",
        sheet: "Event",
        row: row.rowNumber,
        column,
        code,
        message,
      });
    const eventId = text(cell("event_id"));
    const eventName = text(cell("event_name"));
    const hostEmail = text(cell("host_email"));
    if (!eventId) err("event_id", "missing_event_id", `Row ${row.rowNumber}: event_id is missing.`);
    if (!eventName)
      err("event_name", "missing_event_name", `Row ${row.rowNumber}: event_name is missing.`);
    if (!hostEmail)
      err("host_email", "missing_host_email", `Row ${row.rowNumber}: host_email is missing.`);
    else if (!isValidEmail(hostEmail))
      err(
        "host_email",
        "invalid_host_email",
        `Row ${row.rowNumber}: host_email "${hostEmail.slice(0, 80)}" is not a valid email address.`,
      );
    const capacity = parsePositiveInteger(cell("venue_capacity"));
    if (capacity === null || capacity > LIMITS.maxCapacity)
      err(
        "venue_capacity",
        "invalid_capacity",
        `Row ${row.rowNumber}: venue_capacity "${text(cell("venue_capacity")).slice(0, 40)}" must be a whole number between 1 and ${LIMITS.maxCapacity}.`,
      );
    const gap = parsePositiveInteger(cell("reminder_gap_minutes"));
    if (gap === null || gap > LIMITS.maxMinutes)
      err(
        "reminder_gap_minutes",
        "invalid_reminder_gap",
        `Row ${row.rowNumber}: reminder_gap_minutes "${text(cell("reminder_gap_minutes")).slice(0, 40)}" must be a whole number of minutes greater than 0.`,
      );
    const windowMinutes = parsePositiveInteger(cell("rsvp_window_minutes"));
    if (windowMinutes === null || windowMinutes > LIMITS.maxMinutes)
      err(
        "rsvp_window_minutes",
        "invalid_rsvp_window",
        `Row ${row.rowNumber}: rsvp_window_minutes "${text(cell("rsvp_window_minutes")).slice(0, 40)}" must be a whole number of minutes greater than 0.`,
      );
    if (eventId && seenIds.has(eventId.toLowerCase()))
      err(
        "event_id",
        "duplicate_event_id",
        `Row ${row.rowNumber}: event_id "${eventId}" duplicates an earlier event row.`,
      );
    if (rowProblems.length > 0 || capacity === null || gap === null || windowMinutes === null) {
      problems.push(...rowProblems);
      continue;
    }
    seenIds.add(eventId.toLowerCase());
    events.push({
      eventId,
      eventName,
      venueCapacity: capacity,
      hostEmail,
      reminderGapMinutes: gap,
      rsvpWindowMinutes: windowMinutes,
    });
  }
  if (events.length === 0) {
    for (const p of problems) issues.add(p);
    return [];
  }
  for (const p of problems)
    issues.add({ ...p, severity: "warning", message: `${p.message} This event row was skipped.` });
  if (events.length > 1)
    issues.add({
      severity: "warning",
      sheet: "Event",
      code: "multiple_events",
      message: `The Event sheet lists ${events.length} usable events. Guests carry no event id, so choose which event to run: every guest in the Guests sheet is invited to it.`,
    });
  return events;
}

export interface WorkbookTables {
  guests: RawTable | null;
  event: RawTable | null;
}

/** Validates both tables. ok is true only when there is no error, a valid event and at least one valid guest. */
export function validateWorkbookTables(tables: WorkbookTables): WorkbookParseResult {
  const issues = new IssueList();
  if (!tables.guests)
    issues.add({
      severity: "error",
      sheet: "Workbook",
      code: "missing_sheet",
      message:
        'The workbook has no sheet named "Guests". Name the tabs Guests and Event, or give them the standard column headers.',
    });
  if (!tables.event)
    issues.add({
      severity: "error",
      sheet: "Workbook",
      code: "missing_sheet",
      message:
        'The workbook has no sheet named "Event". Name the tabs Guests and Event, or give them the standard column headers.',
    });
  const guests = tables.guests ? validateGuests(tables.guests, issues) : [];
  const events = tables.event ? validateEvents(tables.event, issues) : [];
  const list = issues.finish();
  const hasError = list.some((i) => i.severity === "error");
  return {
    ok: !hasError && events.length > 0 && guests.length > 0,
    event: hasError ? null : (events[0] ?? null),
    events: hasError ? [] : events,
    guests: hasError ? [] : guests,
    issues: list,
  };
}
