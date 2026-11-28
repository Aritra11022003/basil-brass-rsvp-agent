import type { AttentionIssue, DemoEvent, DemoGuest, RsvpStatus } from "./types";

/**
 * Central synthetic fixture for the M1 UI shell. All dashboard numbers are DERIVED from these
 * guests (see metrics.ts); nothing is hard-coded in components.
 *
 * Names are invented; emails use the reserved example.com domain, so no real address exists.
 * Statuses and capacity outcomes are fixed fixture values for display only — seat allocation
 * is deterministic backend logic that arrives in a later milestone.
 */

const FIRST = [
  "Aarav",
  "Meera",
  "Rohan",
  "Isha",
  "Kabir",
  "Naina",
  "Vivaan",
  "Anika",
  "Arjun",
  "Diya",
  "Neil",
  "Tara",
  "Sameer",
  "Riya",
  "Dev",
  "Pooja",
  "Karan",
  "Sanya",
  "Yash",
  "Mira",
  "Aditya",
  "Kiara",
  "Rahul",
  "Zoya",
  "Varun",
  "Esha",
  "Nikhil",
  "Leela",
  "Harsh",
  "Anjali",
];
const LAST = [
  "Kulkarni",
  "Deshmukh",
  "Iyer",
  "Menon",
  "Bhatt",
  "Joshi",
  "Patil",
  "Chopra",
  "Nair",
  "Verma",
  "Rao",
  "Sethi",
  "Gokhale",
  "Banerjee",
  "Shah",
  "Pillai",
  "Kapoor",
  "Naik",
  "Sharma",
  "Mehta",
];
const DIETARY = ["Vegetarian", "Vegan", "Gluten-free", "Non-pork", "Jain", "Nut allergy"];

/** Small deterministic PRNG so fixtures never change between runs. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

interface GuestSpec {
  idPrefix: string;
  seed: number;
  counts: Record<RsvpStatus, number>;
  /** Plus-ones for CONFIRMED guests, in order; cycles if shorter than the confirmed count. */
  confirmedPlusOnes: number[];
  /** Plus-ones for WAITLISTED guests, in order. */
  waitlistedPlusOnes: number[];
  vipCount: number;
  /** Issues to seed, applied to the first guests in the given status that have none. */
  issuePlan: { status: RsvpStatus; issue: AttentionIssue; count: number }[];
}

function buildGuests(spec: GuestSpec): DemoGuest[] {
  const rand = mulberry32(spec.seed);
  const statuses: RsvpStatus[] = shuffle(
    (Object.keys(spec.counts) as RsvpStatus[]).flatMap((s) =>
      Array<RsvpStatus>(spec.counts[s]).fill(s),
    ),
    rand,
  );
  const vipIndexes = new Set(
    shuffle(
      statuses.map((_, i) => i),
      rand,
    ).slice(0, spec.vipCount),
  );

  let confirmedSeen = 0;
  let waitlistedSeen = 0;
  const guests: DemoGuest[] = statuses.map((status, i) => {
    const first = FIRST[i % FIRST.length];
    const last = LAST[(i * 7 + 3) % LAST.length];
    let plusOnes = 0;
    if (status === "CONFIRMED") {
      plusOnes = spec.confirmedPlusOnes[confirmedSeen % spec.confirmedPlusOnes.length] ?? 0;
      confirmedSeen++;
    } else if (status === "WAITLISTED") {
      plusOnes = spec.waitlistedPlusOnes[waitlistedSeen % spec.waitlistedPlusOnes.length] ?? 0;
      waitlistedSeen++;
    }
    return {
      id: `${spec.idPrefix}${String(i + 1).padStart(3, "0")}`,
      name: `${first} ${last}`,
      email: `${first}.${last}@example.com`.toLowerCase(),
      vip: vipIndexes.has(i),
      status,
      plusOnes,
      dietary:
        status === "CONFIRMED" && rand() < 0.35
          ? DIETARY[Math.floor(rand() * DIETARY.length)]
          : null,
      issue: null,
      updatedMinutesAgo: 3 + Math.floor(rand() * 2400),
    };
  });

  for (const step of spec.issuePlan) {
    let left = step.count;
    for (const g of guests) {
      if (left === 0) break;
      if (g.status === step.status && g.issue === null) {
        g.issue = step.issue;
        if (step.issue === "VIP_PENDING") g.vip = true;
        if (step.issue === "DIETARY_CONFIRMATION") g.dietary = "Nut allergy (to be confirmed)";
        left--;
      }
    }
  }
  // Every unanswered VIP must be visible to the host.
  for (const g of guests) {
    if (g.vip && g.status === "PENDING" && g.issue === null) g.issue = "VIP_PENDING";
  }
  return guests;
}

export const DEMO_EVENTS: DemoEvent[] = [
  {
    id: "EV-01",
    name: "Aanya & Rohan Welcome Dinner",
    category: "Client dinner",
    startsAt: "2027-06-12T19:30:00+05:30",
    venue: "The Orchard Room, Koregaon Park, Pune",
    capacity: 48,
    hostEmail: "host.ev01@example.com",
    reminderGapMinutes: 30,
    rsvpWindowMinutes: 120,
    guests: buildGuests({
      idPrefix: "G",
      seed: 1101,
      counts: { CONFIRMED: 30, PENDING: 17, DECLINED: 9, WAITLISTED: 4 },
      confirmedPlusOnes: [
        1, 0, 0, 2, 0, 1, 0, 0, 1, 0, 1, 0, 2, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 2, 0, 1, 0, 1,
      ],
      waitlistedPlusOnes: [2, 3, 2, 2],
      vipCount: 8,
      issuePlan: [
        { status: "PENDING", issue: "CLARIFICATION_REQUIRED", count: 2 },
        { status: "PENDING", issue: "PLUS_ONE_AMBIGUITY", count: 1 },
        { status: "PENDING", issue: "VIP_PENDING", count: 2 },
        { status: "PENDING", issue: "CONFLICTING_RESPONSE", count: 1 },
        { status: "CONFIRMED", issue: "DIETARY_CONFIRMATION", count: 1 },
        { status: "WAITLISTED", issue: "CAPACITY_EXCEPTION", count: 1 },
      ],
    }),
  },
  {
    id: "EV-02",
    name: "Q3 Leadership Offsite",
    category: "Offsite",
    startsAt: "2027-08-05T10:00:00+05:30",
    venue: "Lakeview Retreat, Lavasa",
    capacity: 24,
    hostEmail: "host.ev02@example.com",
    reminderGapMinutes: 45,
    rsvpWindowMinutes: 90,
    guests: buildGuests({
      idPrefix: "L",
      seed: 2202,
      counts: { CONFIRMED: 14, PENDING: 3, DECLINED: 3, WAITLISTED: 0 },
      confirmedPlusOnes: [0, 0, 1, 0],
      waitlistedPlusOnes: [0],
      vipCount: 3,
      issuePlan: [{ status: "PENDING", issue: "CLARIFICATION_REQUIRED", count: 1 }],
    }),
  },
  {
    id: "EV-03",
    name: "Product Launch Dinner",
    category: "Client dinner",
    startsAt: null,
    venue: "Venue to be confirmed",
    capacity: 40,
    hostEmail: "host.ev03@example.com",
    reminderGapMinutes: 30,
    rsvpWindowMinutes: 120,
    guests: buildGuests({
      idPrefix: "P",
      seed: 3303,
      counts: { CONFIRMED: 0, PENDING: 18, DECLINED: 0, WAITLISTED: 0 },
      confirmedPlusOnes: [0],
      waitlistedPlusOnes: [0],
      vipCount: 2,
      issuePlan: [],
    }),
  },
];

export const DEFAULT_EVENT_ID = DEMO_EVENTS[0].id;
