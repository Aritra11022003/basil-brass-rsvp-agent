import { describe, expect, it } from "vitest";
import { DEMO_EVENT, DEMO_GUESTS, DEMO_REPLIES } from "@/lib/rsvp/demo-scenario";
import {
  activateEvent,
  closeEvent,
  currentAllocation,
  processReply,
  sendReminders,
} from "@/lib/rsvp/engine";
import { fallbackResult } from "@/lib/rsvp/fallback";
import { guestsCsv, summaryCsv } from "@/lib/rsvp/report";
import { buildDemoWorkbook, parseWorkbookBuffer } from "@/lib/rsvp/workbook";
import type { EventState } from "@/lib/rsvp/types";

// The assignment demonstration scenario, run through the REAL engine. Nothing in this file supplies the outcome: the engine does, and each test checks the
// outcome against a rule in the brief (MESA T2 mid-term build, Basil & Brass Events). All data is synthetic.

const T0 = 1_800_000_000_000;
const guest = (id: string) => DEMO_GUESTS.find((g) => g.guestId === id)!;

async function play(upTo = DEMO_REPLIES.length) {
  let t = T0;
  let s: EventState = activateEvent(DEMO_EVENT, DEMO_GUESTS, t, "demo");
  const replyAt = new Map<string, number[]>();
  for (const r of DEMO_REPLIES.slice(0, upTo)) {
    t += 1000;
    s = (
      await processReply(
        s,
        { from: guest(r.guestId).email, body: r.text },
        async (m) => fallbackResult(m),
        t,
      )
    ).state;
    replyAt.set(r.guestId, [...(replyAt.get(r.guestId) ?? []), t]);
  }
  return { s, t, replyAt };
}
const lines = (s: EventState) =>
  new Map(
    s
      .report!.finalEmail.body.split("\n")
      .map((l) => /^(G\d+) \| (ATTENDING|DECLINED|WAITLISTED|NO_REPLY) \| (\d+)$/.exec(l))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => [m[1], { status: m[2], seats: Number(m[3]) }]),
  );
const outboundTo = (s: EventState, id: string) =>
  s.messages.filter((m) => m.direction === "outbound" && m.guestId === id);

describe("the demonstration workbook", () => {
  it("is a valid official-format workbook that parses to exactly the demo guests and the one event row", async () => {
    const r = await parseWorkbookBuffer(await buildDemoWorkbook());
    expect(r.ok).toBe(true);
    expect(r.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(r.event).toMatchObject({
      eventId: "EV-01",
      venueCapacity: 14,
      reminderGapMinutes: 30,
      rsvpWindowMinutes: 120,
    });
    expect(r.guests.map((g) => [g.guestId, g.vip])).toEqual(
      DEMO_GUESTS.map((g) => [g.guestId, g.vip]),
    );
    expect(r.guests.every((g) => g.email.endsWith("@example.com"))).toBe(true);
    expect(r.guests.filter((g) => g.vip).map((g) => g.guestId)).toEqual(["G003", "G011", "G018"]);
  });
});

describe("the demonstration, end to end through the engine", () => {
  it("covers every category in the brief", async () => {
    const { s: open, t } = await play();
    const closed = closeEvent(open, t + 3 * 3_600_000).state;
    const l = lines(closed);
    const statuses = new Set([...l.values()].map((x) => x.status));
    // all four statuses of the Final headcount email occur
    expect([...statuses].sort()).toEqual(["ATTENDING", "DECLINED", "NO_REPLY", "WAITLISTED"]);
    // one line per guest
    expect(l.size).toBe(DEMO_GUESTS.length);
    // plus-ones: parties of 2 and 3 are seated
    expect(l.get("G001")).toEqual({ status: "ATTENDING", seats: 2 });
    expect(l.get("G005")).toEqual({ status: "ATTENDING", seats: 3 });
    expect(l.get("G010")).toEqual({ status: "ATTENDING", seats: 3 });
    // declines and the opt-out are not counted
    for (const id of ["G004", "G015", "G009"])
      expect(l.get(id)).toEqual({ status: "DECLINED", seats: 0 });
    // never replied
    for (const id of ["G003", "G016", "G017", "G019", "G020"])
      expect(l.get(id)).toEqual({ status: "NO_REPLY", seats: 0 });
  });

  it("capacity is a hard limit, plus-ones take seats, and the total is the sum of the seats", async () => {
    const { s, t } = await play();
    const closed = closeEvent(s, t + 3_600_000).state;
    const l = lines(closed);
    const seated = [...l.values()]
      .filter((x) => x.status === "ATTENDING")
      .reduce((n, x) => n + x.seats, 0);
    expect(seated).toBe(closed.report!.allocatedHeadcount);
    expect(seated).toBeLessThanOrEqual(DEMO_EVENT.venueCapacity);
    expect(seated).toBe(DEMO_EVENT.venueCapacity); // the scenario exhausts the venue
    expect(closed.report!.finalEmail.body).toContain(
      `Total headcount (including plus-ones): ${seated}`,
    );
  });

  it("VIPs are seated first even though they replied late; a silent VIP is not counted and the host hears in a separate ESCALATION email", async () => {
    const { s, t, replyAt } = await play();
    const closed = closeEvent(s, t + 3_600_000).state;
    const l = lines(closed);
    expect(l.get("G011")?.status).toBe("ATTENDING");
    expect(l.get("G018")).toEqual({ status: "ATTENDING", seats: 2 });
    // G011 and G018 replied after G001..G014 ...
    expect(replyAt.get("G011")![0]).toBeGreaterThan(replyAt.get("G014")![0]);
    // ... and a later non-VIP confirmation is the one that missed out
    expect(l.get("G006")?.status).toBe("WAITLISTED");
    // the silent VIP
    expect(l.get("G003")).toEqual({ status: "NO_REPLY", seats: 0 });
    const esc = closed.messages.filter((m) => m.kind === "host_notification");
    expect(esc.map((m) => m.subject)).toEqual(["[EV-01] ESCALATION [G003]"]);
    expect(esc[0].address).toBe("host@example.com");
  });

  it("party indivisibility: a party that does not fit is waitlisted whole, and a smaller party behind it may still take the last seat", async () => {
    const { s } = await play();
    const alloc = currentAllocation(s);
    const row = (id: string) => alloc.rows.find((r) => r.guestId === id)!;
    expect(row("G014")).toMatchObject({ outcome: "WAITLISTED", partySize: 2 });
    expect(row("G013")).toMatchObject({ outcome: "ALLOCATED", partySize: 1 });
    for (const r of alloc.rows.filter((x) => x.outcome === "ALLOCATED")) {
      const g = s.guests.find((x) => x.guest.guestId === r.guestId)!;
      expect(r.partySize).toBe(1 + g.plusOnes); // never a partial party
    }
    // everyone who does not fit is told clearly, once
    for (const id of ["G006", "G014"]) {
      const notices = outboundTo(s, id).filter((m) => m.kind === "waitlist");
      expect(notices, id).toHaveLength(1);
      expect(notices[0].subject).toMatch(/^\[EV-01\]/);
    }
  });

  it("ambiguous and conditional replies get exactly one clarification; still unclear means counted as not attending", async () => {
    const { s, t } = await play();
    const clar = (id: string) => outboundTo(s, id).filter((m) => m.kind === "clarification");
    for (const id of ["G006", "G007", "G008"]) expect(clar(id), id).toHaveLength(1);
    expect(s.guests.find((g) => g.guest.guestId === "G006")!.status).toBe("CONFIRMED"); // answered the question
    expect(s.guests.find((g) => g.guest.guestId === "G007")!.status).toBe("UNCLEAR"); // still unclear
    const closed = closeEvent(s, t + 3_600_000).state;
    const l = lines(closed);
    expect(l.get("G007")).toEqual({ status: "DECLINED", seats: 0 });
    expect(l.get("G008")).toEqual({ status: "DECLINED", seats: 0 }); // conditional, asked once, never answered
  });

  it("dietary requirements are counted among the guests in the headcount, with the evidence kept", async () => {
    const { s, t } = await play();
    const closed = closeEvent(s, t + 3_600_000).state;
    const counts = Object.fromEntries(
      closed.report!.dietaryCounts.map((d) => [d.requirement, d.count]),
    );
    expect(counts).toMatchObject({ vegetarian: 1, "gluten-free": 1, vegan: 1 });
    expect(Object.keys(counts).some((k) => /nut/.test(k))).toBe(true);
    expect(closed.report!.finalEmail.body).toMatch(/vegetarian: 1/);
    for (const d of closed.report!.dietarySummary) expect(d.evidence.length).toBeGreaterThan(0);
  });

  it("nobody who declined or asked to be left alone is emailed again; reminders go only to guests who have not replied, at most two", async () => {
    let { s, t } = await play();
    const before = new Map(["G004", "G015", "G009"].map((id) => [id, outboundTo(s, id).length]));
    for (let i = 0; i < 4; i += 1) {
      t += 31 * 60_000;
      if (t < s.windowEndsAt) s = sendReminders(s, t).state;
    }
    s = closeEvent(s, s.windowEndsAt + 1).state;
    for (const [id, n] of before) expect(outboundTo(s, id).length, id).toBe(n); // only the invitation
    for (const g of s.guests) {
      const reminders = outboundTo(s, g.guest.guestId).filter((m) => m.kind === "reminder");
      expect(reminders.length).toBeLessThanOrEqual(2);
      if (g.status !== "INVITED") expect(reminders.length, g.guest.guestId).toBe(0);
    }
  });

  it("every email starts with the event id and goes only to a guest or the host", async () => {
    const { s, t } = await play();
    const closed = closeEvent(s, t + 3_600_000).state;
    const guestEmails = new Set(DEMO_GUESTS.map((g) => g.email));
    for (const m of closed.messages.filter((x) => x.direction === "outbound")) {
      expect(m.subject.startsWith("[EV-01]"), m.subject).toBe(true);
      expect(guestEmails.has(m.address) || m.address === "host@example.com", m.address).toBe(true);
    }
    expect(closed.messages.filter((m) => m.kind === "final_headcount")).toHaveLength(1);
    expect(closed.report!.finalEmail.subject).toBe("[EV-01] Final headcount");
  });

  it("idempotency: a repeated reply changes nothing, and closing twice returns the same report and sends nothing more", async () => {
    const { s, t } = await play();
    const again = await processReply(
      s,
      { from: guest("G001").email, body: DEMO_REPLIES[0].text },
      async (m) => fallbackResult(m),
      t + 5000,
    );
    expect(again.state.guests.find((g) => g.guest.guestId === "G001")!.plusOnes).toBe(
      s.guests.find((g) => g.guest.guestId === "G001")!.plusOnes,
    );
    expect(outboundTo(again.state, "G001").length).toBe(outboundTo(s, "G001").length);
    const c1 = closeEvent(s, t + 3_600_000).state;
    const c2 = closeEvent(c1, t + 7_200_000).state;
    expect(JSON.stringify(c2.report)).toBe(JSON.stringify(c1.report));
    expect(c2.messages.length).toBe(c1.messages.length);
  });

  it("exceptions: an unknown sender, an empty reply and a reply after closure are refused and change nothing", async () => {
    const { s, t } = await play();
    const stranger = await processReply(
      s,
      { from: "stranger@example.net", body: "Yes" },
      async (m) => fallbackResult(m),
      t + 1,
    );
    expect(stranger.outcome.ok).toBe(false);
    const empty = await processReply(
      s,
      { from: guest("G016").email, body: "   " },
      async (m) => fallbackResult(m),
      t + 2,
    );
    expect(empty.outcome.ok).toBe(false);
    const closed = closeEvent(s, t + 3_600_000).state;
    const late = await processReply(
      closed,
      { from: guest("G016").email, body: "Yes" },
      async (m) => fallbackResult(m),
      t + 4_000_000,
    );
    expect(late.outcome.ok).toBe(false);
    expect(JSON.stringify(late.state.report)).toBe(JSON.stringify(closed.report));
  });

  it("the CSV exports reflect the same engine result: one row per guest, statuses and seats agree with the Final headcount email", async () => {
    const { s, t } = await play();
    const closed = closeEvent(s, t + 3_600_000).state;
    const l = lines(closed);
    const csv = guestsCsv(closed.report!).trim().split("\n");
    expect(csv).toHaveLength(DEMO_GUESTS.length + 1);
    const header = csv[0].split(",");
    const idx = (h: string) => header.indexOf(h);
    expect(idx("guest_id")).toBeGreaterThanOrEqual(0);
    expect(idx("headcount_status")).toBeGreaterThanOrEqual(0);
    for (const row of csv.slice(1)) {
      const cells = row.split(",");
      const id = cells[idx("guest_id")];
      expect(cells[idx("headcount_status")], id).toBe(l.get(id)!.status);
    }
    expect(summaryCsv(closed.report!)).toContain(String(closed.report!.allocatedHeadcount));
  });
});
