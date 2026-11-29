import { describe, expect, it } from "vitest";
import { activateEvent, closeEvent, processReply, sendReminders } from "@/lib/rsvp/engine";
import { fallbackResult } from "@/lib/rsvp/fallback";
import type { EventConfig, EventState, GuestRecord } from "@/lib/rsvp/types";

// Conformance with the ORIGINAL mid-term brief ("Getting the Headcount Right at Basil & Brass"), checked sentence by sentence:
//  - every email subject starts with the event id, e.g. [EV-01]
//  - guests are emailed once at the start; reminders only after the gap, at most two; a declined guest, or anyone who asks to be left alone, is never emailed again
//  - a "maybe" or unclear reply gets ONE clarifying email, and if still unclear the guest is counted as not attending
//  - plus-ones take seats; VIPs first, then reply order; whoever does not fit is told clearly they are on the waitlist
//  - an unanswered VIP is not counted, and the host is told in a separate email "ESCALATION [G004]"
//  - when the window closes the host gets ONE email "Final headcount" with lines "G001 | ATTENDING | 2", a total and a count of each dietary requirement
//  - the system never contacts the caterer: the only addresses are guests and the host

const MIN = 60_000;
const T0 = 1_800_000_000_000;
const EVENT: EventConfig = {
  eventId: "EV-01",
  eventName: "Annual Client Dinner",
  venueCapacity: 5,
  hostEmail: "host@example.com",
  reminderGapMinutes: 15,
  rsvpWindowMinutes: 45,
};
const guest = (n: number, vip = false): GuestRecord => ({
  guestId: `G00${n}`,
  name: `Guest ${n}`,
  email: `g${n}@example.com`,
  vip,
  rowNumber: n + 1,
});
const interpret = async (m: string) => fallbackResult(m);
const say = (s: EventState, n: number, body: string, at = T0 + 2 * MIN) =>
  processReply(s, { from: `g${n}@example.com`, body }, interpret, at);

const fresh = (guests: GuestRecord[], over: Partial<EventConfig> = {}) =>
  activateEvent({ ...EVENT, ...over }, guests, T0, "brief");

describe("subjects and recipients", () => {
  it("every outbound email subject starts with [EV-01] and goes only to a guest or the host", async () => {
    let s = fresh([guest(1), guest(2, true), guest(3), guest(4), guest(5)]);
    s = (await say(s, 1, "Yes, party of 4")).state;
    s = (await say(s, 3, "maybe")).state;
    s = (await say(s, 4, "Yes +2")).state; // 3 seats, does not fit after party of 4 (capacity 5) -> waitlisted
    s = sendReminders(s, T0 + 20 * MIN).state;
    s = closeEvent(s, T0 + 50 * MIN).state;
    const outbound = s.messages.filter((m) => m.direction === "outbound");
    expect(outbound.length).toBeGreaterThan(5);
    for (const m of outbound) expect(m.subject.startsWith("[EV-01] "), m.subject).toBe(true);
    const allowed = new Set([...s.guests.map((g) => g.guest.email), "host@example.com"]);
    for (const m of outbound) expect(allowed.has(m.address), m.address).toBe(true);
  });
});

describe("who is never emailed again", () => {
  it("a declined guest receives nothing after declining (no acknowledgement, no reminder, no waitlist notice)", async () => {
    let s = fresh([guest(1), guest(2)]);
    s = (await say(s, 1, "Sorry, I can't make it")).state;
    s = sendReminders(s, T0 + 20 * MIN).state;
    s = sendReminders(s, T0 + 40 * MIN).state;
    s = closeEvent(s, T0 + 50 * MIN).state;
    expect(
      s.messages
        .filter((m) => m.direction === "outbound" && m.guestId === "G001")
        .map((m) => m.kind),
    ).toEqual(["invitation"]);
  });

  it("a guest who asks to be left alone receives nothing afterwards", async () => {
    let s = fresh([guest(1), guest(2)]);
    s = (await say(s, 1, "Please stop emailing me")).state;
    s = sendReminders(s, T0 + 20 * MIN).state;
    s = closeEvent(s, T0 + 50 * MIN).state;
    expect(
      s.messages
        .filter((m) => m.direction === "outbound" && m.guestId === "G001")
        .map((m) => m.kind),
    ).toEqual(["invitation"]);
  });
});

describe("reminders", () => {
  it("non-repliers get a reminder after the gap and no more than two in all", async () => {
    let s = fresh([guest(1)]);
    expect(sendReminders(s, T0 + 10 * MIN).sent).toBe(0);
    s = sendReminders(s, T0 + 16 * MIN).state;
    s = sendReminders(s, T0 + 32 * MIN).state;
    const third = sendReminders(s, T0 + 44 * MIN);
    expect(third.sent).toBe(0);
    expect(third.state.messages.filter((m) => m.kind === "reminder")).toHaveLength(2);
  });
});

describe("unclear replies", () => {
  it("one clarifying email, then still unclear means counted as not attending", async () => {
    let s = fresh([guest(1), guest(2)]);
    s = (await say(s, 1, "maybe, let me check")).state;
    s = (await say(s, 1, "still not sure honestly")).state;
    expect(s.messages.filter((m) => m.kind === "clarification")).toHaveLength(1);
    s = closeEvent(s, T0 + 50 * MIN).state;
    const line = s.report!.finalEmail.body.split("\n").find((l) => l.startsWith("G001 |"));
    expect(line).toBe("G001 | DECLINED | 0");
  });

  it("a clear answer to the clarification confirms the guest", async () => {
    let s = fresh([guest(1)]);
    s = (await say(s, 1, "maybe")).state;
    s = (await say(s, 1, "Yes, count me in", T0 + 4 * MIN)).state;
    expect(s.guests[0].status).toBe("CONFIRMED");
    s = closeEvent(s, T0 + 50 * MIN).state;
    expect(s.report!.finalEmail.body).toContain("G001 | ATTENDING | 1");
  });
});

describe("waitlist notices", () => {
  it("everyone who does not fit is told clearly, once; a promotion is announced when a seat opens", async () => {
    let s = fresh([guest(1), guest(2), guest(3)], { venueCapacity: 3 });
    s = (await say(s, 1, "Yes, party of 3")).state;
    s = (await say(s, 2, "Yes, bringing my wife")).state; // party of 2, no room
    s = (await say(s, 3, "yes")).state; // party of 1, no room either
    const waitlisted = (id: string) =>
      s.messages.filter((m) => m.kind === "waitlist" && m.guestId === id);
    expect(waitlisted("G002")).toHaveLength(1);
    expect(waitlisted("G002")[0].body).toContain("waitlist");
    expect(waitlisted("G003")).toHaveLength(1);
    expect(waitlisted("G001")).toHaveLength(0);
    s = (await say(s, 1, "Actually I can't make it after all", T0 + 5 * MIN)).state;
    expect(waitlisted("G002")).toHaveLength(2); // waitlist notice, then the promotion notice
    expect(waitlisted("G002")[1].subject).toContain("seat is now available");
    s = (await say(s, 2, "Yes, bringing my wife again!", T0 + 6 * MIN)).state;
    expect(s.messages.filter((m) => m.kind === "waitlist" && m.guestId === "G002")).toHaveLength(2); // nothing repeated
  });
});

describe("VIP escalation", () => {
  it("an unanswered VIP is not counted and the host gets a separate ESCALATION [G004] email", async () => {
    let s = fresh([guest(1), guest(2), guest(3), guest(4, true)]);
    s = (await say(s, 1, "yes")).state;
    s = closeEvent(s, T0 + 50 * MIN).state;
    const esc = s.messages.filter((m) => m.kind === "host_notification");
    expect(esc).toHaveLength(1);
    expect(esc[0].subject).toBe("[EV-01] ESCALATION [G004]");
    expect(esc[0].address).toBe("host@example.com");
    expect(s.report!.finalEmail.body).toContain("G004 | NO_REPLY | 0");
    expect(s.report!.allocatedHeadcount).toBe(1);
  });
});

describe("the Final headcount email", () => {
  it("is exactly one email to the host, with one line per guest, a total including plus-ones and a count of each dietary requirement", async () => {
    let s = fresh([guest(1), guest(2), guest(3), guest(4, true)], { venueCapacity: 4 });
    s = (await say(s, 1, "Yes, bringing my wife, she is vegetarian")).state; // 2
    s = (await say(s, 2, "Sorry, can't make it")).state;
    s = (await say(s, 3, "Yes, party of 3, one of us is vegetarian and I am allergic to peanuts"))
      .state; // 3 seats, does not fit (2 + 3 > 4)
    s = closeEvent(s, T0 + 50 * MIN).state;
    const finals = s.messages.filter((m) => m.kind === "final_headcount");
    expect(finals).toHaveLength(1);
    expect(finals[0].subject).toBe("[EV-01] Final headcount");
    expect(finals[0].address).toBe("host@example.com");
    const lines = finals[0].body.split("\n");
    expect(lines.slice(0, 4)).toEqual([
      "G001 | ATTENDING | 2",
      "G002 | DECLINED | 0",
      "G003 | WAITLISTED | 0",
      "G004 | NO_REPLY | 0",
    ]);
    expect(finals[0].body).toContain("Total headcount (including plus-ones): 2");
    expect(finals[0].body).toMatch(/vegetarian: 1/);
    expect(finals[0].body).not.toMatch(/peanut/); // waitlisted guest is not in the headcount
  });

  it("closing a second time sends nothing more", async () => {
    let s = fresh([guest(1)]);
    s = (await say(s, 1, "yes")).state;
    s = closeEvent(s, T0 + 50 * MIN).state;
    const again = closeEvent(s, T0 + 60 * MIN);
    expect(again.state.messages.filter((m) => m.kind === "final_headcount")).toHaveLength(1);
    expect(again.state.messages).toHaveLength(s.messages.length);
  });

  it("headcount never exceeds capacity and the total equals the sum of the ATTENDING seats", async () => {
    let s = fresh([guest(1), guest(2), guest(3), guest(4), guest(5)], { venueCapacity: 4 });
    for (let n = 1; n <= 5; n += 1)
      s = (await say(s, n, "Yes, bringing a friend", T0 + (n + 1) * MIN)).state;
    s = closeEvent(s, T0 + 50 * MIN).state;
    const seats = s
      .report!.finalEmail.body.split("\n")
      .filter((l) => /\| ATTENDING \|/.test(l))
      .reduce((n, l) => n + Number(l.split("|")[2]), 0);
    expect(seats).toBe(s.report!.allocatedHeadcount);
    expect(seats).toBeLessThanOrEqual(4);
  });
});
