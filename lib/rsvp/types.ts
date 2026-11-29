// Shared types for the RSVP evaluator workflow. Pure data, no I/O.
// Everything under lib/rsvp is deterministic except the optional Gemini adapter (server-side only).

export interface GuestRecord {
  guestId: string;
  name: string;
  email: string;
  vip: boolean;
  /** Spreadsheet row number, for error messages. */
  rowNumber: number;
}

export interface EventConfig {
  eventId: string;
  eventName: string;
  venueCapacity: number;
  hostEmail: string;
  reminderGapMinutes: number;
  rsvpWindowMinutes: number;
}

export type IssueSeverity = "error" | "warning";

export interface WorkbookIssue {
  severity: IssueSeverity;
  sheet: "Workbook" | "Guests" | "Event";
  /** Spreadsheet row number (1-based, header is row 1), when the issue belongs to one row. */
  row?: number;
  column?: string;
  code: string;
  message: string;
}

export interface WorkbookParseResult {
  ok: boolean;
  /** The first usable event (kept for single-event workbooks). */
  event: EventConfig | null;
  /** Every usable event row. When there is more than one the operator chooses which to run. */
  events: EventConfig[];
  guests: GuestRecord[];
  issues: WorkbookIssue[];
}

// ---- interpretation ---------------------------------------------------------------------------------------------

export type AttendanceValue = "yes" | "no" | "maybe" | "conditional" | "unclear";
export type DietaryKind = "allergy" | "preference" | "medical";

export interface Interpretation {
  attendance: { value: AttendanceValue; confidence: number; evidence: string };
  /** count = additional people beyond the invited guest. ambiguous = the message hints at extra people without a clear number. */
  plusOnes: { count: number | null; confidence: number; evidence: string; ambiguous: boolean };
  dietary: Array<{
    requirement: string;
    kind: DietaryKind;
    confidence: number;
    evidence: string;
  }>;
  optOut: { requested: boolean; confidence: number; evidence: string };
  contradictory: boolean;
}

export type InterpretationProvider = "gemini" | "deterministic-fallback";

export interface InterpretationResult {
  provider: InterpretationProvider;
  interpretation: Interpretation;
  /** Why a fallback was used, or any other operator-facing note. Never contains secrets. */
  note?: string;
}

export interface DietaryItem {
  requirement: string;
  kind: DietaryKind;
  confidence: number;
  evidence: string;
}

/** The deterministic decision derived from an interpretation by applying the confidence thresholds. */
export interface ReplyDecision {
  optOut: boolean;
  optOutEvidence: string;
  attendance: "confirmed" | "declined" | "maybe" | "conditional" | "unclear";
  /** Why the attendance was not accepted as a clear yes or no (empty when it was). */
  attendanceReasons: string[];
  plusOnesAccepted: number | null;
  plusOneAmbiguous: boolean;
  dietaryAccepted: DietaryItem[];
  /** Lower-confidence items kept as notes for the host, never treated as fact. */
  dietaryUnverified: DietaryItem[];
  needsClarification: boolean;
  clarificationTopics: Array<"attendance" | "plus_ones">;
}

// ---- event state -----------------------------------------------------------------------------------------------

export type GuestStatus =
  | "NOT_INVITED"
  | "INVITED"
  | "CONFIRMED"
  | "DECLINED"
  | "MAYBE"
  | "CONDITIONAL"
  | "UNCLEAR"
  | "OPTED_OUT";

export interface GuestState {
  guest: GuestRecord;
  status: GuestStatus;
  /** Accepted additional people (never guessed). */
  plusOnes: number;
  plusOneUnresolved: boolean;
  dietary: DietaryItem[];
  unverifiedNotes: string[];
  /** Position in the order in which attendance was confirmed (null unless CONFIRMED). */
  confirmedSeq: number | null;
  replyCount: number;
  lastReplyBody: string | null;
  clarificationsSent: number;
  remindersSent: number;
  lastContactAt: number | null;
  escalated: boolean;
  escalationReason: string | null;
  lateReply: boolean;
  /** Waitlist notice state, so a guest is told once when waitlisted and once when promoted. Undefined in older saved events means "none". */
  waitlistNotice?: "none" | "waitlisted" | "promoted";
  /** Provider that produced the latest interpretation, for transparency. */
  lastProvider: InterpretationProvider | null;
}

export type MessageKind =
  | "invitation"
  | "reminder"
  | "clarification"
  | "acknowledgement"
  | "host_notification"
  | "waitlist"
  | "final_headcount"
  | "reply"
  | "rejected_reply";

export interface Message {
  id: number;
  at: number;
  direction: "outbound" | "inbound";
  kind: MessageKind;
  guestId: string | null;
  address: string;
  subject: string;
  body: string;
  /** Short operator-facing annotation, for example "duplicate, no change". */
  note?: string;
  provider?: InterpretationProvider;
}

export type AllocationOutcome =
  "ALLOCATED" | "WAITLISTED" | "DECLINED" | "OPTED_OUT" | "UNRESOLVED";

export interface AllocationRow {
  guestId: string;
  outcome: AllocationOutcome;
  partySize: number;
  /** Human-readable reason this guest was allocated, waitlisted, excluded or left unresolved. */
  reason: string;
  /** Allocation processing order (1-based) for CONFIRMED parties, else null. */
  order: number | null;
  escalated: boolean;
}

export interface AllocationResult {
  rows: AllocationRow[];
  allocatedHeadcount: number;
  remainingCapacity: number;
  capacity: number;
}

export interface UnresolvedCase {
  guestId: string;
  name: string;
  reason: string;
}

export type HeadcountStatus = "ATTENDING" | "DECLINED" | "WAITLISTED" | "NO_REPLY";

export interface FinalReport {
  eventId: string;
  eventName: string;
  venueCapacity: number;
  closedAt: number;
  allocatedHeadcount: number;
  remainingCapacity: number;
  confirmedParties: number;
  waitlistedParties: Array<{ guestId: string; name: string; partySize: number; reason: string }>;
  dietarySummary: Array<{
    guestId: string;
    name: string;
    requirement: string;
    kind: DietaryKind;
    evidence: string;
    allocated: boolean;
  }>;
  guests: Array<{
    guestId: string;
    name: string;
    email: string;
    vip: boolean;
    status: GuestStatus;
    partySize: number;
    plusOnes: number;
    outcome: AllocationOutcome;
    reason: string;
    dietary: string;
    unresolved: boolean;
    /** The one-line status used in the host's Final headcount email: ATTENDING, DECLINED, WAITLISTED or NO_REPLY. */
    headcountStatus: HeadcountStatus;
  }>;
  /** Count of each dietary requirement among the guests counted in the headcount. */
  dietaryCounts: Array<{ requirement: string; count: number }>;
  /** The single host email sent when the window closes. */
  finalEmail: { to: string; subject: string; body: string };
  unresolved: UnresolvedCase[];
  counts: Record<AllocationOutcome, number>;
}

export interface EventState {
  version: 1;
  config: EventConfig;
  guests: GuestState[];
  messages: Message[];
  /** Simulated or real clock at the last action (ms since epoch). */
  now: number;
  activatedAt: number;
  windowEndsAt: number;
  closed: boolean;
  closedAt: number | null;
  report: FinalReport | null;
  confirmSeq: number;
  messageSeq: number;
  /** Where the roster came from, shown to the examiner. */
  source: string;
}

export interface ActionOutcome {
  ok: boolean;
  /** Stable machine-readable code. */
  code: string;
  /** Understandable message for the operator. */
  message: string;
}
