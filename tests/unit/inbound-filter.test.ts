import { describe, expect, it } from "vitest";
import { classifyInbound } from "@/lib/integrations/inbound-filter";

// Every rule of the automatic-message filter, and the replies it must NOT catch. A wrongly discarded RSVP is as bad as a loop, so the false-positive cases
// matter as much as the detections.

const human = (body: string, over: Record<string, unknown> = {}) =>
  classifyInbound({
    from: "asha@guests.example-guest.dev",
    subject: "Re: [EV-01] You are invited: Dinner",
    body,
    ...over,
  });

describe("people replying are never filtered", () => {
  it.each([
    "Yes",
    "Yes, bringing my wife, she is vegetarian",
    "Sorry, we can't make it this time.",
    "Maybe, let me check my calendar",
    "Please stop emailing me",
    "Count me in! 👍",
    "I'll be there, and I'm allergic to nuts.",
    "👍",
  ])("%s", (body) => expect(human(body)).toEqual({ kind: "human", reasons: [] }));

  it("a long message is a reply even if it quotes out-of-office wording", () => {
    const body = `Thanks for the invitation. ${"We are looking forward to it and have a few questions about parking and timing. ".repeat(10)} I am out of office until Monday.`;
    expect(body.length).toBeGreaterThan(700);
    expect(human(body).kind).toBe("human");
  });

  it("a short RSVP that mentions being away is still a reply (the RSVP wording wins over the weak signal)", () => {
    expect(human("I'm out of the office that week, but yes, count me in").kind).toBe("human");
    expect(human("I am travelling that day so sorry, I can't make it").kind).toBe("human");
    expect(
      human("I will be away on leave, we'll be there on the 12th though, bringing 1").kind,
    ).toBe("human");
  });

  it("headers that appear on ordinary mail do not count", () => {
    expect(
      human("Yes", {
        headers: {
          "Auto-Submitted": "no",
          "Content-Type": "text/plain; charset=utf-8",
          Precedence: "normal",
          "Return-Path": "<asha@guests.example-guest.dev>",
        },
      }).kind,
    ).toBe("human");
  });

  it("a guest whose address merely contains a system word is not a system sender", () => {
    expect(human("Yes", { from: "post.master@guests.example-guest.dev" }).kind).toBe("human");
    expect(human("Yes", { from: "Noor Reply <noor.reply@guests.example-guest.dev>" }).kind).toBe(
      "human",
    );
  });
});

describe("strong signals: ignored", () => {
  it.each([
    ["Auto-Submitted: auto-replied", { "Auto-Submitted": "auto-replied" }, "auto_reply"],
    [
      "Auto-Submitted: auto-generated (any case of the header name)",
      { "AUTO-submitted": "auto-generated" },
      "auto_reply",
    ],
    ["Precedence: auto_reply", { Precedence: "auto_reply" }, "auto_reply"],
    ["Precedence: bulk", { precedence: "bulk" }, "auto_reply"],
    ["X-Autoreply", { "X-Autoreply": "yes" }, "auto_reply"],
    ["X-Autorespond", { "X-Autorespond": "1" }, "auto_reply"],
    ["X-Failed-Recipients", { "X-Failed-Recipients": "x@y.dev" }, "bounce"],
    [
      "a delivery-status report",
      { "Content-Type": "multipart/report; report-type=delivery-status; boundary=abc" },
      "bounce",
    ],
    [
      "a read receipt report",
      { "Content-Type": "multipart/report; report-type=disposition-notification" },
      "bounce",
    ],
    ["an empty Return-Path", { "Return-Path": "<>" }, "bounce"],
  ])("%s", (_n, headers, kind) => {
    const c = human("Thanks for your message", { headers });
    expect(c.kind).toBe(kind);
    expect(c.reasons.length).toBeGreaterThan(0);
  });

  it.each([
    ["Automatic reply: [EV-01] You are invited", "auto_reply"],
    ["Auto-Reply: [EV-01] You are invited", "auto_reply"],
    ["Autoreply: Dinner", "auto_reply"],
    ["Out of Office: [EV-01] You are invited", "auto_reply"],
    ["RE: Out of office", "auto_reply"],
    ["OOO until the 12th", "auto_reply"],
    ["Away from the office", "auto_reply"],
    ["On annual leave", "auto_reply"],
    ["Undeliverable: [EV-01] You are invited", "bounce"],
    ["Mail delivery failed: returning message to sender", "bounce"],
    ["Delivery Status Notification (Failure)", "bounce"],
    ["Returned mail: see transcript for details", "bounce"],
    ["Failure notice", "bounce"],
    ["Your message couldn't be delivered", "bounce"],
    ["Read: [EV-01] You are invited", "bounce"],
  ])("subject %j", (subject, kind) => expect(human("Hello", { subject }).kind).toBe(kind));

  it.each([
    ["MAILER-DAEMON@mail.provider.dev", "bounce"],
    ["Mail Delivery Subsystem <mailer-daemon@googlemail.com>", "bounce"],
    ["postmaster@guests.example-guest.dev", "bounce"],
    ["noreply@vendor.dev", "auto_reply"],
    ["no-reply@vendor.dev", "auto_reply"],
    ["do-not-reply@vendor.dev", "auto_reply"],
    ["donotreply@vendor.dev", "auto_reply"],
  ])("sender %j", (from, kind) => expect(human("Hello", { from }).kind).toBe(kind));

  it("a bounce outranks an auto-reply when both are present, and every reason is reported", () => {
    const c = human("x", {
      from: "mailer-daemon@x.dev",
      subject: "Automatic reply: hi",
      headers: { "Auto-Submitted": "auto-replied" },
    });
    expect(c.kind).toBe("bounce");
    expect(c.reasons.length).toBeGreaterThanOrEqual(3);
  });

  it("a strong signal beats RSVP wording: an auto-reply that says 'yes' is still an auto-reply", () => {
    expect(
      human("Yes I have received your message and will respond soon", {
        headers: { "Auto-Submitted": "auto-replied" },
      }).kind,
    ).toBe("auto_reply");
  });
});

describe("weak signals: held for review, never answered", () => {
  it.each([
    "Thank you for your email. I am currently out of the office and will respond when I return on the 14th.",
    "I'm away on vacation until the 20th. For urgent matters please contact my colleague.",
    "This is an automatic reply. I will get back to you when I return.",
    "This is an automated message. Please do not reply to this email.",
    "Your message could not be delivered to the following recipient.",
    "Delivery to the following recipients has failed permanently.",
  ])("%s", (body) => {
    const c = human(body);
    expect(c.kind).toBe("possible_auto_reply");
    expect(c.reasons).toEqual(["automatic-looking wording"]);
  });

  it("an X-Auto-Response-Suppress header alone also holds a short message with no RSVP wording", () => {
    expect(
      human("Received, thanks.", { headers: { "X-Auto-Response-Suppress": "All" } }).kind,
    ).toBe("possible_auto_reply");
    expect(human("Yes, count me in", { headers: { "X-Auto-Response-Suppress": "All" } }).kind).toBe(
      "human",
    );
  });
});
