import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { buildSampleWorkbook, parseWorkbookBuffer } from "@/lib/rsvp/workbook";

type Cell = string | number | boolean | null;

const GUEST_HEADERS = ["guest_id", "name", "email", "vip"];
const EVENT_HEADERS = [
  "event_id",
  "event_name",
  "venue_capacity",
  "host_email",
  "reminder_gap_minutes",
  "rsvp_window_minutes",
];
const GOOD_EVENT: Cell[] = ["EV-1", "Autumn Gala", 40, "host@example.org", 30, 120];

async function build(opts: {
  guestHeaders?: string[] | null;
  guests?: Cell[][];
  eventHeaders?: string[] | null;
  eventRows?: Cell[][];
  guestSheetName?: string | null;
  eventSheetName?: string | null;
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  if (opts.guestSheetName !== null) {
    const ws = wb.addWorksheet(opts.guestSheetName ?? "Guests");
    if (opts.guestHeaders !== null) ws.addRow(opts.guestHeaders ?? GUEST_HEADERS);
    for (const g of opts.guests ?? []) ws.addRow(g);
  }
  if (opts.eventSheetName !== null) {
    const ws = wb.addWorksheet(opts.eventSheetName ?? "Event");
    if (opts.eventHeaders !== null) ws.addRow(opts.eventHeaders ?? EVENT_HEADERS);
    for (const r of opts.eventRows ?? [GOOD_EVENT]) ws.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const errors = (r: Awaited<ReturnType<typeof parseWorkbookBuffer>>) =>
  r.issues.filter((i) => i.severity === "error");
const warnings = (r: Awaited<ReturnType<typeof parseWorkbookBuffer>>) =>
  r.issues.filter((i) => i.severity === "warning");

describe("sample workbook sizes", () => {
  for (const n of [1, 5, 50, 500]) {
    it(`buildSampleWorkbook ${n} guests parses cleanly`, async () => {
      const buf = await buildSampleWorkbook({
        guests: n,
        capacity: Math.max(1, Math.floor(n / 2)),
        vipEvery: 5,
      });
      const r = await parseWorkbookBuffer(buf);
      expect(r.ok).toBe(true);
      expect(errors(r)).toHaveLength(0);
      expect(r.guests).toHaveLength(n);
      expect(new Set(r.guests.map((g) => g.guestId)).size).toBe(n);
      expect(r.event?.venueCapacity).toBe(Math.max(1, Math.floor(n / 2)));
      // vipEvery 5: at least floor(n/5) vips and not everybody
      const vips = r.guests.filter((g) => g.vip).length;
      expect(vips).toBe(Math.floor(n / 5));
    });

    it(`independent ExcelJS workbook ${n} guests parses with exact data`, async () => {
      const rows: Cell[][] = [];
      for (let i = 1; i <= n; i++) {
        rows.push([`X-${i}`, `Guest Number ${i}`, `g${i}@mail.example.net`, i % 7 === 0]);
      }
      const r = await parseWorkbookBuffer(await build({ guests: rows }));
      expect(r.ok).toBe(true);
      expect(r.guests).toHaveLength(n);
      r.guests.forEach((g, idx) => {
        expect(g.guestId).toBe(`X-${idx + 1}`);
        expect(g.name).toBe(`Guest Number ${idx + 1}`);
        expect(g.email).toBe(`g${idx + 1}@mail.example.net`);
        expect(g.vip).toBe((idx + 1) % 7 === 0);
        expect(g.rowNumber).toBe(idx + 2);
      });
      expect(r.event).toMatchObject({
        eventId: "EV-1",
        eventName: "Autumn Gala",
        venueCapacity: 40,
        hostEmail: "host@example.org",
        reminderGapMinutes: 30,
        rsvpWindowMinutes: 120,
      });
    });
  }
});

describe("header variants and value coercion", () => {
  it("accepts 'Guest ID' / 'NAME' / ' Email ' / 'VIP' header variants", async () => {
    const r = await parseWorkbookBuffer(
      await build({
        guestHeaders: ["Guest ID", "NAME", " Email ", "Vip"],
        guests: [["A1", "Asha", "asha@x.org", "yes"]],
        eventHeaders: [
          "Event ID",
          "Event Name",
          "Venue Capacity",
          "Host Email",
          "Reminder Gap Minutes",
          "RSVP Window Minutes",
        ],
      }),
    );
    expect(r.ok, JSON.stringify(r.issues)).toBe(true);
    expect(r.guests[0].guestId).toBe("A1");
    expect(r.guests[0].vip).toBe(true);
  });

  it("numeric guest ids are accepted and kept as strings", async () => {
    const r = await parseWorkbookBuffer(
      await build({
        guests: [
          [101, "A", "a@x.org", false],
          [102, "B", "b@x.org", true],
        ],
      }),
    );
    expect(r.ok).toBe(true);
    expect(r.guests.map((g) => g.guestId)).toEqual(["101", "102"]);
  });

  it.each([
    ["TRUE", true],
    ["FALSE", false],
    ["true", true],
    ["false", false],
    ["yes", true],
    ["no", false],
    ["Yes", true],
    ["NO", false],
    ["1", true],
    ["0", false],
    [1, true],
    [0, false],
    [true, true],
    [false, false],
  ] as [Cell, boolean][])("vip value %s -> %s", async (raw, expected) => {
    const r = await parseWorkbookBuffer(await build({ guests: [["G1", "Pat", "pat@x.org", raw]] }));
    expect(r.ok, JSON.stringify(r.issues)).toBe(true);
    expect(r.guests[0].vip).toBe(expected);
  });

  it("blank vip -> warning and non-VIP, still ok", async () => {
    const r = await parseWorkbookBuffer(
      await build({ guests: [["G1", "Pat", "pat@x.org", null]] }),
    );
    expect(r.ok).toBe(true);
    expect(r.guests[0].vip).toBe(false);
    expect(warnings(r).length).toBeGreaterThanOrEqual(1);
    expect(errors(r)).toHaveLength(0);
  });

  it("invalid vip value is an error naming the row", async () => {
    const r = await parseWorkbookBuffer(
      await build({
        guests: [
          ["G1", "Pat", "pat@x.org", "maybe"],
          ["G2", "Q", "q@x.org", false],
        ],
      }),
    );
    expect(r.ok).toBe(false);
    const e = errors(r).find((i) => i.row === 2);
    expect(e).toBeTruthy();
    expect(e!.message.length).toBeGreaterThan(5);
  });

  it("blank rows between guests are skipped without issues", async () => {
    const r = await parseWorkbookBuffer(
      await build({
        guests: [
          ["G1", "A", "a@x.org", false],
          [null, null, null, null],
          [null, null, null, null],
          ["G2", "B", "b@x.org", true],
          [null, null, null, null],
          ["G3", "C", "c@x.org", false],
        ],
      }),
    );
    expect(r.ok, JSON.stringify(r.issues)).toBe(true);
    expect(r.guests.map((g) => g.guestId)).toEqual(["G1", "G2", "G3"]);
    expect(errors(r)).toHaveLength(0);
    // row numbers refer to the real spreadsheet rows
    expect(r.guests.map((g) => g.rowNumber)).toEqual([2, 5, 7]);
  });
});

describe("validation errors", () => {
  it("duplicate guest ids are an error with row numbers", async () => {
    const r = await parseWorkbookBuffer(
      await build({
        guests: [
          ["G1", "A", "a@x.org", false],
          ["G2", "B", "b@x.org", false],
          ["G1", "C", "c@x.org", false],
        ],
      }),
    );
    expect(r.ok).toBe(false);
    const e = errors(r);
    expect(e.length).toBeGreaterThanOrEqual(1);
    expect(e.some((i) => i.row === 4)).toBe(true);
  });

  it("duplicate emails are a WARNING, not an error", async () => {
    const r = await parseWorkbookBuffer(
      await build({
        guests: [
          ["G1", "A", "same@x.org", false],
          ["G2", "B", "SAME@x.org", false],
        ],
      }),
    );
    expect(errors(r)).toHaveLength(0);
    expect(r.ok).toBe(true);
    expect(warnings(r).length).toBeGreaterThanOrEqual(1);
    expect(r.guests).toHaveLength(2);
  });

  it("invalid email is an error", async () => {
    for (const bad of ["not-an-email", "a@", "@b.com", "a b@c.com", "plainaddress"]) {
      const r = await parseWorkbookBuffer(await build({ guests: [["G1", "A", bad, false]] }));
      expect(r.ok, bad).toBe(false);
      expect(
        errors(r).some((i) => i.row === 2),
        bad,
      ).toBe(true);
    }
  });

  it("missing email cell is an error", async () => {
    const r = await parseWorkbookBuffer(await build({ guests: [["G1", "A", null, false]] }));
    expect(r.ok).toBe(false);
  });

  it("missing name and missing id are errors", async () => {
    const r = await parseWorkbookBuffer(
      await build({
        guests: [
          ["G1", null, "a@x.org", false],
          [null, "Bee", "b@x.org", false],
        ],
      }),
    );
    expect(r.ok).toBe(false);
    const rows = new Set(errors(r).map((i) => i.row));
    expect(rows.has(2)).toBe(true);
    expect(rows.has(3)).toBe(true);
  });

  it("every error is reported, not only the first", async () => {
    const r = await parseWorkbookBuffer(
      await build({
        guests: [
          ["G1", null, "a@x.org", false],
          ["G2", "B", "bad", false],
          ["G3", "C", "c@x.org", "perhaps"],
          ["G3", "D", "d@x.org", false],
          [null, "E", "e@x.org", true],
        ],
      }),
    );
    expect(r.ok).toBe(false);
    const rows = new Set(errors(r).map((i) => i.row));
    for (const row of [2, 3, 4, 5, 6]) expect(rows.has(row), `row ${row}`).toBe(true);
    expect(errors(r).length).toBeGreaterThanOrEqual(5);
  });

  it("single problem yields exactly one error (no cascade noise)", async () => {
    const r = await parseWorkbookBuffer(
      await build({
        guests: [
          ["G1", "A", "a@x.org", false],
          ["G2", "B", "oops", false],
          ["G3", "C", "c@x.org", true],
        ],
      }),
    );
    expect(errors(r)).toHaveLength(1);
    expect(errors(r)[0].row).toBe(3);
  });

  it.each([
    ["zero", 0],
    ["negative", -5],
    ["fractional", 12.5],
    ["text", "lots"],
    ["blank", null],
    ["string fraction", "10.5"],
  ] as [string, Cell][])("invalid capacity (%s) is an error", async (_l, cap) => {
    const r = await parseWorkbookBuffer(
      await build({
        guests: [["G1", "A", "a@x.org", false]],
        eventRows: [["EV", "N", cap, "h@x.org", 30, 120]],
      }),
    );
    expect(r.ok).toBe(false);
    expect(errors(r).some((i) => i.sheet === "Event")).toBe(true);
  });

  it("capacity as numeric string '25' is accepted or clearly errored, never silently wrong", async () => {
    const r = await parseWorkbookBuffer(
      await build({
        guests: [["G1", "A", "a@x.org", false]],
        eventRows: [["EV", "N", "25", "h@x.org", 30, 120]],
      }),
    );
    if (r.ok) expect(r.event!.venueCapacity).toBe(25);
    else expect(errors(r).length).toBeGreaterThan(0);
  });

  it("invalid host email / reminder gap / window are errors", async () => {
    for (const row of [
      ["EV", "N", 10, "nothost", 30, 120],
      ["EV", "N", 10, "h@x.org", "soon", 120],
      ["EV", "N", 10, "h@x.org", 30, "later"],
      ["EV", "N", 10, "h@x.org", -1, 120],
      ["EV", "N", 10, "h@x.org", 30, 0],
    ] as Cell[][]) {
      const r = await parseWorkbookBuffer(
        await build({ guests: [["G1", "A", "a@x.org", false]], eventRows: [row] }),
      );
      expect(r.ok, JSON.stringify(row)).toBe(false);
    }
  });

  it("missing event row -> error", async () => {
    const r = await parseWorkbookBuffer(
      await build({ guests: [["G1", "A", "a@x.org", false]], eventRows: [] }),
    );
    expect(r.ok).toBe(false);
    expect(errors(r).some((i) => i.sheet === "Event")).toBe(true);
  });

  it("empty guest list -> error", async () => {
    const r = await parseWorkbookBuffer(await build({ guests: [] }));
    expect(r.ok).toBe(false);
    expect(errors(r).some((i) => i.sheet === "Guests" || i.sheet === "Workbook")).toBe(true);
  });

  it("guests sheet only blank rows -> error (empty list)", async () => {
    const r = await parseWorkbookBuffer(
      await build({
        guests: [
          [null, null, null, null],
          [null, null, null, null],
        ],
      }),
    );
    expect(r.ok).toBe(false);
  });

  it("missing 'Guests' sheet -> error mentioning Guests", async () => {
    const r = await parseWorkbookBuffer(await build({ guestSheetName: null }));
    expect(r.ok).toBe(false);
    expect(errors(r).some((i) => /guests/i.test(i.message))).toBe(true);
  });

  it("missing 'Event' sheet -> error mentioning Event", async () => {
    const r = await parseWorkbookBuffer(
      await build({ guests: [["G1", "A", "a@x.org", false]], eventSheetName: null }),
    );
    expect(r.ok).toBe(false);
    expect(errors(r).some((i) => /event/i.test(i.message))).toBe(true);
  });

  it("wrongly named sheets ('Attendees') -> error", async () => {
    const r = await parseWorkbookBuffer(
      await build({ guestSheetName: "Attendees", guests: [["G1", "A", "a@x.org", false]] }),
    );
    expect(r.ok).toBe(false);
  });

  it("wrong guest column names -> error naming the missing columns", async () => {
    const r = await parseWorkbookBuffer(
      await build({
        guestHeaders: ["id", "full_name", "mail", "is_vip"],
        guests: [["G1", "A", "a@x.org", false]],
      }),
    );
    expect(r.ok).toBe(false);
    const msg = errors(r)
      .map((e) => e.message.toLowerCase())
      .join(" | ");
    expect(msg).toMatch(/guest_id|guest id/);
    expect(msg).toMatch(/email/);
  });

  it("one missing guest column is reported specifically", async () => {
    const r = await parseWorkbookBuffer(
      await build({
        guestHeaders: ["guest_id", "name", "email"],
        guests: [["G1", "A", "a@x.org"]],
      }),
    );
    expect(r.ok).toBe(false);
    expect(errors(r).some((e) => /vip/i.test(e.message) || /vip/i.test(e.column ?? ""))).toBe(true);
  });

  it("missing event columns -> error", async () => {
    const r = await parseWorkbookBuffer(
      await build({
        guests: [["G1", "A", "a@x.org", false]],
        eventHeaders: ["event_id", "event_name", "venue_capacity", "host_email"],
        eventRows: [["EV", "N", 10, "h@x.org"]],
      }),
    );
    expect(r.ok).toBe(false);
    expect(errors(r).some((e) => /reminder|window/i.test(e.message + (e.column ?? "")))).toBe(true);
  });
});

describe("unreadable files", () => {
  const assertCleanFailure = (r: Awaited<ReturnType<typeof parseWorkbookBuffer>>) => {
    expect(r.ok).toBe(false);
    expect(r.event).toBeNull();
    expect(r.guests).toHaveLength(0);
    expect(errors(r).length).toBeGreaterThanOrEqual(1);
    expect(errors(r)[0].message.length).toBeGreaterThan(5);
  };

  it("text file renamed .xlsx", async () => {
    assertCleanFailure(
      await parseWorkbookBuffer(
        new TextEncoder().encode("guest_id,name,email,vip\nG1,A,a@x.org,no\n"),
      ),
    );
  });
  it("random bytes", async () => {
    const bytes = new Uint8Array(4096);
    let s = 12345;
    for (let i = 0; i < bytes.length; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      bytes[i] = s >>> 24;
    }
    assertCleanFailure(await parseWorkbookBuffer(bytes));
  });
  it("empty buffer", async () => {
    assertCleanFailure(await parseWorkbookBuffer(new Uint8Array(0)));
    assertCleanFailure(await parseWorkbookBuffer(new ArrayBuffer(0)));
  });
  it("truncated valid xlsx", async () => {
    const good = await build({ guests: [["G1", "A", "a@x.org", false]] });
    assertCleanFailure(await parseWorkbookBuffer(good.subarray(0, Math.floor(good.length / 3))));
  });
  it("zip header only (PK..)", async () => {
    assertCleanFailure(
      await parseWorkbookBuffer(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])),
    );
  });
  it("ArrayBuffer input works for a valid workbook", async () => {
    const good = await build({ guests: [["G1", "A", "a@x.org", false]] });
    const ab = good.buffer.slice(good.byteOffset, good.byteOffset + good.byteLength) as ArrayBuffer;
    const r = await parseWorkbookBuffer(ab);
    expect(r.ok).toBe(true);
  });
});
