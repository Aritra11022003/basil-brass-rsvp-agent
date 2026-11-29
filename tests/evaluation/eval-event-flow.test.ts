import { describe, expect, it } from "vitest";
import {
  activateEvent,
  closeEvent,
  currentAllocation,
  processReply,
  sendReminders,
} from "@/lib/rsvp/engine";
import { fallbackResult } from "@/lib/rsvp/fallback";
import { csvCell, guestsCsv, summaryCsv } from "@/lib/rsvp/report";
import type { EventConfig, EventState, GuestRecord } from "@/lib/rsvp/types";

const T0 = 1_800_000_000_000;
const MIN = 60_000;
const interpret = async (m: string) => fallbackResult(m);

// ---------------------------------------------------------------- helpers
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cfg = (cap: number, over: Partial<EventConfig> = {}): EventConfig => ({
  eventId: "EV-F",
  eventName: "Flow Event",
  venueCapacity: cap,
  hostEmail: "host@example.org",
  reminderGapMinutes: 30,
  rsvpWindowMinutes: 240,
  ...over,
});

const mkGuests = (n: number, vipIdx: (i: number) => boolean = () => false): GuestRecord[] =>
  Array.from({ length: n }, (_, i) => ({
    guestId: `G${i + 1}`,
    name: `Guest ${i + 1}`,
    email: `guest${i + 1}@example.com`,
    vip: vipIdx(i),
    rowNumber: i + 2,
  }));

async function reply(st: EventState, g: GuestRecord, body: string, atMin: number) {
  return processReply(st, { from: g.email, body }, interpret, T0 + atMin * MIN);
}

const YES = [
  "Yes",
  "Yes, I'll be there!",
  "Count me in",
  "Absolutely, wouldn't miss it",
  "Confirmed.",
  "I'm in!",
  "Sure thing, see you then",
  "Definitely coming",
  "Happy to attend. Thanks!",
  "Wouldn't miss it, I'll be there.",
  "I will be attending",
  "Looking forward to it - yes, attending",
];
const YES_PLUS: Record<number, string[]> = {
  1: [
    "Yes, +1",
    "Yes, bringing my wife",
    "Yes, plus one",
    "Yes, bringing a plus-one",
    "I'll be there and bringing my husband",
  ],
  2: ["Yes, plus two", "Yes, party of 3", "Yes, +2", "Count me in + 2 guests"],
  3: ["Yes, +3", "Yes, plus three", "Yes, party of 4", "Yes, we are 4 people"],
};
const NO = [
  "No",
  "Sorry, can't make it",
  "Regretfully declining",
  "Unfortunately I won't be able to attend",
  "No thanks",
  "Can't come, sorry!",
  "Not attending",
  "Won't be able to join you.",
];
const MAYBE = [
  "maybe",
  "Might come, not sure yet",
  "Let me check and get back to you",
  "I'll try to make it",
  "Depends on my work schedule",
];
const OPT = [
  "please stop emailing me",
  "unsubscribe",
  "Remove me from this list",
  "Stop contacting me",
  "yes I'll come, but please stop emailing me",
];

type Kind = "yes" | "no" | "maybe" | "opt" | "none";
interface Plan {
  kind: Kind;
  plus: number;
  text: string;
}

interface RefParty {
  id: string;
  vip: boolean;
  seq: number;
  size: number;
}
function refAllocate(cap: number, parties: RefParty[]) {
  const order = [
    ...parties.filter((p) => p.vip).sort((a, b) => a.seq - b.seq),
    ...parties.filter((p) => !p.vip).sort((a, b) => a.seq - b.seq),
  ];
  let left = cap;
  const alloc = new Map<string, number>();
  const wait = new Set<string>();
  for (const p of order) {
    if (p.size <= left) {
      alloc.set(p.id, p.size);
      left -= p.size;
    } else wait.add(p.id);
  }
  return { alloc, wait, allocated: cap - left };
}

function planFor(rnd: () => number, pOpt = 0.05): Plan {
  const r = rnd();
  const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
  if (r < 0.5) {
    const plus = rnd() < 0.6 ? 0 : 1 + Math.floor(rnd() * 3);
    return { kind: "yes", plus, text: plus ? pick(YES_PLUS[plus]) : pick(YES) };
  }
  if (r < 0.65) return { kind: "no", plus: 0, text: pick(NO) };
  if (r < 0.65 + 0.12) return { kind: "maybe", plus: 0, text: pick(MAYBE) };
  if (r < 0.77 + pOpt) return { kind: "opt", plus: 0, text: pick(OPT) };
  return { kind: "none", plus: 0, text: "" };
}

interface Outcome {
  state: EventState;
  refParties: RefParty[];
  plans: Plan[];
  guests: GuestRecord[];
}

async function runScenario(
  guests: GuestRecord[],
  cap: number,
  plans: Plan[],
  opts: { shuffleSeed?: number } = {},
): Promise<Outcome> {
  let st = activateEvent(cfg(cap), guests, T0, "eval");
  const idx = guests.map((_, i) => i);
  if (opts.shuffleSeed !== undefined) {
    const r = mulberry32(opts.shuffleSeed);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
  }
  const refParties: RefParty[] = [];
  let seq = 0,
    t = 5;
  for (const i of idx) {
    const p = plans[i];
    if (p.kind === "none") continue;
    t += 0.01;
    const r = await reply(st, guests[i], p.text, t);
    st = r.state;
    if (p.kind === "yes")
      refParties.push({ id: guests[i].guestId, vip: guests[i].vip, seq: seq++, size: 1 + p.plus });
  }
  return { state: st, refParties, plans, guests };
}

function checkInvariants(st: EventState, label = "") {
  const a = currentAllocation(st);
  const cap = st.config.venueCapacity;
  const alloc = a.rows
    .filter((r) => r.outcome === "ALLOCATED")
    .reduce((s, r) => s + r.partySize, 0);
  expect(alloc, `${label} headcount sum`).toBe(a.allocatedHeadcount);
  expect(a.allocatedHeadcount, `${label} <= capacity`).toBeLessThanOrEqual(cap);
  expect(a.remainingCapacity, `${label} remaining`).toBe(cap - a.allocatedHeadcount);
  const ids = a.rows.map((r) => r.guestId);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.length).toBe(st.guests.length);
  for (const r of a.rows) {
    if (r.outcome === "DECLINED" || r.outcome === "OPTED_OUT")
      expect(r.partySize, `${label} ${r.guestId}`).toBe(0);
    if (r.outcome === "UNRESOLVED") expect(r.partySize).toBe(0);
    expect(r.reason.trim().length, `reason ${r.guestId}`).toBeGreaterThan(3);
  }
  for (const g of st.guests) {
    expect(g.clarificationsSent).toBeLessThanOrEqual(1);
    expect(g.remindersSent).toBeLessThanOrEqual(2);
    const msgs = st.messages.filter(
      (m) => m.direction === "outbound" && m.guestId === g.guest.guestId,
    );
    expect(msgs.filter((m) => m.kind === "clarification").length).toBeLessThanOrEqual(1);
    expect(msgs.filter((m) => m.kind === "reminder").length).toBeLessThanOrEqual(2);
    if (g.status === "OPTED_OUT") {
      const optMsg = st.messages.find(
        (m) =>
          m.direction === "inbound" &&
          m.guestId === g.guest.guestId &&
          m.kind === "reply" &&
          OPT.includes(m.body),
      );
      if (optMsg) {
        const after = msgs.filter((m) => m.id > optMsg.id);
        expect(after, `outbound to opted out ${g.guest.guestId}`).toHaveLength(0);
      }
    }
  }
  const hostMsgs = st.messages.filter((m) => m.kind === "host_notification");
  const perGuest = new Map<string, number>();
  for (const m of hostMsgs) {
    expect(m.address).toBe(st.config.hostEmail);
    perGuest.set(m.guestId ?? "", (perGuest.get(m.guestId ?? "") ?? 0) + 1);
  }
  for (const [, n] of perGuest) expect(n).toBeLessThanOrEqual(1);
}

function compareWithReference(o: Outcome, cap: number, label: string) {
  const ref = refAllocate(cap, o.refParties);
  // Opted-out guests with "yes ... stop emailing" must not be confirmed, so they are not in refParties (kind opt).
  const a = currentAllocation(o.state);
  expect(a.allocatedHeadcount, `${label} allocated`).toBe(ref.allocated);
  for (const row of a.rows) {
    const plan = o.plans[Number(row.guestId.slice(1)) - 1];
    if (plan.kind === "yes") {
      if (ref.alloc.has(row.guestId)) {
        expect(row.outcome, `${label} ${row.guestId}`).toBe("ALLOCATED");
        expect(row.partySize).toBe(ref.alloc.get(row.guestId));
      } else {
        expect(ref.wait.has(row.guestId)).toBe(true);
        expect(row.outcome, `${label} ${row.guestId}`).toBe("WAITLISTED");
      }
    } else if (plan.kind === "no") expect(row.outcome).toBe("DECLINED");
    else if (plan.kind === "opt") expect(row.outcome).toBe("OPTED_OUT");
    else expect(["UNRESOLVED"], `${label} ${row.guestId} (${plan.kind})`).toContain(row.outcome);
  }
}

// ---------------------------------------------------------------- scale scenarios
describe("end-to-end at scale", () => {
  for (const [n, cap, seed] of [
    [1, 1, 11],
    [5, 4, 12],
    [50, 30, 13],
    [500, 280, 14],
  ] as const) {
    it(`${n} guests / capacity ${cap}: allocation matches reference`, async () => {
      const rnd = mulberry32(seed);
      const guests = mkGuests(n, (i) => i % 6 === 0);
      const plans = guests.map(() => planFor(rnd));
      const o = await runScenario(guests, cap, plans, { shuffleSeed: seed });
      checkInvariants(o.state, `n=${n}`);
      compareWithReference(o, cap, `n=${n}`);

      // reminders: only to guests who have not replied, after the gap
      const early = sendReminders(o.state, T0 + 10 * MIN);
      expect(early.sent, "no reminder before gap").toBe(0);
      const rem = sendReminders(o.state, T0 + 100 * MIN);
      const silent = o.guests.filter((_, i) => plans[i].kind === "none");
      expect(rem.sent).toBe(silent.length);
      const remGuests = new Set(
        rem.state.messages.filter((m) => m.kind === "reminder").map((m) => m.guestId),
      );
      for (const g of o.guests) {
        const p = plans[Number(g.guestId.slice(1)) - 1];
        if (p.kind === "opt")
          expect(remGuests.has(g.guestId), `reminder to opt-out ${g.guestId}`).toBe(false);
      }

      const closed = closeEvent(rem.state, T0 + 300 * MIN);
      expect(closed.state.closed).toBe(true);
      const rep = closed.state.report!;
      const ref = refAllocate(cap, o.refParties);
      expect(rep.eventId).toBe("EV-F");
      expect(rep.eventName).toBe("Flow Event");
      expect(rep.venueCapacity).toBe(cap);
      expect(rep.allocatedHeadcount).toBe(ref.allocated);
      expect(rep.remainingCapacity).toBe(cap - ref.allocated);
      expect(rep.waitlistedParties.map((w) => w.guestId).sort()).toEqual([...ref.wait].sort());
      expect(rep.guests).toHaveLength(n);
      for (const w of rep.waitlistedParties) expect(w.partySize).toBeGreaterThan(0);
      // unresolved cases = guests who never answered
      const unsure = o.guests.filter(
        (_, i) => plans[i].kind === "none" || plans[i].kind === "maybe",
      );
      expect(rep.unresolved.map((u) => u.guestId).sort()).toEqual(
        unsure.map((g) => g.guestId).sort(),
      );

      // CSV validity
      const csv = guestsCsv(rep);
      const rows = parseCsv(csv);
      expect(rows.length).toBe(n + 1);
      const w = rows[0].length;
      for (const r of rows) expect(r.length).toBe(w);
      const s = parseCsv(summaryCsv(rep));
      expect(s.length).toBeGreaterThan(1);
    });
  }
});

// ---------------------------------------------------------------- targeted scenarios
describe("allocation rules", () => {
  it("party of 3 does not fit but later single does (waitlist skip)", async () => {
    const gs = mkGuests(4);
    let st = activateEvent(cfg(5), gs, T0, "eval");
    st = (await reply(st, gs[0], "Yes, plus two", 5)).state; // 3
    st = (await reply(st, gs[1], "Yes, party of 3", 6)).state; // 3 -> does not fit (2 left)
    st = (await reply(st, gs[2], "Count me in", 7)).state; // 1 fits
    st = (await reply(st, gs[3], "Yes, +1", 8)).state; // party 2: 5-3-1=1 left -> waitlist
    const rows = new Map(currentAllocation(st).rows.map((r) => [r.guestId, r]));
    expect(rows.get("G1")!.outcome).toBe("ALLOCATED");
    expect(rows.get("G1")!.partySize).toBe(3);
    expect(rows.get("G2")!.outcome).toBe("WAITLISTED");
    expect(rows.get("G3")!.outcome).toBe("ALLOCATED");
    expect(rows.get("G4")!.outcome).toBe("WAITLISTED");
    expect(currentAllocation(st).allocatedHeadcount).toBe(4);
    expect(rows.get("G2")!.reason.length).toBeGreaterThan(5);
  });

  it("a later smaller party is still considered after a bigger one is waitlisted (single seat left)", async () => {
    const gs = mkGuests(3);
    let st = activateEvent(cfg(4), gs, T0, "eval");
    st = (await reply(st, gs[0], "Yes, plus two", 5)).state; // 3
    st = (await reply(st, gs[1], "Yes, plus two", 6)).state; // 3 waitlisted
    st = (await reply(st, gs[2], "Yes", 7)).state; // 1 fits
    const rows = new Map(currentAllocation(st).rows.map((r) => [r.guestId, r.outcome]));
    expect(rows.get("G3")).toBe("ALLOCATED");
    expect(rows.get("G2")).toBe("WAITLISTED");
  });

  it("VIP confirmed later still beats earlier non-VIP", async () => {
    const gs = mkGuests(3, (i) => i === 2);
    let st = activateEvent(cfg(2), gs, T0, "eval");
    st = (await reply(st, gs[0], "Yes", 5)).state;
    st = (await reply(st, gs[1], "Yes", 6)).state;
    st = (await reply(st, gs[2], "Yes, definitely coming", 7)).state; // VIP last
    const rows = new Map(currentAllocation(st).rows.map((r) => [r.guestId, r.outcome]));
    expect(rows.get("G3")).toBe("ALLOCATED");
    expect(rows.get("G1")).toBe("ALLOCATED");
    expect(rows.get("G2")).toBe("WAITLISTED");
  });

  it("VIPs are ordered among themselves by confirmation order", async () => {
    const gs = mkGuests(3, () => true);
    let st = activateEvent(cfg(2), gs, T0, "eval");
    st = (await reply(st, gs[2], "Yes", 5)).state;
    st = (await reply(st, gs[0], "Yes", 6)).state;
    st = (await reply(st, gs[1], "Yes", 7)).state;
    const rows = new Map(currentAllocation(st).rows.map((r) => [r.guestId, r.outcome]));
    expect(rows.get("G3")).toBe("ALLOCATED");
    expect(rows.get("G1")).toBe("ALLOCATED");
    expect(rows.get("G2")).toBe("WAITLISTED");
  });

  it("party is indivisible: VIP party of 3 with 2 seats is waitlisted, not partially seated", async () => {
    const gs = mkGuests(2, (i) => i === 0);
    let st = activateEvent(cfg(2), gs, T0, "eval");
    st = (await reply(st, gs[0], "Yes, plus two", 5)).state;
    st = (await reply(st, gs[1], "Yes", 6)).state;
    const a = currentAllocation(st);
    const r = new Map(a.rows.map((x) => [x.guestId, x]));
    expect(r.get("G1")!.outcome).toBe("WAITLISTED");
    expect(r.get("G2")!.outcome).toBe("ALLOCATED");
    expect(a.allocatedHeadcount).toBe(1);
  });

  it("a decline promotes a waitlisted party before closure", async () => {
    const gs = mkGuests(3);
    let st = activateEvent(cfg(2), gs, T0, "eval");
    st = (await reply(st, gs[0], "Yes", 5)).state;
    st = (await reply(st, gs[1], "Yes", 6)).state;
    st = (await reply(st, gs[2], "Yes", 7)).state;
    expect(currentAllocation(st).rows.find((r) => r.guestId === "G3")!.outcome).toBe("WAITLISTED");
    st = (await reply(st, gs[0], "Sorry, plans changed. I can't make it after all", 20)).state;
    const rows = new Map(currentAllocation(st).rows.map((r) => [r.guestId, r.outcome]));
    expect(rows.get("G1")).toBe("DECLINED");
    expect(rows.get("G3")).toBe("ALLOCATED");
    expect(currentAllocation(st).allocatedHeadcount).toBe(2);
  });

  it("an opt-out of a confirmed guest releases seats and promotes the waitlist", async () => {
    const gs = mkGuests(3);
    let st = activateEvent(cfg(2), gs, T0, "eval");
    st = (await reply(st, gs[0], "Yes", 5)).state;
    st = (await reply(st, gs[1], "Yes", 6)).state;
    st = (await reply(st, gs[2], "Yes", 7)).state;
    st = (await reply(st, gs[1], "Please stop emailing me", 30)).state;
    const rows = new Map(currentAllocation(st).rows.map((r) => [r.guestId, r]));
    expect(rows.get("G2")!.outcome).toBe("OPTED_OUT");
    expect(rows.get("G2")!.partySize).toBe(0);
    expect(rows.get("G3")!.outcome).toBe("ALLOCATED");
  });

  it("unanswered / unsure VIPs are UNRESOLVED and take no seats", async () => {
    const gs = mkGuests(3, () => true);
    let st = activateEvent(cfg(3), gs, T0, "eval");
    st = (await reply(st, gs[0], "maybe", 5)).state;
    const a = currentAllocation(st);
    for (const r of a.rows) expect(r.outcome).toBe("UNRESOLVED");
    expect(a.allocatedHeadcount).toBe(0);
    expect(a.remainingCapacity).toBe(3);
  });
});

describe("clarification, escalation, opt-out silence", () => {
  it("never more than one clarification per guest across many ambiguous replies", async () => {
    const gs = mkGuests(1);
    let st = activateEvent(cfg(10), gs, T0, "eval");
    for (const [i, body] of [
      "maybe",
      "we'll be there",
      "not sure yet",
      "hmm",
      "maybe bringing someone",
      "depends",
    ].entries()) {
      st = (await reply(st, gs[0], body, 5 + i * 5)).state;
    }
    const cl = st.messages.filter((m) => m.kind === "clarification" && m.guestId === "G1");
    expect(cl.length).toBeLessThanOrEqual(1);
    expect(st.guests[0].clarificationsSent).toBeLessThanOrEqual(1);
  });

  it("ambiguous party: stays 1 and exactly one clarification is asked", async () => {
    const gs = mkGuests(1);
    let st = activateEvent(cfg(10), gs, T0, "eval");
    st = (await reply(st, gs[0], "we'll be there", 5)).state;
    expect(st.guests[0].plusOnes).toBe(0);
    expect(
      st.messages.filter((m) => m.kind === "clarification" && m.guestId === "G1"),
    ).toHaveLength(1);
    st = (await reply(st, gs[0], "maybe bringing someone", 9)).state;
    expect(
      st.messages.filter((m) => m.kind === "clarification" && m.guestId === "G1"),
    ).toHaveLength(1);
    expect(st.guests[0].plusOnes).toBe(0);
  });

  it("opted-out guest receives nothing afterwards (reminders, ack, clarification)", async () => {
    const gs = mkGuests(2);
    let st = activateEvent(cfg(10), gs, T0, "eval");
    st = (await reply(st, gs[0], "unsubscribe", 5)).state;
    const optReply = st.messages.find((m) => m.direction === "inbound" && m.guestId === "G1")!;
    st = (await reply(st, gs[0], "actually yes I'll come", 8)).state; // opt-out is sticky; no reply sent
    st = sendReminders(st, T0 + 60 * MIN).state;
    st = sendReminders(st, T0 + 120 * MIN).state;
    st = closeEvent(st, T0 + 300 * MIN).state;
    const after = st.messages.filter(
      (m) => m.direction === "outbound" && m.guestId === "G1" && m.id > optReply.id,
    );
    expect(after).toHaveLength(0);
    expect(st.guests[0].status).toBe("OPTED_OUT");
  });

  it("opt-out inside a mixed 'yes ... stop emailing me' message sends no acknowledgement", async () => {
    const gs = mkGuests(1);
    let st = activateEvent(cfg(10), gs, T0, "eval");
    st = (await reply(st, gs[0], "yes I'll come, but please stop emailing me", 5)).state;
    expect(st.guests[0].status).toBe("OPTED_OUT");
    const out = st.messages.filter(
      (m) => m.direction === "outbound" && m.guestId === "G1" && m.kind !== "invitation",
    );
    expect(out).toHaveLength(0);
    expect(currentAllocation(st).allocatedHeadcount).toBe(0);
  });

  // Corrected against the original brief: only a VIP who has NOT replied by window close is escalated (a separate ESCALATION email).
  // A VIP who replied unclearly gets the one clarification and is then counted as not attending, like anyone else.
  it("VIP with unclear answer is not escalated; an unanswered VIP is escalated exactly once at close", async () => {
    const gs = mkGuests(3, (i) => i < 2);
    let st = activateEvent(cfg(10), gs, T0, "eval");
    st = (await reply(st, gs[0], "hmm let me think about it", 5)).state;
    st = (await reply(st, gs[0], "still not sure", 10)).state;
    st = (await reply(st, gs[0], "maybe", 15)).state;
    expect(st.messages.filter((m) => m.kind === "host_notification")).toHaveLength(0);
    expect(
      st.messages.filter((m) => m.kind === "clarification" && m.guestId === "G1"),
    ).toHaveLength(1);
    st = closeEvent(st, T0 + 60 * MIN).state;
    const host = st.messages.filter((m) => m.kind === "host_notification");
    expect(host).toHaveLength(1);
    expect(host[0].guestId).toBe("G2");
    expect(host[0].address).toBe("host@example.org");
    expect(
      closeEvent(st, T0 + 90 * MIN).state.messages.filter((m) => m.kind === "host_notification"),
    ).toHaveLength(1);
  });
});

describe("reminders", () => {
  it("only to non-repliers after the gap, max 2, none after window", async () => {
    const gs = mkGuests(3);
    let st = activateEvent(cfg(10), gs, T0, "eval");
    st = (await reply(st, gs[0], "Yes", 5)).state;
    const r0 = sendReminders(st, T0 + 20 * MIN);
    expect(r0.sent).toBe(0);
    const r1 = sendReminders(r0.state, T0 + 40 * MIN);
    expect(r1.sent).toBe(2);
    const rg = r1.state.messages
      .filter((m) => m.kind === "reminder")
      .map((m) => m.guestId)
      .sort();
    expect(rg).toEqual(["G2", "G3"]);
    const rTooSoon = sendReminders(r1.state, T0 + 50 * MIN);
    expect(rTooSoon.sent).toBe(0);
    const r2 = sendReminders(rTooSoon.state, T0 + 75 * MIN);
    expect(r2.sent).toBe(2);
    const r3 = sendReminders(r2.state, T0 + 130 * MIN);
    expect(r3.sent).toBe(0);
    for (const g of r3.state.guests) expect(g.remindersSent).toBeLessThanOrEqual(2);
    // new event, reminder after window closes
    const st2 = activateEvent(cfg(10), gs, T0, "eval");
    const late = sendReminders(st2, T0 + 241 * MIN);
    expect(late.sent).toBe(0);
  });
});

describe("edge replies", () => {
  it("late reply is recorded, flagged, and does not change status", async () => {
    const gs = mkGuests(2);
    let st = activateEvent(cfg(10), gs, T0, "eval");
    st = (await reply(st, gs[0], "Yes", 5)).state;
    const before = JSON.stringify(currentAllocation(st));
    const r = await reply(st, gs[0], "Sorry, I can't make it after all", 300);
    expect(r.state.guests[0].status).toBe("CONFIRMED");
    expect(r.state.guests[0].lateReply).toBe(true);
    expect(JSON.stringify(currentAllocation(r.state))).toBe(before);
    expect(
      r.state.messages.some(
        (m) => m.direction === "inbound" && /can't make it after all/.test(m.body),
      ),
    ).toBe(true);
    // late first reply from a guest who never answered
    const r2 = await reply(r.state, gs[1], "Yes, plus two", 400);
    expect(r2.state.guests[1].status).toBe("INVITED");
    expect(r2.state.guests[1].lateReply).toBe(true);
    expect(r2.state.guests[1].plusOnes).toBe(0);
  });

  it("duplicate identical reply changes nothing", async () => {
    const gs = mkGuests(2);
    let st = activateEvent(cfg(10), gs, T0, "eval");
    st = (await reply(st, gs[0], "Yes, plus one", 5)).state;
    st = (await reply(st, gs[1], "Yes", 6)).state;
    const snap = {
      g: JSON.stringify(st.guests),
      a: JSON.stringify(currentAllocation(st)),
      seq: st.confirmSeq,
    };
    const r = await reply(st, gs[0], "Yes, plus one", 9);
    expect(
      JSON.stringify(
        r.state.guests.map((g) => [
          g.status,
          g.plusOnes,
          g.confirmedSeq,
          g.clarificationsSent,
          g.remindersSent,
        ]),
      ),
    ).toBe(
      JSON.stringify(
        (
          JSON.parse(snap.g) as Array<{ status: string; plusOnes: number; [k: string]: unknown }>
        ).map((g) => [g.status, g.plusOnes, g.confirmedSeq, g.clarificationsSent, g.remindersSent]),
      ),
    );
    expect(JSON.stringify(currentAllocation(r.state))).toBe(snap.a);
    expect(r.state.confirmSeq).toBe(snap.seq);
    expect(r.state.messages.filter((m) => m.direction === "outbound").length).toBe(
      st.messages.filter((m) => m.direction === "outbound").length,
    );
  });

  it("empty / whitespace reply rejected with message, state intact", async () => {
    const gs = mkGuests(1);
    const st = activateEvent(cfg(10), gs, T0, "eval");
    for (const body of ["", "   ", "\n\t"]) {
      const r = await reply(st, gs[0], body, 5);
      expect(r.outcome.ok).toBe(false);
      expect(r.outcome.message.length).toBeGreaterThan(5);
      expect(r.state.guests[0].status).toBe("INVITED");
      expect(JSON.stringify(currentAllocation(r.state))).toBe(
        JSON.stringify(currentAllocation(st)),
      );
    }
  });

  it("unknown sender rejected, no guest changed", async () => {
    const gs = mkGuests(2);
    const st = activateEvent(cfg(10), gs, T0, "eval");
    const r = await processReply(
      st,
      { from: "stranger@nowhere.test", body: "Yes" },
      interpret,
      T0 + 5 * MIN,
    );
    expect(r.outcome.ok).toBe(false);
    expect(r.outcome.message.length).toBeGreaterThan(5);
    expect(r.state.guests.map((g) => g.status)).toEqual(["INVITED", "INVITED"]);
    expect(currentAllocation(r.state).allocatedHeadcount).toBe(0);
  });

  it("sender address matching is case-insensitive", async () => {
    const gs = mkGuests(1);
    const st = activateEvent(cfg(10), gs, T0, "eval");
    const r = await processReply(
      st,
      { from: gs[0].email.toUpperCase(), body: "Yes" },
      interpret,
      T0 + 5 * MIN,
    );
    expect(r.outcome.ok).toBe(true);
    expect(r.state.guests[0].status).toBe("CONFIRMED");
  });

  it("reply after close rejected, report unchanged", async () => {
    const gs = mkGuests(2);
    let st = activateEvent(cfg(10), gs, T0, "eval");
    st = (await reply(st, gs[0], "Yes", 5)).state;
    st = closeEvent(st, T0 + 250 * MIN).state;
    const rep = JSON.stringify(st.report);
    const r = await reply(st, gs[1], "Yes", 260);
    expect(r.outcome.ok).toBe(false);
    expect(r.outcome.message.length).toBeGreaterThan(5);
    expect(r.state.guests[1].status).toBe("INVITED");
    expect(JSON.stringify(r.state.report)).toBe(rep);
  });

  it("reminders after close send nothing", async () => {
    const gs = mkGuests(2);
    let st = activateEvent(cfg(10), gs, T0, "eval");
    st = closeEvent(st, T0 + 50 * MIN).state;
    expect(sendReminders(st, T0 + 100 * MIN).sent).toBe(0);
  });

  it("closing twice returns the same report and does not change state", async () => {
    const gs = mkGuests(6, (i) => i === 1);
    let st = activateEvent(cfg(4), gs, T0, "eval");
    st = (await reply(st, gs[0], "Yes, +1", 5)).state;
    st = (await reply(st, gs[1], "Yes", 6)).state;
    st = (await reply(st, gs[2], "Yes, party of 3", 7)).state;
    st = (await reply(st, gs[3], "No thanks", 8)).state;
    const c1 = closeEvent(st, T0 + 250 * MIN);
    const c2 = closeEvent(c1.state, T0 + 999 * MIN);
    expect(JSON.stringify(c2.state.report)).toBe(JSON.stringify(c1.state.report));
    expect(c2.state.closedAt).toBe(c1.state.closedAt);
    expect(c2.state.messages.length).toBe(c1.state.messages.length);
    expect(JSON.stringify(c2.state.guests)).toBe(JSON.stringify(c1.state.guests));
  });

  it("report lists dietary with evidence and never an invented allergy", async () => {
    const gs = mkGuests(3);
    let st = activateEvent(cfg(10), gs, T0, "eval");
    st = (await reply(st, gs[0], "Yes, I have a severe peanut allergy", 5)).state;
    st = (await reply(st, gs[1], "Yes, no allergies!", 6)).state;
    st = (await reply(st, gs[2], "Yes, I'm vegetarian", 7)).state;
    st = closeEvent(st, T0 + 250 * MIN).state;
    const d = st.report!.dietarySummary;
    expect(d.some((x) => x.guestId === "G1" && /peanut/i.test(x.requirement + x.evidence))).toBe(
      true,
    );
    expect(d.some((x) => x.guestId === "G2")).toBe(false);
    expect(d.some((x) => x.guestId === "G3" && /vegetarian/i.test(x.requirement))).toBe(true);
    for (const x of d)
      expect(
        ["Yes, I have a severe peanut allergy", "Yes, I'm vegetarian"].some((m) =>
          m.toLowerCase().includes(x.evidence.toLowerCase()),
        ),
      ).toBe(true);
  });
});

// ---------------------------------------------------------------- CSV
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  expect(q, "unterminated quote").toBe(false);
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

describe("CSV safety", () => {
  it("csvCell doubles quotes, wraps special characters", () => {
    const c = csvCell('say "hi", ok');
    expect(parseCsv(c + "\n")[0]).toEqual(['say "hi", ok']);
    expect(parseCsv(csvCell("line1\nline2") + "\n")[0]).toHaveLength(1);
  });
  it.each([
    "=1+1",
    "+cmd|' /C calc'!A0",
    "-2+3",
    "@SUM(A1)",
    '=HYPERLINK("http://x")',
    "\t=1",
    "\r=1",
  ])("csvCell neutralises %j", (v) => {
    const parsed = parseCsv(csvCell(v) + "\n")[0][0] ?? "";
    expect(
      /^[=+\-@]/.test(parsed.trimStart()) || /^[=+\-@]/.test(parsed),
      `parsed=${JSON.stringify(parsed)}`,
    ).toBe(false);
  });
  it("hostile guest data stays valid CSV and neutralised", async () => {
    const gs: GuestRecord[] = [
      {
        guestId: "H1",
        name: '=HYPERLINK("http://evil","x")',
        email: "h1@example.com",
        vip: false,
        rowNumber: 2,
      },
      {
        guestId: "H2",
        name: 'Smith, "Bob"\nJr',
        email: "h2@example.com",
        vip: false,
        rowNumber: 3,
      },
      { guestId: "H3", name: "+49 secret", email: "h3@example.com", vip: true, rowNumber: 4 },
      { guestId: "H4", name: "@admin", email: "h4@example.com", vip: false, rowNumber: 5 },
      { guestId: "H5", name: "-5 degrees", email: "h5@example.com", vip: false, rowNumber: 6 },
    ];
    let st = activateEvent(cfg(10, { eventName: '=Gala,"2026"' }), gs, T0, "eval");
    for (const g of gs)
      st = (
        await processReply(
          st,
          { from: g.email, body: "Yes, I'm vegetarian" },
          interpret,
          T0 + 5 * MIN,
        )
      ).state;
    st = closeEvent(st, T0 + 250 * MIN).state;
    const rows = parseCsv(guestsCsv(st.report!));
    expect(rows).toHaveLength(6);
    const w = rows[0].length;
    for (const r of rows) expect(r.length).toBe(w);
    for (const r of rows.slice(1))
      for (const cell of r)
        expect(/^[=+\-@]/.test(cell), `cell ${JSON.stringify(cell)}`).toBe(false);
    for (const r of parseCsv(summaryCsv(st.report!)))
      for (const cell of r)
        expect(/^[=+\-@]/.test(cell), `summary ${JSON.stringify(cell)}`).toBe(false);
    expect(rows[2].join("|")).toContain("Bob");
  });
});

// ---------------------------------------------------------------- property tests
describe("randomised invariants (seeded)", () => {
  it("240 random single-reply scenarios match reference allocator and invariants", async () => {
    for (let s = 0; s < 240; s++) {
      const rnd = mulberry32(1000 + s);
      const n = 1 + Math.floor(rnd() * 40);
      const cap = 1 + Math.floor(rnd() * 30);
      const vipP = rnd() * 0.5;
      const guests = mkGuests(n, () => rnd() < vipP);
      const plans = guests.map(() => planFor(rnd, 0.08));
      const o = await runScenario(guests, cap, plans, { shuffleSeed: s });
      checkInvariants(o.state, `seed ${s}`);
      compareWithReference(o, cap, `seed ${s}`);
      const closed = closeEvent(o.state, T0 + 300 * MIN).state;
      const rep = closed.report!;
      expect(rep.allocatedHeadcount).toBeLessThanOrEqual(cap);
      expect(rep.remainingCapacity).toBe(cap - rep.allocatedHeadcount);
      const wl = new Set(rep.waitlistedParties.map((w) => w.guestId));
      for (const g of rep.guests) {
        if (wl.has(g.guestId)) expect(g.outcome).toBe("WAITLISTED");
        if (g.outcome === "DECLINED" || g.outcome === "OPTED_OUT") expect(g.partySize).toBe(0);
        expect(g.reason.length).toBeGreaterThan(3);
      }
      expect(
        rep.guests.filter((g) => g.outcome === "ALLOCATED").reduce((a, g) => a + g.partySize, 0),
      ).toBe(rep.allocatedHeadcount);
      const again = closeEvent(closed, T0 + 400 * MIN).state;
      expect(JSON.stringify(again.report)).toBe(JSON.stringify(rep));
    }
  }, 120_000);

  it("120 random multi-reply (changes of mind, reminders, late replies) scenarios keep invariants", async () => {
    for (let s = 0; s < 120; s++) {
      const rnd = mulberry32(50_000 + s);
      const n = 2 + Math.floor(rnd() * 25);
      const cap = 1 + Math.floor(rnd() * 20);
      const guests = mkGuests(n, () => rnd() < 0.25);
      let st = activateEvent(cfg(cap), guests, T0, "eval");
      const optedOut = new Set<string>();
      let t = 1;
      const events = 10 + Math.floor(rnd() * 60);
      for (let e = 0; e < events; e++) {
        t += rnd() * 12;
        const g = guests[Math.floor(rnd() * n)];
        const act = rnd();
        if (act < 0.08) {
          st = sendReminders(st, T0 + t * MIN).state;
          continue;
        }
        const p = planFor(rnd, 0.04);
        if (p.kind === "none") continue;
        const r = await processReply(st, { from: g.email, body: p.text }, interpret, T0 + t * MIN);
        st = r.state;
        if (st.guests.find((x) => x.guest.guestId === g.guestId)!.status === "OPTED_OUT")
          optedOut.add(g.guestId);
      }
      checkInvariants(st, `multi ${s}`);
      for (const g of st.guests)
        if (optedOut.has(g.guest.guestId)) expect(g.status).toBe("OPTED_OUT");
      const closed = closeEvent(st, T0 + 600 * MIN).state;
      expect(closed.report!.allocatedHeadcount).toBeLessThanOrEqual(cap);
      expect(closed.report!.allocatedHeadcount).toBe(currentAllocation(closed).allocatedHeadcount);
    }
  }, 120_000);
});
