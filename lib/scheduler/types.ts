// Scheduler contracts. Jobs are plain data with a stable key, so planning twice or running twice cannot duplicate work.

export type JobKind = "remind" | "close";
export type JobState = "pending" | "running" | "done" | "failed";

export interface Job {
  /** Stable and unique: `${eventId}:remind:${n}` or `${eventId}:close`. */
  key: string;
  eventId: string;
  kind: JobKind;
  /** UTC epoch milliseconds. All scheduling is absolute time; time zones are only for display. */
  runAt: number;
  state: JobState;
  attempts: number;
  /** While running: when the claim expires, so a crashed worker's job is picked up again. */
  leaseUntil: number;
  lastError?: string;
  result?: string;
  createdAt: number;
  updatedAt: number;
}

export interface JobStore {
  insertIfAbsent(job: Job): Promise<boolean>;
  get(key: string): Promise<Job | null>;
  /** Atomically claims up to `limit` due jobs (pending, or running with an expired lease): marks them running and counts the attempt. */
  claimDue(now: number, leaseMs: number, limit: number): Promise<Job[]>;
  put(job: Job): Promise<void>;
  list(eventId: string): Promise<Job[]>;
}

export interface AuditEntry {
  at: number;
  actor: "scheduler";
  action: "job_started" | "job_done" | "job_retry" | "job_failed" | "job_scheduled" | "job_skipped";
  eventId: string;
  jobKey: string;
  detail: string;
}

/** Append-only. There is deliberately no update or delete. */
export interface AuditLog {
  append(entry: AuditEntry): Promise<void>;
  list(eventId?: string): Promise<AuditEntry[]>;
}
