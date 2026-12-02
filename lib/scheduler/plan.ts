import { MS_PER_MINUTE } from "@/lib/rsvp/rules";
import type { EventState } from "@/lib/rsvp/types";
import type { Job } from "./types";

export const remindKey = (eventId: string, n: number) => `${eventId}:remind:${n}`;
export const closeKey = (eventId: string) => `${eventId}:close`;

const job = (
  state: EventState,
  kind: Job["kind"],
  key: string,
  runAt: number,
  now: number,
): Job => ({
  key,
  eventId: state.config.eventId,
  kind,
  runAt,
  state: "pending",
  attempts: 0,
  leaseUntil: 0,
  createdAt: now,
  updatedAt: now,
});

/**
 * The jobs an active event needs when it is activated: the first reminder one reminder gap after activation (if that is before the window ends) and
 * the closure at the end of the RSVP window. Later reminders are scheduled by the runner relative to when the previous one actually ran, because the
 * engine spaces reminders by the real gap since the last contact.
 */
export function planJobs(state: EventState, now: number): Job[] {
  if (state.closed) return [];
  const jobs: Job[] = [];
  const first = state.activatedAt + state.config.reminderGapMinutes * MS_PER_MINUTE;
  if (first < state.windowEndsAt)
    jobs.push(job(state, "remind", remindKey(state.config.eventId, 1), first, now));
  jobs.push(job(state, "close", closeKey(state.config.eventId), state.windowEndsAt, now));
  return jobs;
}

export function nextReminder(
  state: EventState,
  completed: number,
  ranAt: number,
  now: number,
): Job | null {
  if (state.closed) return null;
  const runAt = ranAt + state.config.reminderGapMinutes * MS_PER_MINUTE;
  if (runAt >= state.windowEndsAt) return null;
  return job(state, "remind", remindKey(state.config.eventId, completed + 1), runAt, now);
}
