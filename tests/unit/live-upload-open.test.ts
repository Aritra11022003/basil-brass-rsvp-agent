import { NextRequest } from "next/server";
import ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as health } from "@/app/api/v1/health/route";
import { POST as heartbeat } from "@/app/api/v1/live/heartbeat/route";
import { POST as liveUpload } from "@/app/api/v1/live/upload/route";
import { openLiveEnabled, openLiveMaxGuests } from "@/lib/integrations/open-live";
import { buildDemoWorkbook } from "@/lib/rsvp/workbook";
import { resetRateLimits } from "@/lib/security/rate-limit";

// The optional public "send real invitations" upload. The mail transport is a fake and fetch is stubbed to throw, so nothing can reach Google or a person.

const sendMail = vi.hoisted(() => vi.fn(async () => ({ messageId: "<fake@mail>" })));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail }) } }));

const URL_ = "http://localhost/api/v1/live/upload";

function live(extra: Record<string, string> = {}) {
  vi.stubEnv("LIVE_OPEN_UPLOADS", "true");
  vi.stubEnv("EMAIL_SEND_MODE", "live");
  vi.stubEnv("EMAIL_PROVIDER", "gmail");
  vi.stubEnv("GMAIL_USER", "desk.fixture@gmail.com");
  vi.stubEnv("GMAIL_APP_PASSWORD", "abcdefghijklmnop");
  vi.stubEnv("EMAIL_ALLOWLIST", "*");
  for (const [k, v] of Object.entries(extra)) vi.stubEnv(k, v);
}

beforeEach(() => {
  sendMail.mockClear();
  resetRateLimits();
  (globalThis as { __bbLiveStores?: unknown }).__bbLiveStores = undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("network must not be used in tests");
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function workbook(eventId: string, emails: string[]) {
  const wb = new ExcelJS.Workbook();
  const g = wb.addWorksheet("Guests");
  g.addRow(["guest_id", "name", "email", "vip"]);
  emails.forEach((e, i) => g.addRow([`G${i + 1}`, `Guest ${i + 1}`, e, "no"]));
  const ev = wb.addWorksheet("Event");
  ev.addRow([
    "event_id",
    "event_name",
    "venue_capacity",
    "host_email",
    "reminder_gap_minutes",
    "rsvp_window_minutes",
  ]);
  ev.addRow([eventId, "Fixture Dinner", 10, "host@guests.basilbrass-fixture.dev", 60, 240]);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
const post = async (bytes: Uint8Array, ip = "10.0.0.1") => {
  const f = new FormData();
  f.set("file", new File([bytes as unknown as BlobPart], "guests.xlsx"));
  return liveUpload(
    new NextRequest(URL_, { method: "POST", body: f, headers: { "x-forwarded-for": ip } } as never),
  );
};
const GUESTS = ["a@guests.basilbrass-fixture.dev", "b@guests.basilbrass-fixture.dev"];

describe("switches", () => {
  it("is off unless BOTH switches are set", () => {
    expect(openLiveEnabled({ LIVE_OPEN_UPLOADS: "true" } as unknown as NodeJS.ProcessEnv)).toBe(
      false,
    );
    expect(openLiveEnabled({ EMAIL_SEND_MODE: "live" } as unknown as NodeJS.ProcessEnv)).toBe(
      false,
    );
    expect(
      openLiveEnabled({
        LIVE_OPEN_UPLOADS: "true",
        EMAIL_SEND_MODE: "live",
      } as unknown as NodeJS.ProcessEnv),
    ).toBe(true);
    expect(openLiveMaxGuests({} as NodeJS.ProcessEnv)).toBe(300);
    expect(
      openLiveMaxGuests({ LIVE_OPEN_MAX_GUESTS: "5000" } as unknown as NodeJS.ProcessEnv),
    ).toBe(2000);
    expect(
      openLiveMaxGuests({ LIVE_OPEN_MAX_GUESTS: "nope" } as unknown as NodeJS.ProcessEnv),
    ).toBe(300);
  });
  it("answers 404 and sends nothing by default, and the health report says simulated", async () => {
    vi.stubEnv("EMAIL_SEND_MODE", "");
    expect((await post(await workbook("EV-X", GUESTS))).status).toBe(404);
    expect(sendMail).not.toHaveBeenCalled();
    const h = await (await health(new NextRequest("http://localhost/api/v1/health"))).json();
    expect(h.live_uploads).toBe(false);
    expect(h.checks.email).toBe("simulated");
  });
  it("the health report says live only when live uploads are on", async () => {
    live();
    const h = await (await health(new NextRequest("http://localhost/api/v1/health"))).json();
    expect(h.live_uploads).toBe(true);
    expect(h.checks.email).toBe("live");
  });
});

describe("POST /api/v1/live/upload", () => {
  it("emails each guest in the file once, with the event id in the subject", async () => {
    live();
    const res = await post(await workbook("EV-LIVE1", GUESTS));
    expect(res.status).toBe(201);
    const j = await res.json();
    expect(j.data).toMatchObject({ event_id: "EV-LIVE1", invited: 2 });
    expect(sendMail).toHaveBeenCalledTimes(2);
    const calls = sendMail.mock.calls as unknown as { to: string; subject: string }[][];
    expect(calls.map((c) => c[0].to).sort()).toEqual(GUESTS);
    expect(calls.every((c) => c[0].subject.startsWith("[EV-LIVE1] "))).toBe(true);
    // The same file again starts a new event (EV-LIVE1-2) and invites again; the first event is untouched.
    const again = await post(await workbook("EV-LIVE1", GUESTS));
    expect(again.status).toBe(201);
    expect((await again.json()).data).toMatchObject({
      event_id: "EV-LIVE1-2",
      renamed_from: "EV-LIVE1",
      invited: 2,
    });
    expect(sendMail).toHaveBeenCalledTimes(4);
    const third = await post(await workbook("EV-LIVE1", GUESTS));
    expect((await third.json()).data.event_id).toBe("EV-LIVE1-3");
  });
  it("refuses a workbook with placeholder addresses before anything is sent", async () => {
    live();
    const f = new FormData();
    f.set("file", new File([new Uint8Array(await buildDemoWorkbook())], "demo.xlsx"));
    const r = await liveUpload(new NextRequest(URL_, { method: "POST", body: f } as never));
    expect(r.status).toBe(422);
    expect((await r.json()).error.code).toBe("RESERVED_RECIPIENTS");
    expect(sendMail).not.toHaveBeenCalled();
  });
  it("reads a body whose multipart boundary has capital letters, as browsers and curl send", async () => {
    live();
    const bytes = await workbook("EV-BOUNDARY", ["m@guests.basilbrass-fixture.dev"]);
    const b = "----WebKitFormBoundaryAbC123XyZ";
    const head = new TextEncoder().encode(
      `--${b}\r\nContent-Disposition: form-data; name="file"; filename="g.xlsx"\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`,
    );
    const tail = new TextEncoder().encode(`\r\n--${b}--\r\n`);
    const body = new Uint8Array(head.length + bytes.length + tail.length);
    body.set(head);
    body.set(bytes, head.length);
    body.set(tail, head.length + bytes.length);
    const res = await liveUpload(
      new NextRequest(URL_, {
        method: "POST",
        body,
        headers: {
          "content-type": `multipart/form-data; boundary=${b}`,
          "x-forwarded-for": "10.7.7.7",
        },
      } as never),
    );
    expect(res.status).toBe(201);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });
  it("refuses a file over the guest cap before anything is sent", async () => {
    live({ LIVE_OPEN_MAX_GUESTS: "1" });
    const res = await post(await workbook("EV-CAP", GUESTS));
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("TOO_MANY_GUESTS");
    expect(sendMail).not.toHaveBeenCalled();
  });
  it("still obeys the provider allowlist: an address that is not on it gets nothing", async () => {
    live({ EMAIL_ALLOWLIST: "someone.else@guests.basilbrass-fixture.dev" });
    await post(await workbook("EV-ALLOW", GUESTS));
    expect(sendMail).not.toHaveBeenCalled();
  });
  it("limits each visitor to five uploads an hour", async () => {
    live();
    for (let i = 0; i < 5; i += 1)
      expect(
        (
          await post(
            await workbook(`EV-R${i}`, [`r${i}@guests.basilbrass-fixture.dev`]),
            "10.9.9.9",
          )
        ).status,
      ).toBe(201);
    const sixth = await post(
      await workbook("EV-R9", ["r9@guests.basilbrass-fixture.dev"]),
      "10.9.9.9",
    );
    expect(sixth.status).toBe(429);
    // A different visitor is not affected.
    expect(
      (await post(await workbook("EV-OTHER", ["o@guests.basilbrass-fixture.dev"]), "10.8.8.8"))
        .status,
    ).toBe(201);
  });
  it("rejects a non-workbook upload and a wrong content type without sending", async () => {
    live();
    const f = new FormData();
    f.set("file", new File([new Uint8Array([1, 2, 3])], "notes.txt"));
    expect(
      (await liveUpload(new NextRequest(URL_, { method: "POST", body: f } as never))).status,
    ).toBe(415);
    expect(
      (
        await liveUpload(
          new NextRequest(URL_, {
            method: "POST",
            body: "{}",
            headers: { "content-type": "application/json" },
          } as never),
        )
      ).status,
    ).toBe(415);
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/live/heartbeat", () => {
  const beat = (ip = "10.0.0.5") =>
    heartbeat(
      new NextRequest("http://localhost/api/v1/live/heartbeat", {
        method: "POST",
        headers: { "x-forwarded-for": ip },
      } as never),
    );
  it("answers 404 unless open live mode is on", async () => {
    vi.stubEnv("EMAIL_SEND_MODE", "");
    expect((await beat()).status).toBe(404);
  });
  it("runs one beat with no secret, returning counts only, and is rate limited across the instance", async () => {
    live();
    const created = await post(await workbook("EV-BEAT", GUESTS));
    expect(created.status).toBe(201);
    const res = await beat();
    expect(res.status).toBe(200);
    const text = JSON.stringify(await res.json());
    expect(text).toContain('"events":1');
    expect(text).not.toContain("fixture.dev");
    expect(text).not.toContain("EV-BEAT");
    expect((await beat()).status).toBe(200);
    expect((await beat()).status).toBe(200);
    expect((await beat("10.0.0.6")).status).toBe(429);
  });
});
