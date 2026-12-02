// Runs due jobs against the event held in a repository. Every handler is idempotent and a job's effect is saved before the job is marked done, so a
// crash at any point is repaired by running the job again: closing an already-closed event is a no-op, and reminders are limited by the engine's own
// eligibility rules (gap since last contact, two per guest, none after the window).

import { closeEvent, sendReminders } from "@/lib/rsvp/engine";
import type { EventState } from "@/lib/rsvp/types";
import type { EventRepository } from "@/lib/service/types";
import { nextReminder } from "./plan";
import type { AuditLog, Job, JobStore } from "./types";

export const LEASE_MS = 120_000;
export const MAX_JOB_ATTEMPTS = 5;

export interface RunnerDeps {
  jobs: JobStore;
  events: EventRepository;
  audit: AuditLog;
  now: number;
  /** Called after an event changed, for example to enqueue its new outbound messages for delivery. */
  onStateChanged?: (state: EventState) => Promise<void>;
  limit?: number;
  random?: () => number;
}

export interface RunSummary {
  claimed: number;
  done: number;
  retried: number;
  failed: number;
  skipped: number;
}

const backoff = (attempt: number, random: () => number) =>
  Math.min(900_000, 15_000 * 2 ** (attempt - 1)) * (0.5 + random() / 2);

export async function runDueJobs(d: RunnerDeps): Promise<RunSummary> {
  const out: RunSummary = { claimed: 0, done: 0, retried: 0, failed: 0, skipped: 0 };
  const random = d.random ?? Math.random;
  const claimed = await d.jobs.claimDue(d.now, LEASE_MS, d.limit ?? 25);
  out.claimed = claimed.length;
  for (const job of claimed) {
    await d.audit.append({
      at: d.now,
      actor: "scheduler",
      action: "job_started",
      eventId: job.eventId,
      jobKey: job.key,
      detail: `attempt ${job.attempts}`,
    });
    try {
      const snap = await d.events.load();
      if (!snap || snap.state.config.eventId !== job.eventId) {
        await finish(d, job, "done", "skipped: the event is no longer present");
        await d.audit.append({
          at: d.now,
          actor: "scheduler",
          action: "job_skipped",
          eventId: job.eventId,
          jobKey: job.key,
          detail: "event not present",
        });
        out.skipped += 1;
        continue;
      }
      let state = snap.state;
      let detail: string;
      if (job.kind === "close") {
        const r = closeEvent(state, d.now);
        detail =
          r.outcome.code === "already_closed" ? "already closed (no change)" : r.outcome.message;
        state = r.state;
      } else {
        const r = sendReminders(state, d.now);
        detail = r.outcome.message;
        state = r.state;
        const n = Number(job.key.split(":").pop());
        const next = nextReminder(state, n, d.now, d.now);
        if (next && n < 2 && (await d.jobs.insertIfAbsent(next)))
          await d.audit.append({
            at: d.now,
            actor: "scheduler",
            action: "job_scheduled",
            eventId: job.eventId,
            jobKey: next.key,
            detail: `runs at ${new Date(next.runAt).toISOString()}`,
          });
      }
      if (state !== snap.state) {
        await d.events.save({ state, clockOffsetMs: snap.clockOffsetMs });
        await d.onStateChanged?.(state);
      }
      await finish(d, job, "done", detail);
      await d.audit.append({
        at: d.now,
        actor: "scheduler",
        action: "job_done",
        eventId: job.eventId,
        jobKey: job.key,
        detail,
      });
      out.done += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 200) : "unknown error";
      if (job.attempts >= MAX_JOB_ATTEMPTS) {
        await d.jobs.put({
          ...job,
          state: "failed",
          leaseUntil: 0,
          lastError: message,
          updatedAt: d.now,
        });
        await d.audit.append({
          at: d.now,
          actor: "scheduler",
          action: "job_failed",
          eventId: job.eventId,
          jobKey: job.key,
          detail: message,
        });
        out.failed += 1;
      } else {
        await d.jobs.put({
          ...job,
          state: "pending",
          runAt: d.now + backoff(job.attempts, random),
          leaseUntil: 0,
          lastError: message,
          updatedAt: d.now,
        });
        await d.audit.append({
          at: d.now,
          actor: "scheduler",
          action: "job_retry",
          eventId: job.eventId,
          jobKey: job.key,
          detail: message,
        });
        out.retried += 1;
      }
    }
  }
  return out;
}

async function finish(d: RunnerDeps, job: Job, state: "done", result: string) {
  await d.jobs.put({
    ...job,
    state,
    leaseUntil: 0,
    result,
    lastError: undefined,
    updatedAt: d.now,
  });
}
