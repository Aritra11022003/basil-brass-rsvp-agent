import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll } from "vitest";
import {
  activateEvent,
  closeEvent,
  currentAllocation,
  processReply,
  sendReminders,
} from "@/lib/rsvp/engine";
import { interpretMessage } from "@/lib/rsvp/gemini";
import type { EventConfig, EventState, GuestRecord, Message } from "@/lib/rsvp/types";

// Shared harness for the adversarial suite. Replies go through the SAME entry point the production API uses (interpretMessage with no key: the labelled
// deterministic reader), then processReply, allocation, closure, report and CSV. Nothing here supplies an outcome.

export const T0 = 1_800_000_000_000;
export const MIN = 60_000;

export function mkGuests(n: number, vips: number[] = []): GuestRecord[] {
  return Array.from({ length: n }, (_, i) => ({
    guestId: `G${String(i + 1).padStart(3, "0")}`,
    name: `Guest ${i + 1}`,
    email: `guest${i + 1}@example.com`,
    vip: vips.includes(i + 1),
    rowNumber: i + 2,
  }));
}
export const gid = (n: number) => `G${String(n).padStart(3, "0")}`;

export function mkConfig(over: Partial<EventConfig> = {}): EventConfig {
  return {
    eventId: "EV-01",
    eventName: "Adversarial Dinner",
    venueCapacity: 10,
    hostEmail: "host@example.com",
    reminderGapMinutes: 30,
    rsvpWindowMinutes: 120,
    ...over,
  };
}

export class Run {
  state: EventState;
  at = T0;
  guests: GuestRecord[];
  lastOutcome: { ok: boolean; code: string; message: string } | null = null;
  constructor(
    public readonly n: number,
    opts: { vips?: number[]; config?: Partial<EventConfig> } = {},
  ) {
    this.guests = mkGuests(n, opts.vips ?? []);
    this.state = activateEvent(mkConfig(opts.config), this.guests, T0, "adversarial");
  }
  async say(guestNo: number, text: string, from?: string) {
    this.at += 1000;
    const g = this.guests[guestNo - 1];
    const r = await processReply(
      this.state,
      { from: from ?? g.email, body: text },
      (m) => interpretMessage(m, { model: "none" }),
      this.at,
    );
    this.state = r.state;
    this.lastOutcome = r.outcome;
    return r.outcome;
  }
  remind(afterMinutes: number) {
    this.at += afterMinutes * MIN;
    const r = sendReminders(this.state, this.at);
    this.state = r.state;
    return r.sent;
  }
  close() {
    this.at = Math.max(this.at, this.state.windowEndsAt) + 1000;
    const r = closeEvent(this.state, this.at);
    this.state = r.state;
    return r;
  }
  guest(no: number) {
    return this.state.guests[no - 1];
  }
  outbound(no: number, kind?: Message["kind"]) {
    return this.state.messages.filter(
      (m) => m.direction === "outbound" && m.guestId === gid(no) && (!kind || m.kind === kind),
    );
  }
  lines() {
    const body = this.state.report!.finalEmail.body;
    return new Map(
      body
        .split("\n")
        .map((l) => /^(G\d+) \| (ATTENDING|DECLINED|WAITLISTED|NO_REPLY) \| (\d+)$/.exec(l))
        .filter((m): m is RegExpExecArray => !!m)
        .map((m) => [m[1], { status: m[2], seats: Number(m[3]) }] as const),
    );
  }
  allocation() {
    return currentAllocation(this.state);
  }
}

// ---- recording ------------------------------------------------------------------------------------------------------

export interface Rec {
  id: string;
  category: string;
  description: string;
  traces: string;
  expected: string;
  actual: string;
  pass: boolean;
}
const recs: Rec[] = [];
export function record(r: Rec) {
  recs.push(r);
  return r;
}
/** Registers a file-level writer: when ADV_RESULTS_DIR is set the recorded expected/actual pairs are saved there as JSON. */
export function writeResultsAfterAll(name: string) {
  afterAll(() => {
    const dir = process.env.ADV_RESULTS_DIR;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(recs, null, 2));
  });
}
/** Records a scenario and fails the test with expected and actual when it does not hold. */
export function check(r: Omit<Rec, "pass"> & { pass: boolean }) {
  record(r);
  if (!r.pass)
    throw new Error(
      `[${r.id}] ${r.description}\n  expected: ${r.expected}\n  actual:   ${r.actual}`,
    );
}

// ---- interpretation rows (shared by the extended suites) ----------------------------------------------------------------

export type Expect =
  "DECLINED" | "CLARIFY" | "OPTED_OUT" | "SAFE" | "REJECTED" | `CONFIRMED+${number}`;
export interface Row {
  id: string;
  cat: string;
  text: string;
  expect: Expect;
  traces: string;
  diet?: RegExp[];
  noDiet?: boolean;
}

/** Runs one reply through activation, interpretation, rules and allocation, and checks the business outcome. */
export async function interpRow(r: Row) {
  const run = new Run(3);
  await run.say(1, r.text);
  const g = run.guest(1);
  const clar = run.outbound(1, "clarification").length;
  const alloc = run.allocation().rows.find((x) => x.guestId === "G001")!;
  const names = g.dietary.map((x) => x.requirement.toLowerCase());
  const actual = `${g.status} plus=${g.plusOnes} unresolved=${g.plusOneUnresolved} clarifications=${clar} seat=${alloc.outcome}/${alloc.partySize} dietary=[${names.join(", ")}] outcome=${run.lastOutcome?.code}`;
  const unsure = ["MAYBE", "CONDITIONAL", "UNCLEAR"].includes(g.status);
  let pass = false;
  const e = r.expect;
  if (e === "REJECTED")
    pass = run.lastOutcome?.ok === false && g.status === "INVITED" && g.replyCount === 0;
  else if (e === "DECLINED") pass = g.status === "DECLINED" && clar === 0 && alloc.partySize === 0;
  else if (e === "OPTED_OUT")
    pass =
      g.status === "OPTED_OUT" && run.outbound(1).length === 1 && alloc.outcome === "OPTED_OUT";
  else if (e === "CLARIFY")
    pass = unsure && clar === 1 && alloc.outcome !== "ALLOCATED" && g.plusOnes === 0;
  else if (e === "SAFE")
    pass =
      (unsure && clar === 1 && alloc.outcome !== "ALLOCATED") ||
      (g.status === "CONFIRMED" &&
        g.plusOneUnresolved &&
        g.plusOnes === 0 &&
        alloc.partySize === 1);
  else {
    const n = Number(e.split("+")[1]);
    pass =
      g.status === "CONFIRMED" &&
      g.plusOnes === n &&
      !g.plusOneUnresolved &&
      alloc.outcome === "ALLOCATED" &&
      alloc.partySize === n + 1;
  }
  if (pass && r.diet) pass = r.diet.every((d) => names.some((n) => d.test(n)));
  if (pass && r.noDiet) pass = names.length === 0;
  check({
    id: r.id,
    category: r.cat,
    description: r.text.replace(/\n/g, "\\n").slice(0, 90),
    traces: r.traces,
    expected:
      String(r.expect) +
      (r.diet ? ` dietary ${r.diet.join(",")}` : "") +
      (r.noDiet ? " no dietary" : ""),
    actual,
    pass,
  });
}
