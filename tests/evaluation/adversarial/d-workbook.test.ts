import { randomBytes } from "node:crypto";
import ExcelJS from "exceljs";
import { describe, it } from "vitest";
import { activateEvent } from "@/lib/rsvp/engine";
import { buildSampleWorkbook, parseWorkbookBuffer } from "@/lib/rsvp/workbook";
import { check, writeResultsAfterAll } from "./harness";

// Category D: workbook validation, through the real parser (ExcelJS, ZIP verification, validation). A bad file must be explained and must never reach
// activation: every failing case asserts ok=false, a plain error message that names the problem, and that no event or guest list is offered.

writeResultsAfterAll("d-workbook");

const GH = ["guest_id", "name", "email", "vip"];
const EH = [
  "event_id",
  "event_name",
  "venue_capacity",
  "host_email",
  "reminder_gap_minutes",
  "rsvp_window_minutes",
];
const goodGuests = [
  ["G001", "Neha Joshi", "neha@example.com", "Yes"],
  ["G002", "Rohan Nair", "rohan@example.com", "No"],
];
const goodEvent = [["EV-01", "Annual Client Dinner", 60, "host@example.com", 15, 45]];

async function wb(
  o: {
    guests?: unknown[][] | null;
    event?: unknown[][] | null;
    gh?: string[];
    eh?: string[];
    extraSheet?: boolean;
  } = {},
) {
  const book = new ExcelJS.Workbook();
  if (o.guests !== null) {
    const g = book.addWorksheet("Guests");
    g.addRow(o.gh ?? GH);
    for (const r of o.guests ?? goodGuests) g.addRow(r);
  }
  if (o.event !== null) {
    const e = book.addWorksheet("Event");
    e.addRow(o.eh ?? EH);
    for (const r of o.event ?? goodEvent) e.addRow(r);
  }
  if (o.extraSheet) book.addWorksheet("Notes").addRow(["anything", "else"]);
  return Buffer.from(await book.xlsx.writeBuffer());
}

type R = Awaited<ReturnType<typeof parseWorkbookBuffer>>;
const errors = (r: R) => r.issues.filter((i) => i.severity === "error");
const msgs = (r: R) =>
  errors(r)
    .map((i) => `${i.sheet}${i.row ? ` row ${i.row}` : ""}: ${i.message}`)
    .join(" | ");

const rejects: Array<{
  id: string;
  desc: string;
  build: () => Promise<Uint8Array>;
  expect: RegExp;
  traces?: string;
}> = [
  { id: "D02", desc: "empty file", build: async () => new Uint8Array(0), expect: /empty/i },
  {
    id: "D03",
    desc: "wrong file type (plain text)",
    build: async () => Buffer.from("hello, this is not a workbook"),
    expect: /not an? \.?xlsx|xlsx/i,
  },
  {
    id: "D04",
    desc: "CSV bytes",
    build: async () => Buffer.from("guest_id,name,email,vip\nG001,A,a@example.com,No\n"),
    expect: /xlsx/i,
  },
  {
    id: "D05",
    desc: "corrupt ZIP (PK header, garbage)",
    build: async () => Buffer.concat([Buffer.from("PK\u0003\u0004"), randomBytes(4000)]),
    expect: /corrupt|could not be opened|valid/i,
  },
  {
    id: "D06",
    desc: "truncated workbook",
    build: async () => (await wb()).subarray(0, 800),
    expect: /corrupt|could not be opened|valid/i,
  },
  {
    id: "D07",
    desc: "missing Guests sheet",
    build: () => wb({ guests: null }),
    expect: /guests/i,
    traces: "E16",
  },
  {
    id: "D08",
    desc: "missing Event sheet",
    build: () => wb({ event: null }),
    expect: /event/i,
    traces: "E16",
  },
  {
    id: "D09",
    desc: "Guests sheet without the email column",
    build: () => wb({ gh: ["guest_id", "name", "vip"], guests: [["G001", "A", "No"]] }),
    expect: /email/i,
  },
  {
    id: "D10",
    desc: "Event sheet without host_email",
    build: () =>
      wb({ eh: EH.filter((h) => h !== "host_email"), event: [["EV-01", "X", 10, 15, 45]] }),
    expect: /host_email|host email/i,
    traces: "E16",
  },
  {
    id: "D11",
    desc: "duplicate guest ids",
    build: () =>
      wb({
        guests: [
          ["G001", "A", "a@example.com", "No"],
          ["G001", "B", "b@example.com", "No"],
        ],
      }),
    expect: /duplicate/i,
  },
  {
    id: "D12",
    desc: "empty guest name",
    build: () => wb({ guests: [["G001", "", "a@example.com", "No"]] }),
    expect: /name/i,
  },
  {
    id: "D13",
    desc: "guest with no email",
    build: () => wb({ guests: [["G001", "A", "", "No"]] }),
    expect: /email/i,
    traces: "E16",
  },
  {
    id: "D14",
    desc: "invalid email (no @)",
    build: () => wb({ guests: [["G001", "A", "not-an-email", "No"]] }),
    expect: /email/i,
  },
  {
    id: "D15",
    desc: "invalid email (two @)",
    build: () => wb({ guests: [["G001", "A", "a@@example.com", "No"]] }),
    expect: /email/i,
  },
  {
    id: "D16",
    desc: "invalid email (spaces)",
    build: () => wb({ guests: [["G001", "A", "a b@example.com", "No"]] }),
    expect: /email/i,
  },
  {
    id: "D17",
    desc: "invalid email (no domain dot)",
    build: () => wb({ guests: [["G001", "A", "a@example", "No"]] }),
    expect: /email/i,
  },
  {
    id: "D18",
    desc: "capacity zero",
    build: () => wb({ event: [["EV-01", "X", 0, "host@example.com", 15, 45]] }),
    expect: /capacity/i,
  },
  {
    id: "D19",
    desc: "capacity negative",
    build: () => wb({ event: [["EV-01", "X", -5, "host@example.com", 15, 45]] }),
    expect: /capacity/i,
  },
  {
    id: "D20",
    desc: "capacity not a number",
    build: () => wb({ event: [["EV-01", "X", "ten", "host@example.com", 15, 45]] }),
    expect: /capacity/i,
  },
  {
    id: "D21",
    desc: "capacity with a fraction",
    build: () => wb({ event: [["EV-01", "X", 10.5, "host@example.com", 15, 45]] }),
    expect: /capacity/i,
  },
  {
    id: "D22",
    desc: "reminder gap zero",
    build: () => wb({ event: [["EV-01", "X", 10, "host@example.com", 0, 45]] }),
    expect: /reminder/i,
  },
  {
    id: "D23",
    desc: "reminder gap negative",
    build: () => wb({ event: [["EV-01", "X", 10, "host@example.com", -15, 45]] }),
    expect: /reminder/i,
  },
  {
    id: "D24",
    desc: "RSVP window zero",
    build: () => wb({ event: [["EV-01", "X", 10, "host@example.com", 15, 0]] }),
    expect: /window/i,
  },
  {
    id: "D25",
    desc: "RSVP window negative",
    build: () => wb({ event: [["EV-01", "X", 10, "host@example.com", 15, -45]] }),
    expect: /window/i,
  },
  {
    id: "D26",
    desc: "event with no host email",
    build: () => wb({ event: [["EV-01", "X", 10, "", 15, 45]] }),
    expect: /host/i,
    traces: "E16",
  },
  {
    id: "D27",
    desc: "event with an invalid host email",
    build: () => wb({ event: [["EV-01", "X", 10, "host-at-example", 15, 45]] }),
    expect: /host/i,
  },
  {
    id: "D28",
    desc: "empty guest list",
    build: () => wb({ guests: [] }),
    expect: /no guests|empty|at least one/i,
    traces: "E16",
  },
  { id: "D29", desc: "no Event row", build: () => wb({ event: [] }), expect: /event/i },
  {
    id: "D30",
    desc: "missing event id",
    build: () => wb({ event: [["", "X", 10, "host@example.com", 15, 45]] }),
    expect: /event_id|event id/i,
  },
  {
    id: "D31",
    desc: "invalid VIP value",
    build: () => wb({ guests: [["G001", "A", "a@example.com", "perhaps"]] }),
    expect: /vip/i,
  },
  {
    id: "D32",
    desc: "missing guest id",
    build: () => wb({ guests: [["", "A", "a@example.com", "No"]] }),
    expect: /guest_id|guest id|id/i,
  },
  {
    id: "D33",
    desc: "5,001 guests (over the limit)",
    build: () =>
      buildSampleWorkbook({ guests: 5000 }).then(async () =>
        wb({
          guests: Array.from({ length: 5001 }, (_, i) => [
            `G${i}`,
            `N${i}`,
            `n${i}@example.com`,
            "No",
          ]),
        }),
      ),
    expect: /5,?000|too many|limit/i,
  },
];

describe("D: workbook validation, bad files are explained and never reach guests", () => {
  for (const c of rejects) {
    it(`${c.id}: ${c.desc}`, async () => {
      const r = await parseWorkbookBuffer(await c.build());
      const text = msgs(r);
      const pass =
        r.ok === false &&
        r.event === null &&
        r.events.length === 0 &&
        errors(r).length > 0 &&
        c.expect.test(text) &&
        errors(r).every((i) => i.message.length > 12);
      check({
        id: c.id,
        category: "D",
        description: c.desc,
        traces: c.traces ?? "E16",
        expected: `ok=false, no event offered, message matching ${c.expect}`,
        actual: `ok=${r.ok} event=${r.event ? "offered" : "none"} :: ${text.slice(0, 160)}`,
        pass,
      });
    });
  }
});

const accepts: Array<{
  id: string;
  desc: string;
  build: () => Promise<Uint8Array>;
  verify: (r: R) => boolean;
  traces?: string;
}> = [
  {
    id: "D40",
    desc: "valid workbook (the template's own values)",
    build: () => wb(),
    verify: (r) =>
      r.ok &&
      r.guests.length === 2 &&
      r.event?.venueCapacity === 60 &&
      r.event.reminderGapMinutes === 15 &&
      r.event.rsvpWindowMinutes === 45 &&
      r.guests[0].vip === true &&
      r.guests[1].vip === false,
  },
  {
    id: "D41",
    desc: "unexpected extra columns are ignored",
    build: () =>
      wb({
        gh: [...GH, "dietary_notes", "phone"],
        guests: [["G001", "A", "a@example.com", "No", "x", "y"]],
      }),
    verify: (r) => r.ok && r.guests.length === 1,
  },
  {
    id: "D42",
    desc: "extra sheets are ignored",
    build: () => wb({ extraSheet: true }),
    verify: (r) => r.ok && r.guests.length === 2,
  },
  {
    id: "D43",
    desc: "header case and spacing variants",
    build: () =>
      wb({
        gh: ["Guest ID", "NAME", " Email ", "VIP"],
        eh: [
          "Event ID",
          "Event Name",
          "Venue Capacity",
          "Host Email",
          "Reminder Gap Minutes",
          "RSVP Window Minutes",
        ],
      }),
    verify: (r) => r.ok && r.guests.length === 2,
  },
  {
    id: "D44",
    desc: "VIP accepted as Yes/No/TRUE/FALSE/1/0/blank",
    build: () =>
      wb({
        guests: [
          ["G1", "A", "a@example.com", "Yes"],
          ["G2", "B", "b@example.com", "No"],
          ["G3", "C", "c@example.com", true],
          ["G4", "D", "d@example.com", false],
          ["G5", "E", "e@example.com", 1],
          ["G6", "F", "f@example.com", 0],
          ["G7", "G", "g@example.com", ""],
        ],
      }),
    verify: (r) =>
      r.ok && r.guests.map((g) => g.vip).join() === "true,false,true,false,true,false,false",
  },
  {
    id: "D45",
    desc: "several Event rows: the operator may choose (R9)",
    build: () =>
      wb({
        event: [
          ["EV-01", "A", 10, "h1@example.com", 15, 45],
          ["EV-02", "B", 20, "h2@example.com", 30, 90],
        ],
      }),
    verify: (r) => r.ok && r.events.length === 2 && r.events[1].eventId === "EV-02",
  },
  {
    id: "D46",
    desc: "blank rows between guests are ignored",
    build: () =>
      wb({
        guests: [
          ["G001", "A", "a@example.com", "No"],
          [null, null, null, null],
          ["G002", "B", "b@example.com", "No"],
        ],
      }),
    verify: (r) => r.ok && r.guests.length === 2,
  },
  {
    id: "D47",
    desc: "numeric guest ids are kept as text",
    build: () =>
      wb({
        guests: [
          [1, "A", "a@example.com", "No"],
          [2, "B", "b@example.com", "No"],
        ],
      }),
    verify: (r) => r.ok && r.guests.map((g) => g.guestId).join() === "1,2",
  },
  {
    id: "D48",
    desc: "unicode names and emails",
    build: () =>
      wb({
        guests: [
          ["G001", "Zoë Müller", "zoe@example.com", "No"],
          ["G002", "रोहन नायर", "rohan@example.com", "No"],
          ["G003", "李雷", "lilei@example.com", "No"],
        ],
      }),
    verify: (r) => r.ok && r.guests[1].name === "रोहन नायर",
  },
  {
    id: "D49",
    desc: "duplicate emails are a warning, not an error (the brief does not forbid them)",
    build: () =>
      wb({
        guests: [
          ["G001", "A", "same@example.com", "No"],
          ["G002", "B", "same@example.com", "No"],
        ],
      }),
    verify: (r) => r.ok && r.issues.some((i) => i.severity === "warning"),
  },
  {
    id: "D50",
    desc: "5,000 guests (the stated maximum) load completely",
    build: () => buildSampleWorkbook({ guests: 5000 }),
    verify: (r) => r.ok && r.guests.length === 5000,
  },
  {
    id: "D51",
    desc: "the official 500-guest style file: 500 events, operator chooses",
    build: async () =>
      wb({
        event: Array.from({ length: 500 }, (_, i) => [
          `EVT-${i + 1}`,
          `Event ${i + 1}`,
          250,
          `host${i}@example.com`,
          30,
          90,
        ]),
      }),
    verify: (r) => r.ok && r.events.length === 500,
  },
  {
    id: "D52",
    desc: "a one-guest event",
    build: () => wb({ guests: [["G001", "Solo", "solo@example.com", "Yes"]] }),
    verify: (r) => r.ok && r.guests.length === 1 && r.guests[0].vip,
  },
];

describe("D: valid and tolerated workbooks", () => {
  for (const c of accepts) {
    it(`${c.id}: ${c.desc}`, async () => {
      const r = await parseWorkbookBuffer(await c.build());
      check({
        id: c.id,
        category: "D",
        description: c.desc,
        traces: c.traces ?? "E1/I1",
        expected: "accepted with the right content",
        actual: `ok=${r.ok} guests=${r.guests.length} events=${r.events.length} ${msgs(r).slice(0, 120)}`,
        pass: c.verify(r),
      });
    }, 60_000);
  }

  it("D53 uploading the same workbook twice gives identical parses and independent events", async () => {
    const buf = await wb();
    const a = await parseWorkbookBuffer(buf);
    const b = await parseWorkbookBuffer(buf);
    const s1 = activateEvent(a.event!, a.guests, 1000, "u1");
    const s2 = activateEvent(b.event!, b.guests, 2000, "u2");
    s1.guests[0].status = "CONFIRMED";
    check({
      id: "D53",
      category: "D",
      description: "duplicate upload",
      traces: "idempotency",
      expected: "same parse; second event untouched by the first",
      actual: `${JSON.stringify(a.guests) === JSON.stringify(b.guests)} ${s2.guests[0].status}`,
      pass:
        JSON.stringify(a.guests) === JSON.stringify(b.guests) &&
        s2.guests[0].status === "INVITED" &&
        s1.messages.length === s2.messages.length,
    });
  });

  it("D54 a rejected workbook produces no invitations: nothing can be activated from it", async () => {
    const r = await parseWorkbookBuffer(await wb({ guests: [["G001", "A", "", "No"]] }));
    check({
      id: "D54",
      category: "D",
      description: "nothing goes to guests",
      traces: "E16",
      expected: "no event and no guests offered for activation",
      actual: `event=${r.event} events=${r.events.length}`,
      pass: !r.ok && r.event === null && r.events.length === 0,
    });
  });

  it("D55 every problem is reported, not only the first", async () => {
    const r = await parseWorkbookBuffer(
      await wb({
        guests: [
          ["G001", "", "bad", "maybe"],
          ["G001", "B", "", "No"],
        ],
        event: [["EV-01", "X", -1, "", 0, 0]],
      }),
    );
    check({
      id: "D55",
      category: "D",
      description: "all problems listed",
      traces: "E16",
      expected: ">= 6 distinct problems",
      actual: `${errors(r).length}: ${msgs(r).slice(0, 200)}`,
      pass: !r.ok && errors(r).length >= 6,
    });
  });
});
