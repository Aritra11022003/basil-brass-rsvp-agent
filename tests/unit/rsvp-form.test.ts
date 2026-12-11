import { NextRequest } from "next/server";
import ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as rsvp } from "@/app/api/v1/rsvp/route";
import { POST as liveUpload } from "@/app/api/v1/live/upload/route";
import { renderEmailHtml } from "@/lib/email/html";
import {
  composeRsvpBody,
  rsvpBaseUrl,
  signRsvpToken,
  verifyRsvpToken,
} from "@/lib/integrations/rsvp-link";
import { resetRateLimits } from "@/lib/security/rate-limit";

const sendMail = vi.hoisted(() => vi.fn(async () => ({ messageId: "<fake@mail>" })));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail }) } }));

const SECRET = "s".repeat(32);
const ADDR = "asha@guests.basilbrass-fixture.dev";

describe("signed links", () => {
  const claim = { eventId: "EV-1", address: ADDR, expiresAt: 2_000 };
  it("round-trips, and rejects tampering, a wrong secret and expiry", () => {
    const t = signRsvpToken(claim, SECRET);
    expect(verifyRsvpToken(t, SECRET, 1_000)).toEqual(claim);
    expect(verifyRsvpToken(t, "x".repeat(32), 1_000)).toBeNull();
    expect(verifyRsvpToken(t, SECRET, 3_000)).toBeNull();
    const [p, m] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ e: "EV-1", a: "evil@x.dev", x: 2000 })).toString(
      "base64url",
    );
    expect(verifyRsvpToken(`${forged}.${m}`, SECRET, 1_000)).toBeNull();
    expect(verifyRsvpToken(`${p}.${m}.extra`, SECRET, 1_000)).toBeNull();
    expect(verifyRsvpToken("garbage", SECRET, 1_000)).toBeNull();
  });
  it("builds the base url and the sentence", () => {
    expect(rsvpBaseUrl({ VERCEL_PROJECT_PRODUCTION_URL: "a.vercel.app" })).toBe(
      "https://a.vercel.app",
    );
    expect(rsvpBaseUrl({ PUBLIC_BASE_URL: "https://x.dev/" })).toBe("https://x.dev");
    expect(rsvpBaseUrl({})).toBeNull();
    expect(
      composeRsvpBody({ answer: "yes", extraGuests: 1, diets: ["Vegetarian"], note: "" }),
    ).toBe(
      "Yes, I'll be there. I'm bringing 1 additional guest. Dietary requirements: Vegetarian.",
    );
    expect(composeRsvpBody({ answer: "no", extraGuests: 3, diets: [], note: "" })).toBe(
      "Sorry, I can't make it.",
    );
  });
  it("the email buttons and chips become real links when links are given", () => {
    const h = renderEmailHtml(
      {
        to: ADDR,
        from: "d@gmail.com",
        subject: "[EV-1] Hi",
        body: "x",
        idempotencyKey: "k",
        kind: "invitation",
      },
      { yes: "https://s.dev/rsvp/T?a=yes", no: "https://s.dev/rsvp/T?a=no" },
    );
    expect(h).toContain('href="https://s.dev/rsvp/T?a=yes"');
    expect(h).toContain('href="https://s.dev/rsvp/T?a=no"');
    expect(h).toContain("Choose these on your RSVP page");
    expect(h).not.toContain("mailto:");
  });
});

describe("POST /api/v1/rsvp", () => {
  beforeEach(() => {
    sendMail.mockClear();
    resetRateLimits();
    (globalThis as { __bbLiveStores?: unknown }).__bbLiveStores = undefined;
    vi.stubEnv("LIVE_OPEN_UPLOADS", "true");
    vi.stubEnv("EMAIL_SEND_MODE", "live");
    vi.stubEnv("EMAIL_PROVIDER", "gmail");
    vi.stubEnv("GMAIL_USER", "desk.fixture@gmail.com");
    vi.stubEnv("GMAIL_APP_PASSWORD", "abcdefghijklmnop");
    vi.stubEnv("EMAIL_ALLOWLIST", "*");
    vi.stubEnv("INBOUND_RSVP_SECRET", SECRET);
    vi.stubEnv("PUBLIC_BASE_URL", "https://site.test");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("no network");
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function createEvent() {
    const wb = new ExcelJS.Workbook();
    const g = wb.addWorksheet("Guests");
    g.addRow(["guest_id", "name", "email", "vip"]);
    g.addRow(["G1", "Asha", ADDR, "no"]);
    const ev = wb.addWorksheet("Event");
    ev.addRow([
      "event_id",
      "event_name",
      "venue_capacity",
      "host_email",
      "reminder_gap_minutes",
      "rsvp_window_minutes",
    ]);
    ev.addRow(["EV-FORM", "Form Dinner", 10, "host@guests.basilbrass-fixture.dev", 60, 240]);
    const f = new FormData();
    f.set(
      "file",
      new File([new Uint8Array(await wb.xlsx.writeBuffer()) as unknown as BlobPart], "g.xlsx"),
    );
    const res = await liveUpload(
      new NextRequest("http://localhost/api/v1/live/upload", { method: "POST", body: f } as never),
    );
    expect(res.status).toBe(201);
  }
  const post = (b: unknown) =>
    rsvp(
      new NextRequest("http://localhost/api/v1/rsvp", {
        method: "POST",
        body: JSON.stringify(b),
        headers: { "x-forwarded-for": "10.1.1.1" },
      } as never),
    );

  it("the invitation carries working signed links, and submitting the form confirms the guest and acknowledges", async () => {
    await createEvent();
    const invite = (sendMail.mock.calls as unknown as { html: string }[][])[0][0];
    const link = /href="(https:\/\/site\.test\/rsvp\/([^"?]+)\?a=yes)"/.exec(invite.html);
    expect(link).not.toBeNull();
    const token = link![2];
    sendMail.mockClear();
    const res = await post({
      token,
      answer: "yes",
      extraGuests: 1,
      diets: ["Vegetarian", "<b>"],
      note: "Looking forward",
    });
    expect(res.status).toBe(200);
    expect((await res.json()).data.recorded).toBe(true);
    const ack = (sendMail.mock.calls as unknown as { to: string; subject: string }[][])[0]?.[0];
    expect(ack?.to).toBe(ADDR);
    // Sending the same answer again is a duplicate, not a second acknowledgement.
    sendMail.mockClear();
    expect(
      (
        await (
          await post({
            token,
            answer: "yes",
            extraGuests: 1,
            diets: ["Vegetarian"],
            note: "Looking forward",
          })
        ).json()
      ).data.duplicate,
    ).toBe(true);
    expect(sendMail).not.toHaveBeenCalled();
  });
  it("refuses a forged or missing token and a bad answer, and does nothing", async () => {
    await createEvent();
    sendMail.mockClear();
    expect((await post({ token: "nope", answer: "yes" })).status).toBe(403);
    const t = signRsvpToken(
      { eventId: "EV-FORM", address: ADDR, expiresAt: Date.now() + 1e6 },
      SECRET,
    );
    expect((await post({ token: t, answer: "maybe" })).status).toBe(400);
    expect(sendMail).not.toHaveBeenCalled();
  });
  it("is off (404) without the secret", async () => {
    vi.stubEnv("INBOUND_RSVP_SECRET", "");
    expect((await post({ token: "x", answer: "yes" })).status).toBe(404);
  });
});
