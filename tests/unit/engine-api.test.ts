import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/v1/engine/[action]/route";
import { buildSampleWorkbook } from "@/lib/rsvp/workbook";
import { resetRateLimits } from "@/lib/security/rate-limit";

// The stateless engine API driven exactly as an external script would (no cookies, no browser headers).

// A real HTTP client declares its body size; the helper does the same so the size guard is exercised realistically.
const call = async (action: string, init: { json?: unknown; form?: FormData }) => {
  let body: BodyInit;
  const headers: Record<string, string> = {};
  if (init.form) {
    const probe = new Request("http://localhost/x", { method: "POST", body: init.form });
    const buf = new Uint8Array(await probe.arrayBuffer());
    body = buf;
    headers["content-type"] = probe.headers.get("content-type") ?? "";
    headers["content-length"] = String(buf.byteLength);
  } else {
    const text = JSON.stringify(init.json);
    body = text;
    headers["content-type"] = "application/json";
    headers["content-length"] = String(new TextEncoder().encode(text).byteLength);
  }
  return POST(
    new NextRequest(`http://localhost/api/v1/engine/${action}`, { method: "POST", headers, body }),
    { params: Promise.resolve({ action }) },
  );
};

async function activate(guests = 5, capacity = 4) {
  const form = new FormData();
  const buf = await buildSampleWorkbook({ guests, capacity });
  form.append("file", new File([new Uint8Array(buf)], "w.xlsx"));
  const res = await call("activate", { form });
  return { res, body: await res.json() };
}

beforeEach(() => resetRateLimits());

describe("stateless engine API", () => {
  it("runs the whole workflow over HTTP: activate, reply, remind, close", async () => {
    const a = await activate(5, 4);
    expect(a.res.status).toBe(200);
    let state = a.body.data.state;
    expect(state.guests).toHaveLength(5);
    expect(
      state.messages.every((m: { subject: string }) => m.subject.startsWith("[EV-DEMO] ")),
    ).toBe(true);

    const r1 = await call("reply", {
      json: {
        state,
        from: state.guests[0].guest.email,
        body: "Yes! Bringing my wife, she is vegetarian.",
      },
    });
    const b1 = await r1.json();
    expect(r1.status).toBe(200);
    expect(b1.data.outcome.message).toMatch(/confirmed \(party of 2\)/);
    state = b1.data.state;

    const rem = await call("reminders", { json: { state, clock_offset_ms: 31 * 60_000 } });
    expect(rem.status).toBe(200);
    const remBody = await rem.json();
    expect(remBody.data.sent).toBe(4); // everyone except the guest who replied, after the 30-minute gap
    state = remBody.data.state;

    const cl = await call("close", { json: { state, clock_offset_ms: 200 * 60_000 } });
    const clBody = await cl.json();
    expect(cl.status).toBe(200);
    expect(clBody.data.report.allocatedHeadcount).toBe(2);
    expect(clBody.data.report.finalEmail.subject).toBe("[EV-DEMO] Final headcount");
    expect(clBody.data.report.finalEmail.body).toContain("G0001 | ATTENDING | 2");
    expect(clBody.data.report.finalEmail.body).toContain("G0002 | NO_REPLY | 0");

    // closing again is a no-op that returns the same report
    const again = await (await call("close", { json: { state: clBody.data.state } })).json();
    expect(again.data.outcome.code).toBe("already_closed");
    expect(again.data.report).toEqual(clBody.data.report);
  });

  it("rejects bad uploads with understandable codes", async () => {
    const empty = await call("activate", { form: new FormData() });
    expect(empty.status).toBe(400);
    const txt = new FormData();
    txt.append("file", new File(["hello"], "notes.txt"));
    expect((await call("activate", { form: txt })).status).toBe(415);
    const broken = new FormData();
    broken.append("file", new File([new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3])], "x.xlsx"));
    const res = await call("activate", { form: broken });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("WORKBOOK_INVALID");
    const bad = new FormData();
    bad.append(
      "file",
      new File([new Uint8Array(await buildSampleWorkbook({ guests: 2 }))], "w.xlsx"),
    );
    bad.append("event_index", "7");
    expect((await call("activate", { form: bad })).status).toBe(400);
  });

  it("rejects a malformed or forged state, an unknown action and non-JSON bodies", async () => {
    const { body } = await activate(2, 2);
    const state = body.data.state;
    expect(
      (
        await call("reply", {
          json: { state: { ...state, version: 2 }, from: "a@b.co", body: "yes" },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call("reply", {
          json: { state: { ...state, guests: [] }, from: "a@b.co", body: "yes" },
        })
      ).status,
    ).toBe(400);
    const dup = { ...state, guests: [state.guests[0], state.guests[0]] };
    expect((await call("close", { json: { state: dup } })).status).toBe(400);
    expect((await call("close", { json: { state: { ...state, closed: true } } })).status).toBe(400);
    expect((await call("nonsense", { json: {} })).status).toBe(404);
    const res = await POST(
      new NextRequest("http://localhost/api/v1/engine/reply", {
        method: "POST",
        body: "not json",
        headers: { "content-length": "8" },
      }),
      { params: Promise.resolve({ action: "reply" }) },
    );
    expect(res.status).toBe(400);
  });

  it("returns clear errors for an unknown sender, an empty reply and a closed event, and keeps the state intact", async () => {
    const { body } = await activate(2, 2);
    const state = body.data.state;
    const unknown = await call("reply", {
      json: { state, from: "stranger@example.com", body: "yes" },
    });
    expect(unknown.status).toBe(422);
    expect((await unknown.json()).data.outcome.code).toBe("unknown_guest");
    const empty = await call("reply", {
      json: { state, from: state.guests[0].guest.email, body: "   " },
    });
    expect((await empty.json()).data.outcome.code).toBe("empty_reply");
    const closed = await (await call("close", { json: { state } })).json();
    const late = await call("reply", {
      json: { state: closed.data.state, from: state.guests[0].guest.email, body: "yes" },
    });
    expect((await late.json()).data.outcome.code).toBe("event_closed");
  });

  it("reads a reply with the deterministic reader and says so in the state's history", async () => {
    const { body } = await activate(1, 2);
    const state = body.data.state;
    const r = await (
      await call("reply", {
        json: { state, from: state.guests[0].guest.email, body: "Please stop emailing me" },
      })
    ).json();
    expect(r.data.state.guests[0].status).toBe("OPTED_OUT");
    expect(r.data.state.messages.find((m: { kind: string }) => m.kind === "reply").provider).toBe(
      "deterministic-fallback",
    );
  });
});
