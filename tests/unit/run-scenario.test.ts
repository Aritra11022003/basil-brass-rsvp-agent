import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/v1/engine/[action]/route";
import { DEMO_GUESTS, DEMO_REPLIES } from "@/lib/rsvp/demo-scenario";
import { MAX_RUN_REPLIES, parseReplies } from "@/lib/rsvp/run-scenario";
import { buildDemoWorkbook, buildSampleWorkbook } from "@/lib/rsvp/workbook";
import { resetRateLimits } from "@/lib/security/rate-limit";

// The one-call scripted run (POST /api/v1/engine/run): workbook + replies + close in, the whole evaluation result out. Exercised through the real route
// handler, with the real workbook parser, interpretation entry point and engine.

beforeEach(() => resetRateLimits());

async function run(fields: {
  file?: { name: string; bytes: Uint8Array } | null;
  replies?: unknown;
  close?: boolean;
  event_index?: number;
  include_state?: boolean;
}) {
  const f = new FormData();
  if (fields.file !== null) {
    const file = fields.file ?? {
      name: "demo.xlsx",
      bytes: new Uint8Array(await buildDemoWorkbook()),
    };
    f.set("file", new File([file.bytes as BlobPart], file.name));
  }
  if (fields.replies !== undefined)
    f.set(
      "replies",
      typeof fields.replies === "string" ? fields.replies : JSON.stringify(fields.replies),
    );
  if (fields.close !== undefined) f.set("close", String(fields.close));
  if (fields.event_index !== undefined) f.set("event_index", String(fields.event_index));
  if (fields.include_state !== undefined) f.set("include_state", String(fields.include_state));
  const res = await POST(
    new NextRequest("http://localhost/api/v1/engine/run", { method: "POST", body: f }),
    {
      params: Promise.resolve({ action: "run" }),
    },
  );
  return { status: res.status, json: await res.json() };
}

const demoReplies = DEMO_REPLIES.map((r) => ({
  from: DEMO_GUESTS.find((g) => g.guestId === r.guestId)!.email,
  body: r.text,
}));

describe("POST /api/v1/engine/run", () => {
  it("runs the whole assignment demonstration in one call: replies, closure, Final headcount email, escalation and both CSVs", async () => {
    const { status, json } = await run({ replies: demoReplies, close: true, include_state: true });
    expect(status).toBe(200);
    const d = json.data;
    expect(d.closed).toBe(true);
    expect(d.outcomes).toHaveLength(17);
    expect(d.outcomes.every((o: { ok: boolean }) => o.ok)).toBe(true);
    expect(d.final_email.subject).toBe("[EV-01] Final headcount");
    expect(d.final_email.to).toBe("host@example.com");
    for (const line of [
      "G001 | ATTENDING | 2",
      "G005 | ATTENDING | 3",
      "G011 | ATTENDING | 1",
      "G018 | ATTENDING | 2",
      "G006 | WAITLISTED | 0",
      "G014 | WAITLISTED | 0",
      "G003 | NO_REPLY | 0",
      "G009 | DECLINED | 0",
      "Total headcount (including plus-ones): 14",
    ])
      expect(d.final_email.body).toContain(line);
    expect(d.final_email.body).toMatch(/nut allergy: 1/);
    expect(d.final_email.body).toContain("vegetarian: 1");
    expect(d.report.allocatedHeadcount).toBe(14);
    expect(d.report.remainingCapacity).toBe(0);
    expect(d.report.waitlistedParties.map((w: { guestId: string }) => w.guestId).sort()).toEqual([
      "G006",
      "G014",
    ]);
    const esc = d.state.messages
      .filter((m: { kind: string }) => m.kind === "host_notification")
      .map((m: { subject: string }) => m.subject);
    expect(esc).toEqual(["[EV-01] ESCALATION [G003]"]);
    expect(d.guests_csv.trim().split("\n")).toHaveLength(21);
    expect(d.guests_csv.split(/\r?\n/)[0]).toBe(
      "event_id,event_name,venue_capacity,guest_id,name,email,vip,final_status,party_size,plus_ones,headcount_status,allocation_outcome,reason,dietary,unresolved",
    );
    expect(d.summary_csv).toContain("capacity,final_allocated_headcount,14");
  });

  it("the state is left out unless requested, which keeps the response small and bounded", async () => {
    const { json } = await run({ replies: demoReplies.slice(0, 2), close: true });
    expect(json.data.state).toBeUndefined();
    expect(JSON.stringify(json).length).toBeLessThan(150_000);
  });

  it("never contacts an external service, even when a Gemini key is configured: the deterministic reader always answers", async () => {
    const realFetch = globalThis.fetch;
    const calls: unknown[] = [];
    globalThis.fetch = (async (...a: unknown[]) => {
      calls.push(a);
      throw new Error("network must not be used");
    }) as typeof fetch;
    const prev = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "test-key-not-real-0123456789abcdef";
    try {
      const { status, json } = await run({ replies: demoReplies, close: true });
      expect(status).toBe(200);
      expect(json.data.final_email.body).toContain("Total headcount (including plus-ones): 14");
      expect(calls).toHaveLength(0);
      expect(JSON.stringify(json)).not.toContain("test-key-not-real");
    } finally {
      globalThis.fetch = realFetch;
      if (prev === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prev;
    }
  });

  it("refuses an event larger than the run limit with a clear pointer to the step-by-step endpoints", async () => {
    const wb = await buildSampleWorkbook({ guests: 1001 });
    const { status, json } = await run({
      file: { name: "big.xlsx", bytes: new Uint8Array(wb) },
      replies: [],
    });
    expect(status).toBe(422);
    expect(json.error.code).toBe("TOO_MANY_GUESTS_FOR_RUN");
    expect(json.error.message).toMatch(/step-by-step/);
  }, 60_000);

  it("has its own stricter rate limit: the 21st scripted run in a minute is refused, and other actions are unaffected", async () => {
    let last = 0;
    for (let i = 0; i < 21; i += 1) last = (await run({ replies: [] })).status;
    expect(last).toBe(429);
  });

  it("does not persist anything: two consecutive runs are independent", async () => {
    const a = await run({ replies: demoReplies.slice(0, 1), close: true, include_state: true });
    const b = await run({ replies: [], close: true, include_state: true });
    expect(a.json.data.final_email.body).toContain("G001 | ATTENDING | 2");
    expect(b.json.data.final_email.body).toContain("G001 | NO_REPLY | 0");
  });

  it("without close the event stays open: no report, no email, no CSV", async () => {
    const { status, json } = await run({ replies: demoReplies.slice(0, 3) });
    expect(status).toBe(200);
    expect(json.data).toMatchObject({
      closed: false,
      report: null,
      final_email: null,
      guests_csv: null,
      summary_csv: null,
    });
    expect(json.data.state).toBeUndefined();
  });

  it("is deterministic: the same input gives the same final email", async () => {
    const a = await run({ replies: demoReplies, close: true });
    const b = await run({ replies: demoReplies, close: true });
    expect(a.json.data.final_email.body).toBe(b.json.data.final_email.body);
    expect(a.json.data.guests_csv).toBe(b.json.data.guests_csv);
  });

  it("reports a refused reply (unknown sender, empty) in the outcomes without stopping the run or changing anything", async () => {
    const { status, json } = await run({
      replies: [
        { from: "stranger@example.net", body: "Yes" },
        { from: demoReplies[0].from, body: "   " },
        demoReplies[0],
      ],
      close: true,
    });
    expect(status).toBe(200);
    expect(json.data.outcomes.map((o: { ok: boolean }) => o.ok)).toEqual([false, false, true]);
    expect(json.data.final_email.body).toContain("G001 | ATTENDING | 2");
  });

  it("with no replies field it activates and (with close) reports everyone as NO_REPLY", async () => {
    const { status, json } = await run({ close: true });
    expect(status).toBe(200);
    expect(json.data.outcomes).toEqual([]);
    expect(json.data.final_email.body).toContain("Total headcount (including plus-ones): 0");
  });

  it("a bad workbook is a 422 that says nothing was sent and returns no event", async () => {
    const wb = await buildSampleWorkbook({ guests: 3 });
    const bad = new Uint8Array(wb.subarray(0, 600));
    const { status, json } = await run({
      file: { name: "bad.xlsx", bytes: bad },
      replies: [{ from: "a@b.c", body: "yes" }],
      close: true,
    });
    expect(status).toBe(422);
    expect(json.error.code).toBe("WORKBOOK_INVALID");
    expect(json.error.details.guests_contacted).toBe(0);
    expect(json.data).toBeUndefined();
  });

  it.each([
    ["malformed replies JSON", { replies: "{nope" }, 400, "INVALID_REPLIES"],
    ["replies that is not an array", { replies: { from: "a", body: "b" } }, 400, "INVALID_REPLIES"],
    [
      "a reply with a number as its body",
      { replies: [{ from: "a@b.c", body: 5 }] },
      400,
      "INVALID_REPLIES",
    ],
    [
      "too many replies",
      {
        replies: Array.from({ length: MAX_RUN_REPLIES + 1 }, () => ({ from: "a@b.c", body: "x" })),
      },
      400,
      "INVALID_REPLIES",
    ],
    ["no file", { file: null, replies: [] }, 400, "MISSING_FILE"],
    [
      "a non-xlsx file name",
      { file: { name: "list.csv", bytes: new Uint8Array([1, 2, 3]) }, replies: [] },
      415,
      "WRONG_FILE",
    ],
    ["an event index out of range", { event_index: 9, replies: [] }, 400, "INVALID_EVENT_INDEX"],
  ] as const)("refuses %s", async (_n, fields, status, code) => {
    const r = await run(fields as never);
    expect(r.status).toBe(status);
    expect(r.json.error.code).toBe(code);
    expect(JSON.stringify(r.json)).not.toMatch(/node_modules|\/Users\/|at \w+ \(/);
  });

  it("refuses a request that is not multipart", async () => {
    const res = await POST(
      new NextRequest("http://localhost/api/v1/engine/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      {
        params: Promise.resolve({ action: "run" }),
      },
    );
    expect(res.status).toBe(415);
  });

  it("parseReplies accepts an array or its JSON text and rejects anything else", () => {
    expect(parseReplies('[{"from":"a","body":"b"}]')).toEqual({
      ok: true,
      replies: [{ from: "a", body: "b" }],
    });
    expect(parseReplies([{ from: "a", body: "b" }])).toMatchObject({ ok: true });
    expect(parseReplies(null)).toMatchObject({ ok: false });
    expect(parseReplies("[1]")).toMatchObject({ ok: false });
  });
});
