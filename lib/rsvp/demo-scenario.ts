// The assignment demonstration scenario: a fully SYNTHETIC guest list (example.com addresses, invented names) and a scripted sequence of guest replies chosen
// to exercise every rule in the brief. It contains NO expected results: what happens to each guest is decided by the real engine when the replies are
// processed. tests/evaluation/eval-demo-scenario.test.ts runs this script through the engine and checks the outcome against the brief.

import type { EventConfig, GuestRecord } from "./types";

export const DEMO_EVENT: EventConfig = {
  eventId: "EV-01",
  eventName: "Pune Client Dinner (synthetic demo)",
  venueCapacity: 14,
  hostEmail: "host@example.com",
  reminderGapMinutes: 30,
  rsvpWindowMinutes: 120,
};

const NAMES = [
  "Aarav Kulkarni",
  "Meera Joshi",
  "Rohan Deshpande",
  "Isha Patil",
  "Kabir Sethi",
  "Naina Gokhale",
  "Vivaan Mehta",
  "Anika Bhatt",
  "Arjun Nair",
  "Diya Pillai",
  "Neil Chopra",
  "Tara Iyer",
  "Sameer Shah",
  "Riya Verma",
  "Dev Kapoor",
  "Zoya Sharma",
  "Kian Banerjee",
  "Myra Sinha",
  "Yash Rao",
  "Pooja Menon",
];
const VIPS = new Set(["G003", "G011", "G018"]);

export const DEMO_GUESTS: GuestRecord[] = NAMES.map((name, i) => {
  const guestId = `G${String(i + 1).padStart(3, "0")}`;
  return {
    guestId,
    name,
    email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`,
    vip: VIPS.has(guestId),
    rowNumber: i + 2,
  };
});

export interface DemoReply {
  guestId: string;
  text: string;
  /** What this reply is meant to demonstrate. A teaching note, not an expected result. */
  shows: string;
}

/** Replies in the order they are sent. Reply order decides who gets seats after the VIPs. */
export const DEMO_REPLIES: DemoReply[] = [
  {
    guestId: "G001",
    text: "Yes, I'll be there! Bringing my wife, she is vegetarian.",
    shows: "plus-one and a dietary requirement",
  },
  {
    guestId: "G002",
    text: "Count me in. Please note I have a nut allergy.",
    shows: "attendance and an allergy",
  },
  {
    guestId: "G004",
    text: "Sorry, I can't make it this time.",
    shows: "a decline (never emailed again)",
  },
  {
    guestId: "G005",
    text: "Yes, party of 3, one of us is gluten free.",
    shows: "a party of three and a dietary requirement",
  },
  {
    guestId: "G006",
    text: "Maybe, let me check my calendar.",
    shows: "an ambiguous reply (one clarification is sent)",
  },
  { guestId: "G007", text: "Maybe, not sure yet.", shows: "an ambiguous reply that stays unclear" },
  { guestId: "G008", text: "I can come if my meeting ends early.", shows: "a conditional reply" },
  { guestId: "G009", text: "Please stop emailing me.", shows: "an opt-out (never emailed again)" },
  { guestId: "G010", text: "Yes, bringing 2 guests.", shows: "a party of three that may not fit" },
  { guestId: "G012", text: "Yes, I'll come.", shows: "a single seat" },
  {
    guestId: "G014",
    text: "Yes, and I'll bring a friend.",
    shows: "a party of two that does not fit the one remaining seat: waitlisted whole",
  },
  {
    guestId: "G013",
    text: "Yes please, I'm vegan.",
    shows: "attendance and a dietary requirement",
  },
  { guestId: "G015", text: "Unfortunately I won't be able to attend.", shows: "another decline" },
  {
    guestId: "G011",
    text: "Yes, count me in.",
    shows: "a VIP who replies late but is seated first",
  },
  { guestId: "G018", text: "Yes, I will come with my partner.", shows: "a VIP party of two" },
  {
    guestId: "G006",
    text: "Yes, I'll come.",
    shows: "answering the clarification (confirms late, so seated after earlier confirmations)",
  },
  {
    guestId: "G007",
    text: "Still can't say, sorry.",
    shows: "still unclear after the clarification: counted as not attending",
  },
];
// Never replying in this scenario: G003 (a VIP: escalated to the host at closure), G008 (asked one question, never answered), G016, G017, G019, G020.
