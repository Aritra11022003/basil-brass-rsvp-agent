import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseWorkbookBuffer } from "@/lib/rsvp/workbook";
import { validateWorkbookTables, type RawTable } from "@/lib/rsvp/workbook-validate";

const table = (headers: string[], rows: unknown[][]): RawTable => ({
  headers,
  rows: rows.map((cells, i) => ({ rowNumber: i + 2, cells })),
});
const GH = ["guest_id", "name", "email", "vip"];
const EH = [
  "event_id",
  "event_name",
  "venue_capacity",
  "host_email",
  "reminder_gap_minutes",
  "rsvp_window_minutes",
];
const goodEvent = ["EV-1", "Dinner", 50, "host@example.com", 15, 45];
const run = (guests: unknown[][], events: unknown[][] = [goodEvent]) =>
  validateWorkbookTables({ guests: table(GH, guests), event: table(EH, events) });

describe("workbook validation (pure)", () => {
  it("accepts the official value styles: Yes/No vip, numeric ids, mixed header case", () => {
    const r = validateWorkbookTables({
      guests: table(
        ["Guest ID", "NAME", " Email ", "VIP"],
        [
          [1001, "A B", "a@example.com", "Yes"],
          ["G2", "C D", "c@example.com", "No"],
        ],
      ),
      event: table(EH, [goodEvent]),
    });
    expect(r.ok).toBe(true);
    expect(r.guests.map((g) => [g.guestId, g.vip])).toEqual([
      ["1001", true],
      ["G2", false],
    ]);
  });

  it("reports every problem with row numbers, not just the first", () => {
    const r = run([
      ["G1", "", "bad", "maybe"],
      ["G1", "Dup", "dup@example.com", "TRUE"],
      ["", "No Id", "x@example.com", "FALSE"],
    ]);
    expect(r.ok).toBe(false);
    const codes = r.issues.filter((i) => i.severity === "error").map((i) => i.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        "missing_name",
        "invalid_email",
        "invalid_vip",
        "duplicate_guest_id",
        "missing_guest_id",
      ]),
    );
    expect(r.issues.every((i) => i.severity === "warning" || i.row !== undefined)).toBe(true);
    expect(r.guests).toEqual([]);
  });

  it("treats duplicate emails as a warning and blank vip as non-VIP with a warning", () => {
    const r = run([
      ["G1", "A", "same@example.com", "TRUE"],
      ["G2", "B", "SAME@example.com", ""],
    ]);
    expect(r.ok).toBe(true);
    expect(r.issues.map((i) => i.code).sort()).toEqual(["blank_vip", "duplicate_email"]);
    expect(r.guests[1].vip).toBe(false);
  });

  it("skips empty rows and rejects an empty guest list", () => {
    expect(
      run([
        ["G1", "A", "a@example.com", "no"],
        [null, null, null, null],
        ["", "", "", ""],
      ]).guests,
    ).toHaveLength(1);
    const empty = run([[null, null, null, null]]);
    expect(empty.ok).toBe(false);
    expect(empty.issues[0].code).toBe("empty_guest_list");
  });

  it("rejects missing sheets and missing columns", () => {
    expect(validateWorkbookTables({ guests: null, event: null }).issues.map((i) => i.code)).toEqual(
      ["missing_sheet", "missing_sheet"],
    );
    const r = validateWorkbookTables({
      guests: table(["guest_id", "name"], [["G1", "A"]]),
      event: table(EH.slice(0, 4), [["E", "N", 1, "h@example.com"]]),
    });
    expect(r.ok).toBe(false);
    expect(r.issues.filter((i) => i.code === "missing_column").map((i) => i.column)).toEqual([
      "email",
      "vip",
      "reminder_gap_minutes",
      "rsvp_window_minutes",
    ]);
  });

  it.each([
    [0, "invalid_capacity"],
    [-5, "invalid_capacity"],
    [12.5, "invalid_capacity"],
    ["many", "invalid_capacity"],
    [null, "invalid_capacity"],
  ])("rejects venue_capacity %s", (value, code) => {
    const r = run(
      [["G1", "A", "a@example.com", "no"]],
      [["E", "N", value, "h@example.com", 15, 45]],
    );
    expect(r.ok).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain(code);
  });

  it("rejects bad reminder gap, window and host email, and a missing event row", () => {
    const r = run([["G1", "A", "a@example.com", "no"]], [["E", "N", 10, "nope", 0, -1]]);
    expect(r.issues.map((i) => i.code).sort()).toEqual([
      "invalid_host_email",
      "invalid_reminder_gap",
      "invalid_rsvp_window",
    ]);
    expect(run([["G1", "A", "a@example.com", "no"]], []).issues.map((i) => i.code)).toContain(
      "missing_event_row",
    );
  });

  it("offers every usable event when the Event sheet lists several, and skips broken rows with a warning", () => {
    const r = run(
      [["G1", "A", "a@example.com", "no"]],
      [
        goodEvent,
        ["EV-2", "Second", 20, "h@example.com", 30, 90],
        ["EV-3", "Broken", 0, "h@example.com", 30, 90],
      ],
    );
    expect(r.ok).toBe(true);
    expect(r.events.map((e) => e.eventId)).toEqual(["EV-1", "EV-2"]);
    expect(r.event?.eventId).toBe("EV-1");
    expect(r.issues.map((i) => i.code).sort()).toEqual(["invalid_capacity", "multiple_events"]);
  });
});

describe("workbook file handling", () => {
  it("never throws on hostile input and always explains", async () => {
    for (const bytes of [
      new Uint8Array(0),
      new Uint8Array([1, 2, 3]),
      new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9, 9]),
      new Uint8Array(5 * 1024 * 1024),
    ]) {
      const r = await parseWorkbookBuffer(bytes);
      expect(r.ok).toBe(false);
      expect(r.issues[0].message.length).toBeGreaterThan(10);
    }
  });
});

// Optional: runs only when OFFICIAL_WORKBOOK_DIR points at the examiner's template files. Not part of the default run.
const officialDir = process.env.OFFICIAL_WORKBOOK_DIR;
describe.skipIf(!officialDir)("official template workbooks (optional, local files)", () => {
  const read = (name: string) =>
    new Uint8Array(readFileSync(path.join(officialDir as string, name)));
  it("parses the single-guest template", async () => {
    const f = "BasilBrass_Input_Template.xlsx";
    if (!existsSync(path.join(officialDir as string, f))) return;
    const r = await parseWorkbookBuffer(read(f));
    expect(r.ok).toBe(true);
    expect(r.guests).toHaveLength(1);
    expect(r.guests[0].vip).toBe(true);
    expect(r.event?.venueCapacity).toBe(60);
  });
  it("parses the 500-guest workbook and offers its events", async () => {
    const f = "BasilBrass_Input_Template_500_Guests_Events.xlsx";
    if (!existsSync(path.join(officialDir as string, f))) return;
    const r = await parseWorkbookBuffer(read(f));
    expect(r.ok).toBe(true);
    expect(r.guests).toHaveLength(500);
    expect(r.events.length).toBeGreaterThan(1);
  });
});

describe("sheet names are not a guardrail", () => {
  async function book(guestsName: string, eventName: string) {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const g = wb.addWorksheet(guestsName);
    g.addRow(["guest_id", "name", "email", "vip"]);
    g.addRow(["G1", "Asha", "asha@guests.basilbrass-fixture.dev", "No"]);
    const e = wb.addWorksheet(eventName);
    e.addRow([
      "event_id",
      "event_name",
      "venue_capacity",
      "host_email",
      "reminder_gap_minutes",
      "rsvp_window_minutes",
    ]);
    e.addRow(["EV-S", "Sheet Dinner", 5, "host@guests.basilbrass-fixture.dev", 30, 120]);
    return new Uint8Array(await wb.xlsx.writeBuffer());
  }
  it.each([
    ["guests", "events"],
    ["Guest List", "Event Details"],
    ["GUESTS", "EVENT"],
    ["Sheet1", "Sheet2"],
  ])("accepts tabs named %s and %s", async (g, e) => {
    const r = await parseWorkbookBuffer(await book(g, e));
    expect(r.ok).toBe(true);
    expect(r.event?.eventId).toBe("EV-S");
    expect(r.guests).toHaveLength(1);
  });
});
