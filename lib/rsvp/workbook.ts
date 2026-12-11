import "server-only";
import ExcelJS from "exceljs";
import type { WorkbookParseResult } from "./types";
import { validateWorkbookTables, type RawTable, type RawRow } from "./workbook-validate";
import { DEMO_EVENT, DEMO_GUESTS } from "./demo-scenario";
import { safeUnzip } from "./zip-guard";

// Reads an .xlsx workbook held in memory and validates it. Nothing is written to disk or logged.
// Server-only: the browser never loads the Excel library.

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // below the 4.5 MB platform body limit
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

function fail(code: string, message: string): WorkbookParseResult {
  return {
    ok: false,
    event: null,
    events: [],
    guests: [],
    issues: [{ severity: "error", sheet: "Workbook", code, message }],
  };
}

/** Normalises an ExcelJS cell value (rich text, hyperlinks, formulas, dates) to a plain value. */
export function cellToPlain(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    const v = value as Record<string, unknown>;
    if (Array.isArray(v.richText))
      return (v.richText as Array<{ text?: string }>).map((p) => p.text ?? "").join("");
    if ("text" in v && v.text !== undefined) return cellToPlain(v.text);
    if ("result" in v) return cellToPlain(v.result);
    if ("error" in v) return null;
    return null;
  }
  return value;
}

function readTable(sheet: ExcelJS.Worksheet): RawTable {
  const rows: RawRow[] = [];
  let headers: unknown[] | null = null;
  const columnCount = Math.min(sheet.columnCount || 0, 64);
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const cells: unknown[] = [];
    for (let c = 1; c <= columnCount; c += 1) cells.push(cellToPlain(row.getCell(c).value));
    if (headers === null) {
      headers = cells;
      return;
    }
    rows.push({ rowNumber, cells });
  });
  return { headers: headers ?? [], rows };
}

/** "Guests", "guests", "Guest List", "GUEST_LIST" and "events" all normalise to a comparable key. */
function sheetKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(/(list|sheet|tab)$/, "")
    .replace(/s$/, "");
}

function headerNames(ws: ExcelJS.Worksheet): Set<string> {
  const out = new Set<string>();
  ws.getRow(1).eachCell((cell) =>
    out.add(
      String(cellToPlain(cell.value) ?? "")
        .trim()
        .toLowerCase(),
    ),
  );
  return out;
}

/**
 * Finds a sheet by name, ignoring case, plurals and spacing ("guests", "Events", "Guest List"). When no name matches, the sheet is recognised by its
 * columns instead, so a file with differently named tabs still works: the guest sheet has `email` and `name` columns, the event sheet has `event_id`.
 */
function findSheet(workbook: ExcelJS.Workbook, name: string): ExcelJS.Worksheet | null {
  const wanted = sheetKey(name);
  const byName = workbook.worksheets.find((s) => sheetKey(s.name) === wanted);
  if (byName) return byName;
  const wantsEvent = wanted === "event";
  return (
    workbook.worksheets.find((s) => {
      const h = headerNames(s);
      return wantsEvent ? h.has("event_id") : h.has("email") && h.has("name") && !h.has("event_id");
    }) ?? null
  );
}

/** Parses and validates a workbook. Never throws: every failure is returned as an understandable issue. */
export async function parseWorkbookBuffer(
  input: ArrayBuffer | Uint8Array,
): Promise<WorkbookParseResult> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength === 0) return fail("empty_file", "The uploaded file is empty.");
  if (bytes.byteLength > MAX_UPLOAD_BYTES)
    return fail(
      "file_too_large",
      `The file is larger than ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB, which this tool does not accept.`,
    );
  if (!ZIP_MAGIC.every((b, i) => bytes[i] === b))
    return fail(
      "not_xlsx",
      "This is not an .xlsx workbook. Upload an Excel file saved as .xlsx (older .xls, .csv and renamed files are not supported).",
    );
  // Verify and re-pack the archive with real, capped decompression. The Excel library only ever loads the verified copy.
  const archive = await safeUnzip(bytes);
  if (!archive.ok && archive.corrupt)
    return fail(
      "corrupt_workbook",
      "The workbook could not be opened. The file looks corrupt or is not a valid Excel workbook. Re-save it from Excel and try again.",
    );
  if (!archive.ok)
    return fail(
      "unsafe_archive",
      `This file cannot be processed safely: ${archive.reason}. Upload a normal Excel workbook saved as .xlsx.`,
    );
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(archive.bytes) as unknown as ExcelJS.Buffer);
  } catch {
    return fail(
      "corrupt_workbook",
      "The workbook could not be opened. The file looks corrupt or is not a valid Excel workbook. Re-save it from Excel and try again.",
    );
  }
  try {
    const guests = findSheet(workbook, "Guests");
    const event = findSheet(workbook, "Event");
    return validateWorkbookTables({
      guests: guests ? readTable(guests) : null,
      event: event ? readTable(event) : null,
    });
  } catch {
    return fail(
      "unreadable_workbook",
      "The workbook structure could not be read. Re-save it from Excel and try again.",
    );
  }
}

// ---- synthetic sample / template generator ------------------------------------------------------------------------

const FIRST = [
  "Aarav",
  "Meera",
  "Rohan",
  "Isha",
  "Kabir",
  "Naina",
  "Vivaan",
  "Anika",
  "Arjun",
  "Diya",
  "Neil",
  "Tara",
  "Sameer",
  "Riya",
  "Dev",
  "Pooja",
  "Karan",
  "Sanya",
  "Yash",
  "Mira",
];
const LAST = [
  "Menon",
  "Rao",
  "Naik",
  "Bhatt",
  "Sethi",
  "Sharma",
  "Joshi",
  "Gokhale",
  "Mehta",
  "Patil",
  "Banerjee",
  "Kulkarni",
  "Chopra",
  "Shah",
  "Deshmukh",
  "Nair",
  "Pillai",
  "Iyer",
  "Verma",
  "Kapoor",
];

export interface SampleOptions {
  guests: number;
  capacity?: number;
  /** Every n-th guest is VIP. Default 7. */
  vipEvery?: number;
}

/** Builds a synthetic, reproducible workbook in the official format (example.com addresses only). */
export async function buildSampleWorkbook(options: SampleOptions): Promise<Buffer> {
  const guests = Math.max(1, Math.min(5000, Math.floor(options.guests)));
  const capacity = options.capacity ?? Math.max(1, Math.round(guests * 0.8));
  const vipEvery = options.vipEvery ?? 7;
  const wb = new ExcelJS.Workbook();
  const g = wb.addWorksheet("Guests");
  g.addRow(["guest_id", "name", "email", "vip"]);
  for (let i = 0; i < guests; i += 1) {
    const first = FIRST[i % FIRST.length];
    const last = LAST[Math.floor(i / FIRST.length) % LAST.length];
    const id = `G${String(i + 1).padStart(4, "0")}`;
    g.addRow([
      id,
      `${first} ${last}`,
      `${first}.${last}.${i + 1}@example.com`.toLowerCase(),
      vipEvery > 0 && (i + 1) % vipEvery === 0,
    ]);
  }
  const e = wb.addWorksheet("Event");
  e.addRow([
    "event_id",
    "event_name",
    "venue_capacity",
    "host_email",
    "reminder_gap_minutes",
    "rsvp_window_minutes",
  ]);
  e.addRow(["EV-DEMO", "Synthetic Demo Dinner", capacity, "host@example.com", 30, 120]);
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

/** The synthetic assignment demonstration workbook (see demo-scenario.ts): 20 guests, three VIPs, capacity 14, one Event row. Official format. */
export async function buildDemoWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const g = wb.addWorksheet("Guests");
  g.addRow(["guest_id", "name", "email", "vip"]);
  for (const x of DEMO_GUESTS) g.addRow([x.guestId, x.name, x.email, x.vip]);
  const e = wb.addWorksheet("Event");
  e.addRow([
    "event_id",
    "event_name",
    "venue_capacity",
    "host_email",
    "reminder_gap_minutes",
    "rsvp_window_minutes",
  ]);
  e.addRow([
    DEMO_EVENT.eventId,
    DEMO_EVENT.eventName,
    DEMO_EVENT.venueCapacity,
    DEMO_EVENT.hostEmail,
    DEMO_EVENT.reminderGapMinutes,
    DEMO_EVENT.rsvpWindowMinutes,
  ]);
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}
