// Types for the event service layer: the repository contract and the activity (trace) records. Pure data, no I/O.

import type {
  ActionOutcome,
  AllocationOutcome,
  EventState,
  GuestStatus,
  InterpretationResult,
  MessageKind,
  ReplyDecision,
} from "@/lib/rsvp/types";

/** Everything the service persists for the single event it manages. */
export interface EventSnapshot {
  state: EventState;
  /** Simulated clock offset in milliseconds (a simulation feature; a production adapter would not have one). */
  clockOffsetMs: number;
}

export type ActivityKind =
  "activation" | "reply" | "rejected_reply" | "reminders" | "close" | "auto_close";

export type StepStatus = "ok" | "warn" | "error" | "skipped";

export interface ActivityStep {
  id: string;
  label: string;
  status: StepStatus;
  detail: string;
  /** Measured start offset from the start of the operation, in milliseconds. */
  startMs: number;
  /** Measured duration in milliseconds. */
  durationMs: number;
}

export interface GuestSummary {
  status: GuestStatus;
  plusOnes: number;
  seat: AllocationOutcome | null;
}

export interface ActivityRecord {
  id: string;
  at: number;
  kind: ActivityKind;
  title: string;
  eventId: string;
  guestId: string | null;
  guestName: string | null;
  /** The incoming message for a reply (truncated). Null for system operations. */
  message: { from: string; body: string } | null;
  interpretation: InterpretationResult | null;
  decision: ReplyDecision | null;
  outcome: ActionOutcome;
  before: GuestSummary | null;
  after: GuestSummary | null;
  headcountBefore: number;
  headcountAfter: number;
  capacity: number;
  communications: Array<{ kind: MessageKind; address: string; subject: string }>;
  steps: ActivityStep[];
  totalMs: number;
  /** Always "simulation" in this build: no email was sent and no production system was involved. */
  environment: "simulation";
}

/** Persistence contract. The browser adapter and the in-memory adapter implement it today; a database adapter would implement it later. */
export interface EventRepository {
  load(): Promise<EventSnapshot | null>;
  save(snapshot: EventSnapshot): Promise<void>;
  clear(): Promise<void>;
  appendActivity(record: ActivityRecord): Promise<void>;
  /** Newest last. */
  listActivity(limit?: number): Promise<ActivityRecord[]>;
}
