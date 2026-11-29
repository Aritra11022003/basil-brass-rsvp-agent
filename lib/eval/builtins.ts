import type { TestCase } from "./types";

const mk = (
  id: string,
  name: string,
  expected: string,
  tags: string[],
  scenario: TestCase["scenario"],
  assertion: TestCase["assertion"],
): TestCase => ({
  id,
  name,
  expected,
  scenario,
  assertion,
  baseline: "previous",
  tags,
  builtIn: true,
  createdAt: 0,
});

/** Starter cases drawn from the assignment's rules. Each is a real scenario run through the real engine. */
export const BUILT_IN_CASES: TestCase[] = [
  mk(
    "bi-party-not-split",
    "A party that does not fit is never split",
    "A confirmed party of 3 takes the 3 seats; a later single guest is waitlisted rather than squeezed in.",
    ["capacity", "waitlist"],
    {
      guests: 6,
      capacity: 3,
      vipEvery: 0,
      steps: [
        { type: "reply", guest: 1, text: "Yes, party of 3" },
        { type: "reply", guest: 2, text: "Yes" },
      ],
    },
    { metric: "guest_seat", guest: 2, operator: "equals", value: "WAITLISTED" },
  ),
  mk(
    "bi-never-over-capacity",
    "Headcount never exceeds venue capacity",
    "With 12 guests all saying yes and 5 seats, the allocated headcount is at most 5.",
    ["capacity"],
    {
      guests: 12,
      capacity: 5,
      vipEvery: 0,
      steps: Array.from({ length: 12 }, (_, i) => ({
        type: "reply" as const,
        guest: i + 1,
        text: "Yes, count me in",
      })),
    },
    { metric: "allocated_headcount", operator: "at_most", value: 5 },
  ),
  mk(
    "bi-optout-no-reminders",
    "An opted-out guest receives no reminders",
    "After asking to stop emails, guest 1 gets zero reminders even after the reminder gap passes.",
    ["opt-out", "reminders"],
    {
      guests: 4,
      capacity: 4,
      vipEvery: 0,
      steps: [
        { type: "reply", guest: 1, text: "Please stop emailing me" },
        { type: "remind", afterMinutes: 30 },
      ],
    },
    { metric: "reminders_to_guest", guest: 1, operator: "equals", value: 0 },
  ),
  mk(
    "bi-vip-escalation",
    "A silent VIP is escalated to the host at closure",
    "Guest 7 is a VIP who never replies; closing the event escalates them to the host.",
    ["vip", "escalation"],
    { guests: 7, capacity: 5, vipEvery: 7, steps: [{ type: "close" }] },
    { metric: "escalations", operator: "at_least", value: 1 },
  ),
  mk(
    "bi-unclear-not-seated",
    "A guest who stays unsure does not hold a seat",
    "A 'maybe' reply is never counted as attending, so the headcount stays at zero.",
    ["interpretation", "capacity"],
    {
      guests: 3,
      capacity: 3,
      vipEvery: 0,
      steps: [{ type: "reply", guest: 1, text: "maybe, not sure yet" }, { type: "close" }],
    },
    { metric: "allocated_headcount", operator: "equals", value: 0 },
  ),
  mk(
    "bi-stranger-rejected",
    "A reply from an unknown address is rejected",
    "Someone who is not on the guest list cannot confirm: the reply is recorded as rejected and no seat is used.",
    ["security", "sender"],
    {
      guests: 3,
      capacity: 3,
      vipEvery: 0,
      steps: [{ type: "stranger", from: "attacker@example.net", text: "Yes, count me in" }],
    },
    { metric: "rejected_replies", operator: "equals", value: 1 },
  ),
  mk(
    "bi-late-reply-rejected",
    "A reply after closure is not applied",
    "Once the event is closed, a later 'yes' changes nothing and is recorded as rejected.",
    ["closure", "idempotency"],
    {
      guests: 3,
      capacity: 3,
      vipEvery: 0,
      steps: [{ type: "close" }, { type: "reply", guest: 1, text: "Yes, count me in" }],
    },
    { metric: "allocated_headcount", operator: "equals", value: 0 },
  ),
  mk(
    "bi-dietary-party",
    "A confirmed party of 4 uses four seats",
    "'Yes, party of 4' seats the guest and three additional people.",
    ["plus-ones"],
    {
      guests: 6,
      capacity: 10,
      vipEvery: 0,
      steps: [{ type: "reply", guest: 1, text: "Yes, party of 4" }],
    },
    { metric: "allocated_headcount", operator: "equals", value: 4 },
  ),
];
