import { describe, it } from "vitest";
import { guestsCsv, summaryCsv } from "@/lib/rsvp/report";
import { parseEventState } from "@/lib/rsvp/state-validate";
import { Run, check, gid, writeResultsAfterAll, MIN } from "./harness";

// Categories C (capacity and allocation), E (lifecycle and idempotency) and F (reporting and exports). Every scenario goes through activation, the
// production interpretation entry point, allocation, closure, the final report and (where relevant) the CSV. Expectations are written from the plan.

writeResultsAfterAll("c-e-f");

const status = (run: Run, n: number) => run.lines().get(gid(n))!;
const fmt = (run: Run) =>
  [...run.lines()]
    .filter(([, v]) => v.status !== "NO_REPLY")
    .map(([k, v]) => `${k}:${v.status}:${v.seats}`)
    .join(" ");
const sumSeats = (run: Run) =>
  [...run.lines().values()]
    .filter((v) => v.status === "ATTENDING")
    .reduce((n, v) => n + v.seats, 0);

describe("C: capacity and allocation", () => {
  it("C01 capacity exactly filled (3 + 2 = 5)", async () => {
    const r = new Run(4, { config: { venueCapacity: 5 } });
    await r.say(1, "Yes, party of 3");
    await r.say(2, "Yes +1");
    r.close();
    check({
      id: "C01",
      category: "C",
      description: "capacity exactly filled",
      traces: "E8",
      expected: "G001 ATTENDING 3, G002 ATTENDING 2, total 5, none waitlisted",
      actual: fmt(r),
      pass:
        status(r, 1).seats === 3 &&
        status(r, 2).seats === 2 &&
        sumSeats(r) === 5 &&
        r.state.report!.remainingCapacity === 0,
    });
  });
  it("C02 one seat remaining is used by a single guest", async () => {
    const r = new Run(3, { config: { venueCapacity: 4 } });
    await r.say(1, "Yes, party of 3");
    await r.say(2, "Yes");
    r.close();
    check({
      id: "C02",
      category: "C",
      description: "last seat taken by a single",
      traces: "E8",
      expected: "both attending, total 4",
      actual: fmt(r),
      pass: status(r, 2).status === "ATTENDING" && sumSeats(r) === 4,
    });
  });
  it("C03 party larger than the remaining capacity is waitlisted whole and told once", async () => {
    const r = new Run(3, { config: { venueCapacity: 4 } });
    await r.say(1, "Yes, party of 3");
    await r.say(2, "Yes, party of 3");
    r.close();
    check({
      id: "C03",
      category: "C",
      description: "party too big",
      traces: "E9",
      expected: "G002 WAITLISTED 0, total 3, one waitlist notice",
      actual: `${fmt(r)} notices=${r.outbound(2, "waitlist").length}`,
      pass:
        status(r, 2).status === "WAITLISTED" &&
        sumSeats(r) === 3 &&
        r.outbound(2, "waitlist").length === 1,
    });
  });
  it("C04 a smaller party behind one that does not fit may take the remaining seat (R2)", async () => {
    const r = new Run(3, { config: { venueCapacity: 4 } });
    await r.say(1, "Yes, party of 3");
    await r.say(2, "Yes, party of 3");
    await r.say(3, "Yes");
    r.close();
    check({
      id: "C04",
      category: "C",
      description: "skip and continue",
      traces: "R2",
      expected: "G002 WAITLISTED, G003 ATTENDING, total 4",
      actual: fmt(r),
      pass:
        status(r, 2).status === "WAITLISTED" &&
        status(r, 3).status === "ATTENDING" &&
        sumSeats(r) === 4,
    });
  });
  it("C05 a VIP who replies last still gets a seat ahead of earlier non-VIPs", async () => {
    const r = new Run(4, { vips: [4], config: { venueCapacity: 3 } });
    await r.say(1, "Yes");
    await r.say(2, "Yes");
    await r.say(3, "Yes");
    await r.say(4, "Yes");
    r.close();
    check({
      id: "C05",
      category: "C",
      description: "late VIP",
      traces: "E9",
      expected: "G004 ATTENDING, G003 WAITLISTED",
      actual: fmt(r),
      pass:
        status(r, 4).status === "ATTENDING" &&
        status(r, 3).status === "WAITLISTED" &&
        status(r, 1).status === "ATTENDING",
    });
  });
  it("C06 multiple VIPs are all seated before non-VIPs, in the order they replied", async () => {
    const r = new Run(4, { vips: [3, 4], config: { venueCapacity: 2 } });
    await r.say(1, "Yes");
    await r.say(2, "Yes");
    await r.say(4, "Yes");
    await r.say(3, "Yes");
    r.close();
    check({
      id: "C06",
      category: "C",
      description: "multiple VIPs",
      traces: "E9",
      expected: "G003 and G004 ATTENDING, G001 and G002 WAITLISTED",
      actual: fmt(r),
      pass:
        status(r, 3).status === "ATTENDING" &&
        status(r, 4).status === "ATTENDING" &&
        status(r, 1).status === "WAITLISTED" &&
        status(r, 2).status === "WAITLISTED",
    });
  });
  it("C07 equal-priority guests are seated strictly in reply order", async () => {
    const r = new Run(3, { config: { venueCapacity: 2 } });
    await r.say(3, "Yes");
    await r.say(1, "Yes");
    await r.say(2, "Yes");
    r.close();
    check({
      id: "C07",
      category: "C",
      description: "reply order",
      traces: "E9",
      expected: "G003 and G001 ATTENDING, G002 WAITLISTED",
      actual: fmt(r),
      pass:
        status(r, 3).status === "ATTENDING" &&
        status(r, 1).status === "ATTENDING" &&
        status(r, 2).status === "WAITLISTED",
    });
  });
  it("C08 a party is never partly seated", async () => {
    const r = new Run(2, { config: { venueCapacity: 3 } });
    await r.say(1, "Yes, party of 4");
    r.close();
    check({
      id: "C08",
      category: "C",
      description: "indivisible party",
      traces: "E8/E9",
      expected: "G001 WAITLISTED 0 seats, headcount 0",
      actual: fmt(r),
      pass: status(r, 1).status === "WAITLISTED" && status(r, 1).seats === 0 && sumSeats(r) === 0,
    });
  });
  it("C09 waitlist keeps reply order and promotes the first waiting party when a seat opens", async () => {
    const r = new Run(4, { config: { venueCapacity: 2 } });
    await r.say(1, "Yes");
    await r.say(2, "Yes");
    await r.say(3, "Yes");
    await r.say(4, "Yes");
    await r.say(1, "Sorry, I can't make it after all");
    r.close();
    check({
      id: "C09",
      category: "C",
      description: "promotion",
      traces: "E9/R4",
      expected: "G001 DECLINED, G003 ATTENDING (promoted, told), G004 WAITLISTED",
      actual: `${fmt(r)} promoted=${r.outbound(3, "waitlist").length}`,
      pass:
        status(r, 1).status === "DECLINED" &&
        status(r, 3).status === "ATTENDING" &&
        status(r, 4).status === "WAITLISTED" &&
        r.outbound(3, "waitlist").length === 2,
    });
  });
  it("C10 declines and opt-outs use no seat", async () => {
    const r = new Run(3, { config: { venueCapacity: 3 } });
    await r.say(1, "No");
    await r.say(2, "Please stop emailing me");
    await r.say(3, "Yes");
    r.close();
    check({
      id: "C10",
      category: "C",
      description: "declines/opt-outs",
      traces: "E5",
      expected: "G001 DECLINED, G002 DECLINED(opt-out), G003 ATTENDING, total 1",
      actual: fmt(r),
      pass:
        sumSeats(r) === 1 &&
        status(r, 1).status === "DECLINED" &&
        status(r, 2).status === "DECLINED",
    });
  });
  it("C11 an unanswered VIP is not counted, reserves no seat, and the host is escalated to exactly once", async () => {
    const r = new Run(3, { vips: [1], config: { venueCapacity: 2 } });
    await r.say(2, "Yes");
    await r.say(3, "Yes");
    r.close();
    r.close();
    const esc = r.state.messages.filter((m) => m.kind === "host_notification");
    check({
      id: "C11",
      category: "C",
      description: "silent VIP",
      traces: "E10/E14",
      expected: "G001 NO_REPLY 0; G002, G003 ATTENDING; one ESCALATION [G001] to host",
      actual: `${fmt(r)} esc=${JSON.stringify(esc.map((e) => e.subject))}`,
      pass:
        status(r, 1).status === "NO_REPLY" &&
        sumSeats(r) === 2 &&
        esc.length === 1 &&
        esc[0].subject === "[EV-01] ESCALATION [G001]" &&
        esc[0].address === "host@example.com",
    });
  });
  it("C12 plus-ones are included in the headcount and the total equals the sum of the lines", async () => {
    const r = new Run(4, { config: { venueCapacity: 20 } });
    await r.say(1, "Yes, party of 2");
    await r.say(2, "Yes, bringing 3 guests");
    await r.say(3, "Yes");
    r.close();
    check({
      id: "C12",
      category: "C",
      description: "plus-ones in headcount",
      traces: "E8/E13",
      expected: "2 + 4 + 1 = 7 and the email total says 7",
      actual: `${sumSeats(r)} ${r.state.report!.finalEmail.body.match(/Total headcount[^\n]*/)}`,
      pass:
        sumSeats(r) === 7 &&
        r.state.report!.finalEmail.body.includes("Total headcount (including plus-ones): 7"),
    });
  });
  it("C13 capacity 1: the VIP gets the only seat", async () => {
    const r = new Run(3, { vips: [3], config: { venueCapacity: 1 } });
    await r.say(1, "Yes");
    await r.say(3, "Yes");
    r.close();
    check({
      id: "C13",
      category: "C",
      description: "capacity one",
      traces: "E9",
      expected: "G003 ATTENDING, G001 WAITLISTED",
      actual: fmt(r),
      pass: status(r, 3).status === "ATTENDING" && status(r, 1).status === "WAITLISTED",
    });
  });
  it("C14 capacity is never exceeded with many guests and mixed party sizes", async () => {
    const r = new Run(30, { vips: [5, 17], config: { venueCapacity: 7 } });
    const phrases = [
      "Yes",
      "Yes, party of 2",
      "Yes, bringing 2 guests",
      "Yes +1",
      "Yes, party of 4",
    ];
    for (let i = 1; i <= 30; i += 1) await r.say(i, phrases[i % phrases.length]);
    r.close();
    check({
      id: "C14",
      category: "C",
      description: "30 guests, capacity 7",
      traces: "E8",
      expected: "headcount <= 7 and equals the sum of the ATTENDING lines",
      actual: `sum=${sumSeats(r)} report=${r.state.report!.allocatedHeadcount}`,
      pass:
        sumSeats(r) <= 7 && sumSeats(r) === r.state.report!.allocatedHeadcount && sumSeats(r) > 0,
    });
  });
  it("C15 a VIP party that does not fit is waitlisted; non-VIPs behind it are still seated", async () => {
    const r = new Run(3, { vips: [1], config: { venueCapacity: 3 } });
    await r.say(1, "Yes, party of 4");
    await r.say(2, "Yes");
    await r.say(3, "Yes");
    r.close();
    check({
      id: "C15",
      category: "C",
      description: "VIP party too big",
      traces: "E8/E9",
      expected: "G001 WAITLISTED, G002 and G003 ATTENDING",
      actual: fmt(r),
      pass:
        status(r, 1).status === "WAITLISTED" &&
        status(r, 2).status === "ATTENDING" &&
        status(r, 3).status === "ATTENDING",
    });
  });
  it("C16 a waitlisted guest gets one notice and no reminders", async () => {
    const r = new Run(3, { config: { venueCapacity: 1 } });
    await r.say(1, "Yes");
    await r.say(2, "Yes");
    r.remind(31);
    r.remind(31);
    r.close();
    check({
      id: "C16",
      category: "C",
      description: "waitlisted gets no reminders",
      traces: "E4/E9",
      expected: "1 waitlist notice, 0 reminders for G002",
      actual: `notices=${r.outbound(2, "waitlist").length} reminders=${r.outbound(2, "reminder").length}`,
      pass: r.outbound(2, "waitlist").length === 1 && r.outbound(2, "reminder").length === 0,
    });
  });
  it("C17 a VIP who replied 'maybe' and never answered is not escalated as silent and counts as not attending", async () => {
    const r = new Run(2, { vips: [1], config: { venueCapacity: 2 } });
    await r.say(1, "maybe");
    r.close();
    check({
      id: "C17",
      category: "C",
      description: "unclear VIP",
      traces: "E7/E10",
      expected: "G001 DECLINED, no ESCALATION (a reply exists)",
      actual: `${fmt(r)} esc=${r.state.messages.filter((m) => m.kind === "host_notification").length}`,
      pass:
        status(r, 1).status === "DECLINED" &&
        r.state.messages.filter((m) => m.kind === "host_notification").length === 0,
    });
  });
  it("C18 a guest who confirms only after the clarification is ordered by that later reply (R5)", async () => {
    const r = new Run(3, { config: { venueCapacity: 2 } });
    await r.say(1, "maybe");
    await r.say(2, "Yes");
    await r.say(3, "Yes");
    await r.say(1, "Yes, I'll come");
    r.close();
    check({
      id: "C18",
      category: "C",
      description: "late confirmation order",
      traces: "R5",
      expected: "G002, G003 ATTENDING; G001 WAITLISTED",
      actual: fmt(r),
      pass:
        status(r, 2).status === "ATTENDING" &&
        status(r, 3).status === "ATTENDING" &&
        status(r, 1).status === "WAITLISTED",
    });
  });
});

describe("E: lifecycle and idempotency", () => {
  it("E01 a duplicate reply changes nothing and sends nothing", async () => {
    const r = new Run(3);
    await r.say(1, "Yes, bringing 2 guests");
    const before = JSON.stringify([
      r.guest(1),
      r.state.messages.filter((m) => m.direction === "outbound").length,
    ]);
    await r.say(1, "Yes, bringing 2 guests");
    const after = JSON.stringify([
      r.guest(1),
      r.state.messages.filter((m) => m.direction === "outbound").length,
    ]);
    check({
      id: "E01",
      category: "E",
      description: "duplicate reply",
      traces: "E12/idempotency",
      expected: "guest and outbound count unchanged apart from reply counters",
      actual: `${r.guest(1).status} plus=${r.guest(1).plusOnes} outbound=${r.state.messages.filter((m) => m.direction === "outbound").length}`,
      pass: r.guest(1).plusOnes === 2 && JSON.parse(before)[1] === JSON.parse(after)[1],
    });
  });
  it("E02 a guest who confirmed and then declines frees the seat (R4)", async () => {
    const r = new Run(2, { config: { venueCapacity: 5 } });
    await r.say(1, "Yes, party of 3");
    await r.say(1, "Sorry, I can't make it after all");
    r.close();
    check({
      id: "E02",
      category: "E",
      description: "confirm then decline",
      traces: "R4",
      expected: "DECLINED 0, headcount 0",
      actual: fmt(r),
      pass: status(r, 1).status === "DECLINED" && sumSeats(r) === 0,
    });
  });
  it("E03 a repeated unclear reply does not trigger a second clarification and ends as not attending", async () => {
    const r = new Run(2);
    await r.say(1, "maybe");
    await r.say(1, "maybe");
    await r.say(1, "maybe again");
    r.close();
    check({
      id: "E03",
      category: "E",
      description: "repeated clarification",
      traces: "E7",
      expected: "exactly 1 clarification; DECLINED at closure",
      actual: `clar=${r.outbound(1, "clarification").length} ${fmt(r)}`,
      pass: r.outbound(1, "clarification").length === 1 && status(r, 1).status === "DECLINED",
    });
  });
  it("E04 closing repeatedly returns the same report and adds no message", async () => {
    const r = new Run(3, { vips: [3] });
    await r.say(1, "Yes");
    const a = r.close();
    const report = JSON.stringify(r.state.report);
    const count = r.state.messages.length;
    const b = r.close();
    r.close();
    check({
      id: "E04",
      category: "E",
      description: "repeated closure",
      traces: "E12",
      expected: "same report, same message count, one Final headcount email",
      actual: `${a.outcome.code} then ${b.outcome.code}; messages ${count} -> ${r.state.messages.length}`,
      pass:
        JSON.stringify(r.state.report) === report &&
        r.state.messages.length === count &&
        r.state.messages.filter((m) => m.kind === "final_headcount").length === 1,
    });
  });
  it("E05 at most two reminders per guest however often reminders are generated", async () => {
    const r = new Run(3, { config: { reminderGapMinutes: 10, rsvpWindowMinutes: 600 } });
    for (let i = 0; i < 8; i += 1) r.remind(11);
    check({
      id: "E05",
      category: "E",
      description: "reminder cap",
      traces: "E4",
      expected: "2 reminders each",
      actual: [1, 2, 3].map((n) => r.outbound(n, "reminder").length).join(","),
      pass: [1, 2, 3].every((n) => r.outbound(n, "reminder").length === 2),
    });
  });
  it("E06 repeated reminder generation in the same minute sends none (the gap is respected)", async () => {
    const r = new Run(2);
    const first = r.remind(31);
    const second = r.remind(0);
    check({
      id: "E06",
      category: "E",
      description: "reminder gap",
      traces: "E4",
      expected: "2 then 0",
      actual: `${first} then ${second}`,
      pass: first === 2 && second === 0,
    });
  });
  it("E07 reminders go only to guests who have not replied", async () => {
    const r = new Run(4);
    await r.say(1, "Yes");
    await r.say(2, "No");
    await r.say(3, "maybe");
    r.remind(31);
    check({
      id: "E07",
      category: "E",
      description: "reminders to non-repliers only",
      traces: "E4/E5",
      expected: "only G004 reminded",
      actual: [1, 2, 3, 4].map((n) => r.outbound(n, "reminder").length).join(","),
      pass:
        [1, 2, 3].every((n) => r.outbound(n, "reminder").length === 0) &&
        r.outbound(4, "reminder").length === 1,
    });
  });
  it("E08 a declined guest receives nothing after declining, through reminders and closure", async () => {
    const r = new Run(3, { vips: [2] });
    await r.say(2, "No");
    const n = r.outbound(2).length;
    r.remind(31);
    r.remind(31);
    r.close();
    check({
      id: "E08",
      category: "E",
      description: "no mail after decline",
      traces: "E5",
      expected: "only the invitation",
      actual: `${n} -> ${r.outbound(2).length}`,
      pass: r.outbound(2).length === n && n === 1,
    });
  });
  it("E09 an opted-out guest receives nothing afterwards", async () => {
    const r = new Run(3);
    await r.say(1, "Please stop emailing me");
    r.remind(31);
    r.remind(31);
    r.close();
    check({
      id: "E09",
      category: "E",
      description: "no mail after opt-out",
      traces: "E5",
      expected: "only the invitation",
      actual: String(r.outbound(1).length),
      pass: r.outbound(1).length === 1,
    });
  });
  it("E10 a reply after closure is refused and the report is unchanged", async () => {
    const r = new Run(3);
    await r.say(1, "Yes");
    r.close();
    const report = JSON.stringify(r.state.report);
    const out = await r.say(2, "Yes, bringing 2 guests");
    check({
      id: "E10",
      category: "E",
      description: "reply after closure",
      traces: "E12",
      expected: "refused; report unchanged",
      actual: `${out.code}`,
      pass: !out.ok && JSON.stringify(r.state.report) === report,
    });
  });
  it("E11 no reminder is generated after the window has closed", async () => {
    const r = new Run(3, { config: { rsvpWindowMinutes: 60 } });
    r.close();
    const sent = r.remind(10);
    check({
      id: "E11",
      category: "E",
      description: "reminders after closure",
      traces: "E4",
      expected: "0",
      actual: String(sent),
      pass: sent === 0,
    });
  });
  it("E12 no reminder is generated once the window time has passed even before closure", async () => {
    const r = new Run(3, { config: { rsvpWindowMinutes: 60, reminderGapMinutes: 30 } });
    const sent = r.remind(61);
    check({
      id: "E12",
      category: "E",
      description: "reminder past the window",
      traces: "E4",
      expected: "0",
      actual: String(sent),
      pass: sent === 0,
    });
  });
  it("E13 the event survives a browser refresh: serialising and reloading gives the same state and report", async () => {
    const r = new Run(5, { vips: [2] });
    await r.say(1, "Yes, bringing 2 guests");
    await r.say(3, "maybe");
    r.close();
    const reloaded = parseEventState(JSON.parse(JSON.stringify(r.state)));
    check({
      id: "E13",
      category: "E",
      description: "refresh persistence",
      traces: "persistence",
      expected: "ok and identical report",
      actual: reloaded.ok ? "ok" : reloaded.error,
      pass:
        reloaded.ok &&
        JSON.stringify(reloaded.state.report) === JSON.stringify(r.state.report) &&
        reloaded.state.guests.length === 5,
    });
  });
  it("E14 the first email goes to every guest exactly once at activation, asking the three questions", async () => {
    const r = new Run(4);
    const inv = r.state.messages.filter((m) => m.kind === "invitation");
    check({
      id: "E14",
      category: "E",
      description: "invitations",
      traces: "E3/E15",
      expected:
        "4 invitations, subjects start [EV-01], each asks coming / bringing anyone / dietary",
      actual: `${inv.length}`,
      pass:
        inv.length === 4 &&
        inv.every(
          (m) =>
            m.subject.startsWith("[EV-01]") &&
            /attend/i.test(m.body) &&
            /additional guests|bring/i.test(m.body) &&
            /dietary/i.test(m.body),
        ),
    });
  });
  it("E15 a reply from an address that is not on the list is refused and changes nothing", async () => {
    const r = new Run(3);
    const before = JSON.stringify(r.state.guests);
    const out = await r.say(1, "Yes", "stranger@example.net");
    check({
      id: "E15",
      category: "E",
      description: "unknown sender",
      traces: "E2/E11",
      expected: "refused, guests unchanged",
      actual: out.code,
      pass: !out.ok && JSON.stringify(r.state.guests) === before,
    });
  });
});

describe("F: reporting and exports", () => {
  it("F01 the Final headcount email: one email, host address, exact subject", async () => {
    const r = new Run(3, { config: { eventId: "EVT-007" } });
    await r.say(1, "Yes");
    r.close();
    const finals = r.state.messages.filter((m) => m.kind === "final_headcount");
    check({
      id: "F01",
      category: "F",
      description: "final email subject",
      traces: "E12/E15",
      expected: "1 email to host@example.com, subject [EVT-007] Final headcount",
      actual: JSON.stringify(finals.map((m) => [m.address, m.subject])),
      pass:
        finals.length === 1 &&
        finals[0].address === "host@example.com" &&
        finals[0].subject === "[EVT-007] Final headcount",
    });
  });
  it("F02 one line per guest in the roster order with the four allowed statuses", async () => {
    const r = new Run(6, { vips: [6] });
    await r.say(1, "Yes");
    await r.say(2, "No");
    await r.say(3, "Yes, party of 9");
    r.close();
    const l = [...r.lines()];
    check({
      id: "F02",
      category: "F",
      description: "line per guest",
      traces: "E12",
      expected: "G001..G006 in order, statuses only ATTENDING/DECLINED/WAITLISTED/NO_REPLY",
      actual: l.map(([k, v]) => `${k}:${v.status}`).join(" "),
      pass:
        l.length === 6 &&
        l.map(([k]) => k).join() === ["G001", "G002", "G003", "G004", "G005", "G006"].join() &&
        l.every(([, v]) => ["ATTENDING", "DECLINED", "WAITLISTED", "NO_REPLY"].includes(v.status)),
    });
  });
  it("F03 dietary counts are exact and cover seated guests only (R6)", async () => {
    const r = new Run(5, { config: { venueCapacity: 3 } });
    await r.say(1, "Yes, I'm vegetarian");
    await r.say(2, "Yes, vegetarian please");
    await r.say(3, "Yes, I'm vegan");
    await r.say(4, "Yes, gluten-free");
    r.close();
    const c = Object.fromEntries(
      r.state.report!.dietaryCounts.map((d) => [d.requirement, d.count]),
    );
    check({
      id: "F03",
      category: "F",
      description: "dietary counts",
      traces: "E13/R6",
      expected: "vegetarian 2, vegan 1; gluten-free not counted (waitlisted)",
      actual: JSON.stringify(c),
      pass:
        c.vegetarian === 2 &&
        c.vegan === 1 &&
        c["gluten-free"] === undefined &&
        r.state.report!.finalEmail.body.includes("vegetarian: 2"),
    });
  });
  it("F04 with nobody stating a dietary need the email says so and invents nothing", async () => {
    const r = new Run(3);
    await r.say(1, "Yes");
    r.close();
    check({
      id: "F04",
      category: "F",
      description: "no dietary",
      traces: "E13",
      expected: "no counts, 'none stated'",
      actual: r.state.report!.finalEmail.body.split("Dietary")[1] ?? "",
      pass:
        r.state.report!.dietaryCounts.length === 0 &&
        /none stated/i.test(r.state.report!.finalEmail.body),
    });
  });
  it("F05 the waitlisted parties in the report match the WAITLISTED lines", async () => {
    const r = new Run(4, { config: { venueCapacity: 2 } });
    await r.say(1, "Yes");
    await r.say(2, "Yes");
    await r.say(3, "Yes, party of 2");
    await r.say(4, "Yes");
    r.close();
    const waitIds = r.state
      .report!.waitlistedParties.map((w) => w.guestId)
      .sort()
      .join();
    const lineIds = [...r.lines()]
      .filter(([, v]) => v.status === "WAITLISTED")
      .map(([k]) => k)
      .sort()
      .join();
    check({
      id: "F05",
      category: "F",
      description: "waitlist consistency",
      traces: "E9/E12",
      expected: "same ids in report and lines",
      actual: `${waitIds} / ${lineIds}`,
      pass: waitIds === lineIds && waitIds === "G003,G004",
    });
  });
  it("F06 every outbound subject starts with the event id and every address is a guest or the host", async () => {
    const r = new Run(5, { vips: [4], config: { eventId: "EV-ZZ" } });
    await r.say(1, "maybe");
    await r.say(2, "Yes");
    r.remind(31);
    r.close();
    const addr = new Set([...r.guests.map((g) => g.email), "host@example.com"]);
    const out = r.state.messages.filter((m) => m.direction === "outbound");
    check({
      id: "F06",
      category: "F",
      description: "subject prefix and recipients",
      traces: "E11/E15",
      expected: "all [EV-ZZ], only guests and host",
      actual: `${out.length} messages`,
      pass: out.every((m) => m.subject.startsWith("[EV-ZZ]") && addr.has(m.address)),
    });
  });
  it("F07 the guest CSV has one row per guest, correct status and party size, and the right columns", async () => {
    const r = new Run(4, { config: { venueCapacity: 3 } });
    await r.say(1, "Yes, party of 2");
    await r.say(2, "No");
    r.close();
    const csv = guestsCsv(r.state.report!).trim().split("\n");
    const head = csv[0].split(",");
    const row = (n: number) => csv[n].split(",");
    check({
      id: "F07",
      category: "F",
      description: "guest CSV",
      traces: "E12",
      expected: "5 lines; G001 ATTENDING party 2; G002 DECLINED 0",
      actual: csv.slice(0, 3).join(" | "),
      pass:
        csv.length === 5 &&
        row(1)[head.indexOf("headcount_status")] === "ATTENDING" &&
        row(1)[head.indexOf("party_size")] === "2" &&
        row(2)[head.indexOf("headcount_status")] === "DECLINED",
    });
  });
  it("F08 CSV escaping: commas, quotes, newlines and spreadsheet formulas in names are neutralised", async () => {
    const r = new Run(3);
    r.state.guests[0].guest.name = 'Smith, "Bob"\nJr';
    r.state.guests[1].guest.name = '=HYPERLINK("http://x","c")';
    r.state.guests[2].guest.name = "@SUM(1)";
    r.close();
    const csv = guestsCsv(r.state.report!);
    check({
      id: "F08",
      category: "F",
      description: "CSV escaping",
      traces: "robustness",
      expected: "quoted/escaped, formulas prefixed with an apostrophe",
      actual: csv.split("\n").slice(1, 5).join(" | ").slice(0, 200),
      pass:
        csv.includes('"Smith, ""Bob""\nJr"') &&
        csv.includes("'=HYPERLINK") &&
        csv.includes("'@SUM") &&
        !/(^|,)=HYPERLINK/m.test(csv),
    });
  });
  it("F09 the summary CSV agrees with the report", async () => {
    const r = new Run(4, { config: { venueCapacity: 3 } });
    await r.say(1, "Yes, party of 2");
    await r.say(2, "Yes, party of 2");
    r.close();
    const s = summaryCsv(r.state.report!);
    check({
      id: "F09",
      category: "F",
      description: "summary CSV",
      traces: "E12/E13",
      expected: "contains headcount 2 and event id",
      actual: s.split("\n").slice(0, 6).join(" | "),
      pass:
        s.includes("EV-01") &&
        s.includes(String(r.state.report!.allocatedHeadcount)) &&
        r.state.report!.allocatedHeadcount === 2,
    });
  });
  it("F10 the escalation summary names exactly the VIPs who never replied", async () => {
    const r = new Run(6, { vips: [1, 2, 3] });
    await r.say(2, "Yes");
    r.close();
    const esc = r.state.messages
      .filter((m) => m.kind === "host_notification")
      .map((m) => m.subject)
      .sort();
    check({
      id: "F10",
      category: "F",
      description: "escalation set",
      traces: "E10/E14",
      expected: "[EV-01] ESCALATION [G001], [EV-01] ESCALATION [G003]",
      actual: JSON.stringify(esc),
      pass:
        JSON.stringify(esc) ===
        JSON.stringify(["[EV-01] ESCALATION [G001]", "[EV-01] ESCALATION [G003]"]),
    });
  });
  it("F11 unresolved cases list the silent, unclear and conditional guests with reasons, and nothing invented", async () => {
    const r = new Run(5, { vips: [1] });
    await r.say(2, "maybe");
    await r.say(3, "I can come if my meeting ends");
    await r.say(4, "Yes");
    r.close();
    const ids = r.state
      .report!.unresolved.map((u) => u.guestId)
      .sort()
      .join();
    check({
      id: "F11",
      category: "F",
      description: "unresolved list",
      traces: "E7/E10",
      expected: "G001,G002,G003,G005 (not the confirmed G004)",
      actual: ids,
      pass:
        ids === "G001,G002,G003,G005" &&
        r.state.report!.unresolved.every((u) => u.reason.length > 10),
    });
  });
  it("F12 a guest who never replied shows NO_REPLY 0 with no dietary data", async () => {
    const r = new Run(3);
    await r.say(1, "Yes, I'm vegan");
    r.close();
    const g = r.state.report!.guests.find((x) => x.guestId === "G003")!;
    check({
      id: "F12",
      category: "F",
      description: "no invented data",
      traces: "E12",
      expected: "NO_REPLY, party 0, empty dietary",
      actual: JSON.stringify([g.headcountStatus, g.partySize, g.dietary]),
      pass: g.headcountStatus === "NO_REPLY" && g.partySize === 0 && g.dietary === "",
    });
  });
  it("F13 the reminder-gap clock: a reminder is not due before the gap and is due at it", async () => {
    const r = new Run(2, { config: { reminderGapMinutes: 45 } });
    const early = (() => {
      r.at += 44 * MIN;
      return r.remind(0);
    })();
    const onTime = r.remind(1);
    check({
      id: "F13",
      category: "F",
      description: "gap boundary",
      traces: "E4",
      expected: "0 at 44 min, 2 at 45+ min",
      actual: `${early} then ${onTime}`,
      pass: early === 0 && onTime === 2,
    });
  });
});
