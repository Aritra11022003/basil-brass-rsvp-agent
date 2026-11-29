import { describe, expect, it } from "vitest";
import { allocate } from "@/lib/rsvp/allocation";
import {
  activateEvent,
  closeEvent,
  currentAllocation,
  processReply,
  sendReminders,
} from "@/lib/rsvp/engine";
import { fallbackResult } from "@/lib/rsvp/fallback";
import { csvCell, guestsCsv, summaryCsv } from "@/lib/rsvp/report";
import {
  MAX_REMINDERS,
  canSendClarification,
  nextStatus,
  partySize,
  reminderEligible,
} from "@/lib/rsvp/rules";
import { decide } from "@/lib/rsvp/interpretation";
import type { EventConfig, EventState, GuestRecord } from "@/lib/rsvp/types";

const T0 = 1_800_000_000_000;
const MIN = 60_000;
const config = (over: Partial<EventConfig> = {}): EventConfig => ({
  eventId: "EV-T",
  eventName: "Test Dinner",
  venueCapacity: 5,
  hostEmail: "host@example.com",
  reminderGapMinutes: 30,
  rsvpWindowMinutes: 120,
  ...over,
});
const guests = (n: number, vipIds: number[] = []): GuestRecord[] =>
  Array.from({ length: n }, (_, i) => ({
    guestId: `G${i + 1}`,
    name: `Guest ${i + 1}`,
    email: `g${i + 1}@example.com`,
    vip: vipIds.includes(i + 1),
    rowNumber: i + 2,
  }));
const interpret = async (m: string) => fallbackResult(m);

async function say(state: EventState, n: number, body: string, at = T0 + MIN) {
  const r = await processReply(state, { from: `g${n}@example.com`, body }, interpret, at);
  return r;
}

describe("activation", () => {
  it("creates one simulated invitation per guest and no real sending", () => {
    const s = activateEvent(config(), guests(3), T0, "test");
    expect(s.messages).toHaveLength(3);
    expect(s.messages.every((m) => m.kind === "invitation" && m.direction === "outbound")).toBe(
      true,
    );
    expect(s.guests.every((g) => g.status === "INVITED")).toBe(true);
    expect(s.windowEndsAt).toBe(T0 + 120 * MIN);
  });
});

describe("reply processing", () => {
  it("confirms, declines and records plus-ones and dietary needs with evidence", async () => {
    let s = activateEvent(config(), guests(3), T0, "t");
    s = (await say(s, 1, "Yes, bringing my wife, she is vegetarian")).state;
    s = (await say(s, 2, "Sorry, can't make it")).state;
    expect(s.guests[0]).toMatchObject({ status: "CONFIRMED", plusOnes: 1 });
    expect(s.guests[0].dietary[0]).toMatchObject({ requirement: "vegetarian" });
    expect(s.guests[1].status).toBe("DECLINED");
    expect(s.guests[2].status).toBe("INVITED");
  });

  it("sends at most one clarification per guest, ever", async () => {
    let s = activateEvent(config(), guests(1), T0, "t");
    s = (await say(s, 1, "maybe")).state;
    s = (await say(s, 1, "not sure, I might come")).state;
    s = (await say(s, 1, "we will see")).state;
    expect(s.messages.filter((m) => m.kind === "clarification")).toHaveLength(1);
    expect(s.guests[0].clarificationsSent).toBe(1);
    expect(s.guests[0].status).toBe("MAYBE");
  });

  it("opt-out overrides everything and silences all later messages", async () => {
    let s = activateEvent(config(), guests(2), T0, "t");
    s = (await say(s, 1, "Yes I'll come, but please stop emailing me")).state;
    expect(s.guests[0].status).toBe("OPTED_OUT");
    expect(s.guests[0].plusOnes).toBe(0);
    const before = s.messages.length;
    const r = await say(s, 1, "Actually yes, count me in");
    expect(r.state.guests[0].status).toBe("OPTED_OUT");
    expect(r.state.messages.slice(before).every((m) => m.direction === "inbound")).toBe(true);
    // reminders never reach an opted-out guest
    const rem = sendReminders(r.state, T0 + 31 * MIN);
    expect(
      rem.state.messages.filter((m) => m.guestId === "G1" && m.kind === "reminder"),
    ).toHaveLength(0);
    expect(
      rem.state.messages.filter((m) => m.guestId === "G2" && m.kind === "reminder"),
    ).toHaveLength(1);
  });

  it("ignores a duplicate reply and rejects empty, unknown, closed and ambiguous cases clearly", async () => {
    let s = activateEvent(config(), guests(2), T0, "t");
    s = (await say(s, 1, "Yes")).state;
    const dup = await say(s, 1, "  yes ");
    expect(dup.outcome.code).toBe("duplicate_reply");
    expect(dup.state.guests[0].status).toBe("CONFIRMED");
    expect((await say(s, 2, "   ")).outcome).toMatchObject({ ok: false, code: "empty_reply" });
    const unknown = await processReply(
      s,
      { from: "nobody@example.com", body: "yes" },
      interpret,
      T0 + MIN,
    );
    expect(unknown.outcome).toMatchObject({ ok: false, code: "unknown_guest" });
    expect(unknown.state.messages.at(-1)?.kind).toBe("rejected_reply");
    expect(unknown.state.guests).toEqual(s.guests);
    const shared = activateEvent(
      config(),
      [guests(1)[0], { ...guests(2)[1], email: "g1@example.com" }],
      T0,
      "t",
    );
    expect((await say(shared, 1, "yes")).outcome.code).toBe("ambiguous_sender");
    expect(
      (
        await processReply(
          shared,
          { from: "g1@example.com", guestId: "G2", body: "yes" },
          interpret,
          T0 + MIN,
        )
      ).state.guests[1].status,
    ).toBe("CONFIRMED");
    const closed = closeEvent(s, T0 + 2 * MIN).state;
    expect((await say(closed, 2, "yes")).outcome).toMatchObject({
      ok: false,
      code: "event_closed",
    });
  });

  it("records a late reply without changing the RSVP", async () => {
    let s = activateEvent(config(), guests(1), T0, "t");
    const late = await say(s, 1, "Yes", T0 + 121 * MIN);
    expect(late.outcome.code).toBe("late_reply");
    expect(late.state.guests[0].status).toBe("INVITED");
    expect(late.state.guests[0].lateReply).toBe(true);
    s = closeEvent(late.state, T0 + 130 * MIN).state;
    expect(s.report?.unresolved.some((u) => /after the RSVP window/.test(u.reason))).toBe(true);
  });

  it("escalates only a VIP who never replied, once, at closure (an unclear VIP is counted as not attending)", async () => {
    let s = activateEvent(config(), guests(3, [1, 2]), T0, "t");
    s = (await say(s, 1, "maybe")).state; // VIP replies unclearly: one clarification, no escalation
    s = (await say(s, 1, "I might")).state;
    expect(s.messages.filter((m) => m.kind === "host_notification")).toHaveLength(0);
    s = closeEvent(s, T0 + 5 * MIN).state; // VIP G2 never replied
    const notes = s.messages.filter((m) => m.kind === "host_notification");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      address: "host@example.com",
      guestId: "G2",
      subject: "[EV-T] ESCALATION [G2]",
    });
    expect(
      closeEvent(s, T0 + 9 * MIN).state.messages.filter((m) => m.kind === "host_notification"),
    ).toHaveLength(1);
  });

  it("does not invent a party size for an ambiguous plus-one", async () => {
    let s = activateEvent(config(), guests(1), T0, "t");
    s = (await say(s, 1, "Yes, we'll be there")).state;
    expect(s.guests[0]).toMatchObject({
      status: "CONFIRMED",
      plusOnes: 0,
      plusOneUnresolved: true,
    });
    expect(s.messages.some((m) => m.kind === "clarification")).toBe(true);
    expect(currentAllocation(s).rows[0].partySize).toBe(1);
  });
});

describe("reminders", () => {
  it("go only to non-repliers after the gap, at most MAX_REMINDERS, and never after the window", async () => {
    let s = activateEvent(config(), guests(2), T0, "t");
    s = (await say(s, 1, "yes")).state;
    expect(sendReminders(s, T0 + 10 * MIN).sent).toBe(0);
    const r1 = sendReminders(s, T0 + 31 * MIN);
    expect(r1.sent).toBe(1);
    expect(
      r1.state.messages.filter((m) => m.kind === "reminder" && m.guestId === "G2"),
    ).toHaveLength(1);
    const r2 = sendReminders(r1.state, T0 + 62 * MIN);
    expect(r2.sent).toBe(1);
    expect(sendReminders(r2.state, T0 + 93 * MIN).sent).toBe(0); // MAX_REMINDERS reached
    expect(MAX_REMINDERS).toBe(2);
    expect(sendReminders(activateEvent(config(), guests(1), T0, "t"), T0 + 125 * MIN).sent).toBe(0);
  });

  it("reminderEligible is pure", () => {
    const g = { status: "INVITED" as const, remindersSent: 0, lastContactAt: T0, replyCount: 0 };
    expect(reminderEligible(g, { reminderGapMinutes: 30 }, T0 + 30 * MIN, T0 + 120 * MIN)).toBe(
      true,
    );
    expect(
      reminderEligible(
        { ...g, replyCount: 1 },
        { reminderGapMinutes: 30 },
        T0 + 30 * MIN,
        T0 + 120 * MIN,
      ),
    ).toBe(false);
  });
});

describe("rules", () => {
  it("transitions and clarification eligibility", () => {
    expect(nextStatus("INVITED", decide(fallbackResult("yes").interpretation))).toBe("CONFIRMED");
    expect(
      nextStatus("CONFIRMED", decide(fallbackResult("sorry can't make it").interpretation)),
    ).toBe("DECLINED");
    expect(nextStatus("OPTED_OUT", decide(fallbackResult("yes").interpretation))).toBe("OPTED_OUT");
    expect(canSendClarification({ status: "UNCLEAR", clarificationsSent: 0 })).toBe(true);
    expect(canSendClarification({ status: "UNCLEAR", clarificationsSent: 1 })).toBe(false);
    expect(canSendClarification({ status: "OPTED_OUT", clarificationsSent: 0 })).toBe(false);
    expect(partySize({ plusOnes: 2 })).toBe(3);
  });
});

describe("allocation", () => {
  const confirmed = (s: EventState, who: Array<[number, string]>) => who;
  it("seats VIPs first, keeps parties whole, waitlists what does not fit and never exceeds capacity", async () => {
    let s = activateEvent(config({ venueCapacity: 5 }), guests(5, [4]), T0, "t");
    s = (await say(s, 1, "Yes, party of 3")).state; // 3
    s = (await say(s, 2, "Yes, party of 3")).state; // 3 -> does not fit after the first 3 when VIP seated first
    s = (await say(s, 3, "yes")).state; // 1
    s = (await say(s, 4, "yes +1")).state; // VIP party of 2, confirmed last but seated first
    const a = currentAllocation(s);
    const by = Object.fromEntries(a.rows.map((r) => [r.guestId, r]));
    expect(by.G4).toMatchObject({ outcome: "ALLOCATED", partySize: 2, order: 1 });
    expect(by.G1).toMatchObject({ outcome: "ALLOCATED", partySize: 3 });
    expect(by.G2.outcome).toBe("WAITLISTED"); // 3 > 0 remaining
    expect(by.G3.outcome).toBe("WAITLISTED"); // 0 remaining
    expect(a.allocatedHeadcount).toBe(5);
    expect(a.remainingCapacity).toBe(0);
    void confirmed;
  });

  it("lets a later smaller party use seats a larger party could not", async () => {
    let s = activateEvent(config({ venueCapacity: 4 }), guests(3), T0, "t");
    s = (await say(s, 1, "yes party of 3")).state;
    s = (await say(s, 2, "yes party of 3")).state;
    s = (await say(s, 3, "yes")).state;
    const by = Object.fromEntries(currentAllocation(s).rows.map((r) => [r.guestId, r.outcome]));
    expect(by).toEqual({ G1: "ALLOCATED", G2: "WAITLISTED", G3: "ALLOCATED" });
  });

  it("promotes a waitlisted party when an earlier guest declines or opts out", async () => {
    let s = activateEvent(config({ venueCapacity: 2 }), guests(2), T0, "t");
    s = (await say(s, 1, "yes party of 2")).state;
    s = (await say(s, 2, "yes party of 2")).state;
    expect(currentAllocation(s).rows[1].outcome).toBe("WAITLISTED");
    s = (await say(s, 1, "Sorry, I can't make it after all")).state;
    expect(currentAllocation(s).rows[1].outcome).toBe("ALLOCATED");
  });

  it("leaves unanswered VIPs unresolved and gives declined and opted-out guests no seats", async () => {
    let s = activateEvent(config(), guests(3, [1]), T0, "t");
    s = (await say(s, 2, "no thanks")).state;
    s = (await say(s, 3, "unsubscribe")).state;
    const by = Object.fromEntries(currentAllocation(s).rows.map((r) => [r.guestId, r]));
    expect(by.G1.outcome).toBe("UNRESOLVED");
    expect(by.G2).toMatchObject({ outcome: "DECLINED", partySize: 0 });
    expect(by.G3).toMatchObject({ outcome: "OPTED_OUT", partySize: 0 });
    expect(allocate(s.guests, 5).allocatedHeadcount).toBe(0);
  });
});

describe("closure and report", () => {
  it("is idempotent and reports the correct headcount", async () => {
    let s = activateEvent(config({ venueCapacity: 4 }), guests(4), T0, "t");
    s = (await say(s, 1, "yes +1, nut allergy")).state;
    s = (await say(s, 2, "yes")).state;
    s = (await say(s, 3, "yes party of 3")).state;
    const first = closeEvent(s, T0 + 10 * MIN);
    expect(first.outcome.code).toBe("closed");
    const report = first.state.report!;
    expect(report.allocatedHeadcount).toBe(3); // 2 + 1; party of 3 waitlisted
    expect(report.remainingCapacity).toBe(1);
    expect(report.waitlistedParties.map((w) => w.guestId)).toEqual(["G3"]);
    expect(report.unresolved.map((u) => u.guestId)).toContain("G4");
    const second = closeEvent(first.state, T0 + 99 * MIN);
    expect(second.outcome.code).toBe("already_closed");
    expect(second.state).toBe(first.state);
    expect(second.state.report).toEqual(report);
  });

  it("produces valid, injection-safe CSV", () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell(null)).toBe("");
  });

  it("CSV has one row per guest and the documented columns", async () => {
    let s = activateEvent(config(), guests(3), T0, "t");
    s = (await say(s, 1, "yes")).state;
    const report = closeEvent(s, T0 + MIN).state.report!;
    const lines = guestsCsv(report).trim().split("\r\n");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe(
      "event_id,event_name,venue_capacity,guest_id,name,email,vip,final_status,party_size,plus_ones,headcount_status,allocation_outcome,reason,dietary,unresolved",
    );
    expect(summaryCsv(report)).toContain("final_allocated_headcount,1");
  });
});
