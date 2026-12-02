# Background scheduler design

Status: the scheduler **core** is implemented and tested (`lib/scheduler`) against in-memory stores and a fake clock. There is no durable job store and no trigger yet, so nothing runs without a browser today.

## 1. Jobs

| Job        | Key                      | Runs at                                                                                                   | Effect                                                                                                            |
| ---------- | ------------------------ | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Reminder n | `${eventId}:remind:${n}` | first: activation plus one reminder gap; later ones: when the previous reminder actually ran plus the gap | `sendReminders`: only to guests with no reply, never to opted-out guests, at most two each, none after the window |
| Closure    | `${eventId}:close`       | RSVP window end                                                                                           | `closeEvent`: allocate, waitlist, VIP escalation, report, host email. Idempotent                                  |

Later reminders are scheduled relative to the real previous run because the engine spaces reminders by the actual gap since last contact; a late tick can therefore never skip a reminder (tested with a seven-second delay).

## 2. Guarantees

- **Idempotent planning and running.** Jobs have stable keys; inserting twice creates one. Handlers are idempotent: a second closure changes nothing, and reminder eligibility is enforced by the engine, so a replayed job sends nothing new.
- **Retry-safe processing.** A job's effect is saved before it is marked done. A crash after saving and before completion is repaired by re-running the job with no duplicate notification (tested). A crash before saving loses nothing.
- **Claims with leases.** A worker claims due jobs, marking them running with a two-minute lease; an expired lease is reclaimed, so a dead worker cannot strand a job (tested).
- **Retry and failure.** A throwing handler is retried with exponential backoff (15 s doubling, cap 15 min, jitter) up to five attempts, then marked `failed`, recorded, and recoverable by resetting the job (tested; nothing is damaged).
- **Duplicate-notification protection.** Three independent layers: job keys, engine eligibility, and the email outbox keyed by message id with provider idempotency. A test runs seven ticks, including repeats, and finds exactly three invitations, six reminders and one closure report in the outbox.
- **Audit.** Every start, schedule, completion, retry, failure and skip is appended to an append-only log (no update or delete operation exists; reads return copies).
- **Time zones.** All scheduling is absolute UTC epoch time and windows are durations, so daylight-saving changes cannot move a deadline: tested across the New York spring-forward (the wall clock jumps three hours, the window stays two). Zones are for display only (`formatInZone`); a per-event `timezone` column is in the proposal so hosts see local times.

## 3. Trigger options (no unnecessary paid infrastructure)

| Option                                                                                                                                                                                                  | Cost              | Granularity                                                     | Notes                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Lazy catch-up: run due jobs when a host opens or acts on an event                                                                                                                                       | Free              | On demand                                                       | Always on, as a safety net; cannot close an event nobody visits                       |
| A free external scheduler calling `POST /api/internal/tick` with the worker secret (for example a scheduled GitHub Actions workflow, which has a short minimum interval, or a free uptime/cron service) | Free tier         | Minutes                                                         | Must send `WORKER_SECRET`; verify limits at the time                                  |
| Vercel Cron                                                                                                                                                                                             | Plan dependent    | Hobby plans limit how often cron may run; verify current limits | Cleanest if the plan allows the frequency needed                                      |
| Database scheduler (`pg_cron`)                                                                                                                                                                          | Free if available | Minutes                                                         | Requires enabling an extension (a database change, needs approval) and outbound calls |

Recommendation: lazy catch-up plus one free external trigger every few minutes. A deadline can then be missed by at most one trigger interval, which is acceptable for an RSVP window measured in hours; the job `run_at` records the intended time so lateness is visible.

## 4. The tick endpoint (S3, not built yet)

`POST /api/internal/tick`: verify `WORKER_SECRET` with `verifyWorkerSecret` (constant time; missing or short secret authorises nobody), read no body, claim up to N due jobs, run them, process due deliveries, return counts only. Rate limited; answers 401 without detail.

## 5. Monitoring

Alert on: oldest due job older than ten minutes, any `failed` job, failed delivery rate, tick not seen for twice its interval. Exposed through health (counts only, no PII).
