// Evaluation workspace types. A test case is a scripted scenario run through the real RSVP engine in a sandbox: scripted replies, the
// deterministic reader, no network, no email. A run is never a production execution and is always labelled as such.

export type Step =
  | { type: "reply"; guest: number; text: string }
  | { type: "stranger"; from: string; text: string }
  | { type: "remind"; afterMinutes: number }
  | { type: "close" };

export interface Scenario {
  guests: number;
  capacity: number;
  /** Every Nth guest is a VIP (0 = none), as in the sample workbook. */
  vipEvery: number;
  steps: Step[];
}

export type Metric =
  | "allocated_headcount"
  | "remaining_capacity"
  | "confirmed_parties"
  | "waitlisted_parties"
  | "declined_guests"
  | "opted_out_guests"
  | "escalations"
  | "rejected_replies"
  | "reminders_total"
  | "guest_status"
  | "guest_seat"
  | "reminders_to_guest"
  | "emails_to_guest";

export type Operator = "equals" | "not_equals" | "at_most" | "at_least";

export interface Assertion {
  metric: Metric;
  /** 1-based guest number, for the guest-level metrics. */
  guest?: number;
  operator: Operator;
  value: string | number;
}

export type BaselineMode = "none" | "previous" | "pinned";

export interface TestCase {
  id: string;
  name: string;
  expected: string;
  scenario: Scenario;
  assertion: Assertion;
  baseline: BaselineMode;
  pinnedRunId?: string;
  tags: string[];
  builtIn: boolean;
  createdAt: number;
}

export interface RunResult {
  id: string;
  caseId: string;
  at: number;
  /** Always "sandbox". Kept as a field so a future production runner cannot be confused with it. */
  environment: "sandbox";
  reader: "deterministic-fallback";
  durationMs: number;
  observed: string | number | null;
  passed: boolean;
  error?: string;
  /** Short facts about the final event, for the run detail. */
  summary: {
    headcount: number;
    capacity: number;
    waitlisted: number;
    messages: number;
    rejected: number;
  };
}

export type Comparison =
  | { kind: "none" }
  | { kind: "no_baseline" }
  | { kind: "unchanged"; baselineId: string }
  | { kind: "regressed"; baselineId: string; was: string | number | null }
  | { kind: "fixed"; baselineId: string; was: string | number | null }
  | { kind: "changed"; baselineId: string; was: string | number | null };
