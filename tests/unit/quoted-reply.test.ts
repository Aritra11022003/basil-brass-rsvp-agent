import { describe, expect, it } from "vitest";
import { stripQuotedReply } from "@/lib/rsvp/interpretation";

// Regression tests for the quoted-invitation defect found by the adversarial suite: a plain "Yes" that quoted our invitation (which says "To stop
// receiving emails, reply and ask to opt out") was read as an opt-out.
const INVITE =
  "Dear Guest 1, you are invited to Dinner. Please reply to this email to say whether you can attend, how many additional guests (if any) will join you, and any dietary requirements or allergies. Please reply within 120 minutes. To stop receiving emails, reply and ask to opt out.";

describe("stripQuotedReply", () => {
  it("keeps a plain reply unchanged", () =>
    expect(stripQuotedReply("Yes, bringing my wife")).toBe("Yes, bringing my wife"));
  it("drops '>' quoted lines", () => expect(stripQuotedReply(`Yes\n> ${INVITE}`)).toBe("Yes"));
  it("drops everything after an 'On ... wrote:' line", () =>
    expect(
      stripQuotedReply(
        `No, sorry\n\nOn Mon, 29 Nov 2026 at 09:00, Basil & Brass <x@example.com> wrote:\n${INVITE}`,
      ),
    ).toBe("No, sorry"));
  it("drops Outlook-style original-message blocks and forwarded headers", () => {
    expect(stripQuotedReply(`Maybe\n-----Original Message-----\nFrom: a\n${INVITE}`)).toBe("Maybe");
    expect(
      stripQuotedReply(`Yes\n________________________________\nFrom: Basil\nSent: Monday`),
    ).toBe("Yes");
  });
  it("removes our own invitation sentences if they were pasted back without quote marks", () => {
    const r = stripQuotedReply(`Yes ${INVITE}`);
    expect(r).not.toMatch(/opt out|dietary requirements/i);
    expect(r.startsWith("Yes")).toBe(true);
  });
  it("handles CRLF line endings", () =>
    expect(stripQuotedReply("Yes\r\n> quoted\r\n> more")).toBe("Yes"));
  it("a reply that is only a quote becomes empty (so it is asked, never read as an opt-out)", () =>
    expect(stripQuotedReply(`> ${INVITE}`)).toBe(""));
  it("does not strip legitimate words from the guest's own text", () => {
    expect(stripQuotedReply("From my side: yes, and I wrote the menu myself")).toContain("yes");
    expect(stripQuotedReply("I'll stop by early. Yes!")).toBe("I'll stop by early. Yes!");
  });
});
