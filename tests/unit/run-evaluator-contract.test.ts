import ExcelJS from "exceljs";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "@/app/api/v1/engine/[action]/route";
import { DEMO_GUESTS, DEMO_REPLIES } from "@/lib/rsvp/demo-scenario";
import { MAX_RUN_GUESTS, MAX_RUN_REPLIES } from "@/lib/rsvp/run-scenario";
import { buildDemoWorkbook, buildSampleWorkbook } from "@/lib/rsvp/workbook";
import { resetRateLimits } from "@/lib/security/rate-limit";

// Evaluator-facing contract of POST/GET /api/v1/engine/run: boundaries, the additive `summary` and `emails` fields (which must agree with the engine's own
// state), backward compatibility of the original fields, and the brief's refusal cases. Real route, real parser, real engine.

beforeEach(() => resetRateLimits());

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function run(
  bytes: Uint8Array,
  fields: {
    replies?: unknown;
    close?: boolean;
    include_state?: boolean;
    event_index?: number;
  } = {},
) {
  const f = new FormData();
  f.set("file", new File([bytes as BlobPart], "guests.xlsx"));
  if (fields.replies !== undefined) f.set("replies", JSON.stringify(fields.replies));
  if (fields.close !== undefined) f.set("close", String(fields.close));
  if (fields.include_state !== undefined) f.set("include_state", String(fields.include_state));
  if (fields.event_index !== undefined) f.set("event_index", String(fields.event_index));
  const res = await POST(
    new NextRequest("http://localhost/api/v1/engine/run", { method: "POST", body: f }),
    { params: Promise.resolve({ action: "run" }) },
  );
  return { status: res.status, json: (await res.json()) as Json };
}

async function step(action: string, body: unknown) {
  const res = await POST(
    new NextRequest(`http://localhost/api/v1/engine/${action}`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ action }) },
  );
  return { status: res.status, json: (await res.json()) as Json };
}

async function activate(bytes: Uint8Array) {
  const f = new FormData();
  f.set("file", new File([bytes as BlobPart], "guests.xlsx"));
  const res = await POST(
    new NextRequest("http://localhost/api/v1/engine/activate", { method: "POST", body: f }),
    { params: Promise.resolve({ action: "activate" }) },
  );
  return ((await res.json()) as Json).data.state as Json;
}

const demo = async () => new Uint8Array(await buildDemoWorkbook());
const demoReplies = DEMO_REPLIES.map((r) => ({
  from: DEMO_GUESTS.find((g) => g.guestId === r.guestId)!.email,
  body: r.text,
}));

describe("boundaries", () => {
  it("accepts exactly 500 replies (and the capacity is never exceeded)", async () => {
    const wb = new Uint8Array(await buildSampleWorkbook({ guests: 500, capacity: 300 }));
    const parse = await run(wb, { replies: [] });
    expect(parse.status).toBe(200);
    // every guest replies once, in the sample workbook's own addresses (taken from the run's invitation log)
    const to = (parse.json.data.emails as Array<{ to: string }>).map((e) => e.to);
    expect(to).toHaveLength(500);
    const replies = to.map((from) => ({ from, body: "Yes, bringing 1, vegetarian" }));
    expect(replies).toHaveLength(MAX_RUN_REPLIES);
    const { status, json } = await run(wb, { replies, close: true });
    expect(status).toBe(200);
    expect(json.data.outcomes).toHaveLength(500);
    expect(json.data.outcomes.every((o: Json) => o.code === "reply_processed")).toBe(true);
    expect(json.data.summary.allocated_headcount).toBeLessThanOrEqual(300);
    expect(json.data.summary.allocated_headcount + json.data.summary.remaining_capacity).toBe(300);
  }, 120_000);

  it("accepts exactly 1,000 guests and refuses 1,001", async () => {
    const ok = await run(new Uint8Array(await buildSampleWorkbook({ guests: MAX_RUN_GUESTS })), {
      close: true,
    });
    expect(ok.status).toBe(200);
    expect(ok.json.data.summary.guest_lines).toHaveLength(1000);
    expect(JSON.stringify(ok.json).length).toBeLessThan(4_000_000); // under the hosting platform's response limit
    const over = await run(
      new Uint8Array(await buildSampleWorkbook({ guests: MAX_RUN_GUESTS + 1 })),
    );
    expect(over.status).toBe(422);
    expect(over.json.error.code).toBe("TOO_MANY_GUESTS_FOR_RUN");
  }, 180_000);

  it("runs an official-shaped workbook: 500 guests and 500 event rows, any row selectable", async () => {
    const wb = new ExcelJS.Workbook();
    const g = wb.addWorksheet("Guests");
    g.addRow(["guest_id", "name", "email", "vip"]);
    for (let i = 1; i <= 500; i += 1)
      g.addRow([
        `G${String(i).padStart(3, "0")}`,
        `Guest ${i}`,
        `g${i}@example.com`,
        i % 50 === 0 ? "Yes" : "No",
      ]);
    const e = wb.addWorksheet("Event");
    e.addRow([
      "event_id",
      "event_name",
      "venue_capacity",
      "host_email",
      "reminder_gap_minutes",
      "rsvp_window_minutes",
    ]);
    for (let i = 1; i <= 500; i += 1)
      e.addRow([`EV-${String(i).padStart(3, "0")}`, `Event ${i}`, 60, "host@example.com", 15, 45]);
    const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const first = await run(bytes, {
      replies: [{ from: "g1@example.com", body: "Yes" }],
      close: true,
    });
    expect(first.status).toBe(200);
    expect(first.json.data.summary.event_id).toBe("EV-001");
    const last = await run(bytes, { close: true, event_index: 499 });
    expect(last.json.data.summary.event_id).toBe("EV-500");
    expect(last.json.data.summary.venue_capacity).toBe(60);
    expect((await run(bytes, { event_index: 500 })).status).toBe(400);
  }, 120_000);

  const dir = process.env.OFFICIAL_WORKBOOK_DIR;
  const official = dir && path.join(dir, "BasilBrass_Input_Template_500_Guests_Events.xlsx");
  it.skipIf(!official || !existsSync(official))(
    "runs the examiner's own 500-guest workbook (local file, optional)",
    async () => {
      const { status, json } = await run(new Uint8Array(readFileSync(official as string)), {
        close: true,
      });
      expect(status).toBe(200);
      expect(json.data.summary.guest_lines).toHaveLength(500);
      expect(json.data.emails.filter((m: Json) => m.kind === "invitation")).toHaveLength(500);
      expect(json.data.email_mode).toBe("simulated");
    },
    120_000,
  );
});

describe("reminders through the API: never more than two rounds, never to decliners", () => {
  it("sends two reminder rounds to non-repliers and nothing after", async () => {
    let state = await activate(
      new Uint8Array(await buildSampleWorkbook({ guests: 6, capacity: 10 })),
    );
    expect(state.messages.filter((m: Json) => m.kind === "invitation")).toHaveLength(6);
    const gap = state.config.reminderGapMinutes * 60_000;
    const first = state.guests[0].guest.email as string;
    state = (await step("reply", { state, from: first, body: "No, sorry I can't make it" })).json
      .data.state;
    const sent: number[] = [];
    for (const round of [1, 2, 3, 4]) {
      const r = await step("reminders", { state, clock_offset_ms: round * (gap + 1000) });
      state = r.json.data.state;
      sent.push(r.json.data.sent);
    }
    expect(sent).toEqual([5, 5, 0, 0]); // the decliner is skipped; a third round never happens
    const perGuest = new Map<string, number>();
    for (const m of state.messages.filter((x: Json) => x.kind === "reminder"))
      perGuest.set(m.address, (perGuest.get(m.address) ?? 0) + 1);
    expect(Math.max(...perGuest.values())).toBe(2);
    expect(perGuest.has(first)).toBe(false);
  });
});

describe("the brief's refusal cases, through the run endpoint", () => {
  async function book(opts: { skip?: "Guests" | "Event"; guests?: unknown[][]; host?: string }) {
    const wb = new ExcelJS.Workbook();
    if (opts.skip !== "Guests") {
      const g = wb.addWorksheet("Guests");
      g.addRow(["guest_id", "name", "email", "vip"]);
      for (const r of opts.guests ?? [["G001", "Asha", "asha@example.com", "No"]]) g.addRow(r);
    }
    if (opts.skip !== "Event") {
      const e = wb.addWorksheet("Event");
      e.addRow([
        "event_id",
        "event_name",
        "venue_capacity",
        "host_email",
        "reminder_gap_minutes",
        "rsvp_window_minutes",
      ]);
      e.addRow(["EV-01", "Dinner", 10, opts.host ?? "host@example.com", 15, 45]);
    }
    return new Uint8Array(await wb.xlsx.writeBuffer());
  }
  it.each([
    ["a missing Event sheet", { skip: "Event" as const }],
    ["a missing Guests sheet", { skip: "Guests" as const }],
    ["an empty guest list", { guests: [] }],
    ["a guest with no email", { guests: [["G001", "Asha", "", "No"]] }],
    ["an event with no host email", { host: "" }],
  ])("%s: 422, every problem listed, nobody contacted, no result fields", async (_n, opts) => {
    const { status, json } = await run(await book(opts), {
      replies: [{ from: "asha@example.com", body: "Yes" }],
      close: true,
    });
    expect(status).toBe(422);
    expect(json.success).toBe(false);
    expect(json.error.code).toBe("WORKBOOK_INVALID");
    expect(json.error.details.guests_contacted).toBe(0);
    expect(json.error.details.issues.length).toBeGreaterThan(0);
    expect(typeof json.error.request_id).toBe("string");
    expect(json.data).toBeUndefined(); // no emails, no summary
  });
});

describe("duplicates and repeated closure", () => {
  it("a duplicate reply changes nothing and sends nothing extra", async () => {
    const wb = await demo();
    const one = [demoReplies[0]];
    const a = await run(wb, { replies: one, close: true });
    const b = await run(wb, { replies: [one[0], one[0]], close: true });
    expect(b.json.data.outcomes[1].code).toBe("duplicate_reply");
    expect(b.json.data.emails.map((e: Json) => e.subject)).toEqual(
      a.json.data.emails.map((e: Json) => e.subject),
    );
    expect(b.json.data.summary).toEqual(a.json.data.summary);
  });
  it("closing again returns the same report and adds no email", async () => {
    let state = await activate(await demo());
    const c1 = await step("close", { state, clock_offset_ms: 3 * 3_600_000 });
    state = c1.json.data.state;
    const c2 = await step("close", { state, clock_offset_ms: 4 * 3_600_000 });
    expect(c2.json.data.outcome.code).toBe("already_closed");
    expect(c2.json.data.report.finalEmail).toEqual(c1.json.data.report.finalEmail);
    expect(c2.json.data.state.messages).toHaveLength(c1.json.data.state.messages.length);
    expect(
      c2.json.data.state.messages.filter((m: Json) => m.kind === "final_headcount"),
    ).toHaveLength(1);
  });
});

describe("backward compatibility and consistency of the additive fields", () => {
  it("keeps every original field and type, and adds summary, emails and email_mode", async () => {
    const { json } = await run(await demo(), { replies: demoReplies, close: true });
    expect(json.success).toBe(true);
    const d = json.data;
    for (const k of [
      "outcomes",
      "closed",
      "report",
      "final_email",
      "guests_csv",
      "summary_csv",
      "issues",
    ])
      expect(d, k).toHaveProperty(k);
    expect(Array.isArray(d.outcomes)).toBe(true);
    expect(Object.keys(d.outcomes[0]).sort()).toEqual(["code", "from", "index", "message", "ok"]);
    expect(typeof d.closed).toBe("boolean");
    expect(Object.keys(d.final_email).sort()).toEqual(["body", "subject", "to"]);
    expect(typeof d.guests_csv).toBe("string");
    for (const k of [
      "eventId",
      "allocatedHeadcount",
      "remainingCapacity",
      "guests",
      "dietaryCounts",
      "finalEmail",
      "waitlistedParties",
      "unresolved",
      "counts",
    ])
      expect(d.report, k).toHaveProperty(k);
    expect(d.state).toBeUndefined(); // still opt-in
    expect(d.email_mode).toBe("simulated");
    expect(Array.isArray(d.emails)).toBe(true);
    expect(d.summary).toBeTruthy();
  });

  it("summary and emails are read from the engine's own state, not recomputed", async () => {
    const { json } = await run(await demo(), {
      replies: demoReplies,
      close: true,
      include_state: true,
    });
    const d = json.data;
    const s = d.summary;
    // the lines are exactly the lines of the Final headcount email
    const emailLines = d.final_email.body.split("\n").filter((l: string) => /^G\d+ \| /.test(l));
    expect(s.guest_lines.map((l: Json) => `${l.guest_id} | ${l.status} | ${l.party_size}`)).toEqual(
      emailLines,
    );
    expect(
      s.guest_lines.every((l: Json) =>
        ["ATTENDING", "DECLINED", "WAITLISTED", "NO_REPLY"].includes(l.status),
      ),
    ).toBe(true);
    expect(s.allocated_headcount).toBe(d.report.allocatedHeadcount);
    expect(s.allocated_headcount).toBe(14);
    expect(s.remaining_capacity).toBe(d.report.remainingCapacity);
    expect(s.venue_capacity).toBe(d.report.venueCapacity);
    expect(s.event_id).toBe("EV-01");
    expect(s.dietary_counts).toEqual(d.report.dietaryCounts);
    expect(s.waitlisted.map((w: Json) => w.guest_id)).toEqual(
      d.report.waitlistedParties.map((w: Json) => w.guestId),
    );
    expect(s.waitlisted.map((w: Json) => w.guest_id)).toEqual(
      expect.arrayContaining(["G006", "G014"]),
    );
    expect(s.escalations).toEqual([{ guest_id: "G003", subject: "[EV-01] ESCALATION [G003]" }]);
    // the seats of the attending lines add up to the headcount
    expect(s.guest_lines.reduce((n: number, l: Json) => n + l.party_size, 0)).toBe(
      s.allocated_headcount,
    );

    // emails: the engine's outbound messages, same order, same subjects, no bodies
    const outbound = d.state.messages.filter((m: Json) => m.direction === "outbound");
    expect(d.emails).toHaveLength(outbound.length);
    d.emails.forEach((e: Json, i: number) => {
      expect(e.index).toBe(i);
      expect(e.subject).toBe(outbound[i].subject);
      expect(e.to).toBe(outbound[i].address);
      expect(e.guest_id).toBe(outbound[i].guestId);
      expect(e.event_id).toBe("EV-01");
      expect(e.subject.startsWith("[EV-01]")).toBe(true);
      expect(e.simulated).toBe(true);
      expect(e.delivered).toBe(false);
      expect(e).not.toHaveProperty("body");
    });
    const kinds = d.emails.map((e: Json) => e.kind);
    expect(kinds.filter((k: string) => k === "invitation")).toHaveLength(20);
    expect(kinds.filter((k: string) => k === "final_headcount")).toHaveLength(1);
    expect(kinds.filter((k: string) => k === "escalation")).toHaveLength(1);
    expect(kinds).toContain("clarification");
    expect(kinds).toContain("waitlist");
    // only guests and the host are ever addressed
    const allowed = new Set([...DEMO_GUESTS.map((g) => g.email), "host@example.com"]);
    expect(d.emails.every((e: Json) => allowed.has(e.to))).toBe(true);
  });

  it("before closure there is no final allocation: summary is null, emails are still listed", async () => {
    const { json } = await run(await demo(), { replies: demoReplies.slice(0, 3) });
    expect(json.data.closed).toBe(false);
    expect(json.data.summary).toBeNull();
    expect(json.data.emails.filter((e: Json) => e.kind === "invitation")).toHaveLength(20);
    expect(json.data.final_email).toBeNull();
  });
});

describe("GET /api/v1/engine/run documents the contract", () => {
  const get = (action: string) =>
    GET(new NextRequest(`http://localhost/api/v1/engine/${action}`), {
      params: Promise.resolve({ action }),
    });
  it("describes the endpoint, fields, limits, success and error shapes and a curl example", async () => {
    const res = await get("run");
    expect(res.status).toBe(200);
    const j = (await res.json()) as Json;
    expect(j.success).toBe(true);
    const c = j.data;
    expect(c.endpoint).toBe("/api/v1/engine/run");
    expect(c.method).toBe("POST");
    expect(c.content_type).toBe("multipart/form-data");
    expect(Object.keys(c.fields).sort()).toEqual([
      "close",
      "event_index",
      "file",
      "include_state",
      "replies",
    ]);
    expect(c.fields.file.required).toBe(true);
    expect(c.fields.replies.item_schema).toEqual({
      from: expect.any(String),
      body: expect.any(String),
    });
    expect(c.limits.max_replies).toBe(MAX_RUN_REPLIES);
    expect(c.limits.max_guests).toBe(MAX_RUN_GUESTS);
    expect(c.success.shape.data).toHaveProperty("summary");
    expect(c.success.shape.data).toHaveProperty("emails");
    expect(c.errors.shape.error).toHaveProperty("request_id");
    expect(c.example).toContain("http://localhost/api/v1/engine/run");
    expect(c.example).toContain("-F close=true");
    expect(JSON.stringify(c)).toMatch(/simulated/i);
  });
  it("is read-only: other actions answer 405 and POST is unchanged", async () => {
    expect((await get("close")).status).toBe(405);
    const { status } = await run(await demo(), { replies: [] });
    expect(status).toBe(200);
  });
});
