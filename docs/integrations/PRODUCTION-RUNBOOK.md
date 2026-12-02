# Production runbook: live-event email and RSVP

For the operator. Written before first use: **no step here has been performed against a real project, domain or guest.** Where a step depends on an answer or a decision that is still open, it says so.

## Roles and secrets

| Secret                                    | Who holds it                         | Can do                                                           |
| ----------------------------------------- | ------------------------------------ | ---------------------------------------------------------------- |
| `LIVE_VIEW_SECRET` (the "access code")    | whoever watches the dashboard        | read counts and statuses on the Live Events screen. Nothing else |
| `LIVE_ADMIN_SECRET`                       | the operator                         | create events, close, read full state, readiness                 |
| `TICK_ONLY_SECRET`                        | the scheduler only                   | `POST /api/v1/integrations/tick` and nothing else                |
| `INBOUND_RSVP_SECRET`                     | Mihir's automation                   | post guest replies                                               |
| `RESEND_WEBHOOK_SECRET`                   | Resend (and the server)              | sign bounce and complaint webhooks                               |
| Supabase service-role key, Resend API key | the server only (Vercel environment) | never in a browser, a repository or a chat                       |

Rotate any secret by setting a new value on Vercel, redeploying, and updating the holder. After a suspected leak, rotate first and investigate afterwards.

## One-time set-up (in order)

1. Rehearse the database migration on a disposable project (`SUPABASE-REHEARSAL.md`). Do not skip it.
2. Apply the migration to the real project and verify the function count and that `anon` cannot execute (`RESEND-AND-INBOUND-RSVP.md` 7.4).
3. Set the server variables on Vercel; redeploy. Check `GET /api/v1/integrations/readiness` and clear every blocker.
4. Resend: verify the sending domain (SPF, DKIM, DMARC); create the webhook pointing at `/api/v1/integrations/resend-webhook` for the bounce, complaint and suppression events; copy its signing secret into `RESEND_WEBHOOK_SECRET`. Send a Resend test event and confirm the endpoint answers 200.
5. Mihir: confirm how event ids and message ids are supplied, that the automation passes headers, which mailbox it monitors, and that it can receive mail at the reply address. Only then set `REPLY_TO_EMAIL` (`MIHIR-AUTOMATION-CHECKLIST.md`).
6. Choose and start the scheduler (`RESEND-AND-INBOUND-RSVP.md` 7g). Watch the Live Events screen: "Scheduler last ran ... ago" must stay under two minutes.
7. First live run: `EMAIL_ALLOWLIST` containing only your own addresses, then `EMAIL_SEND_MODE=live`. Use a workbook whose guests are you.

## Before each event

- [ ] The workbook has real, valid addresses (live mode refuses placeholders and example domains).
- [ ] `GET /readiness?dns=1` reports no blocker; the allowlist is `*` for a real event (or the right list for a rehearsal).
- [ ] The scheduler is running (heartbeat fresh).
- [ ] The reply address is set (or the sending address is monitored) and Mihir's automation is up.
- [ ] Create the event (`POST /integrations/events`); the first beats send the invitations. Watch Live Events: queued falls, sent rises, failed stays at 0.

## During an event: what to watch

| Live Events screen shows        | Meaning                                                             | Action                                                                                                                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Warning: scheduler stopped      | no `tick` for 3+ minutes; reminders, closing and retries are paused | restart or fix the scheduler; run `POST /integrations/tick` by hand once. Nothing is lost: the next beat catches up                                                                                                 |
| Queued not falling              | provider rate limit, a long queue, or the provider is down          | check `failed` and the last error; large events drain over several beats; a provider outage retries by itself with backoff (five attempts)                                                                          |
| Failed deliveries               | permanent error (bad sender, invalid key) or retries exhausted      | read the error; fix the cause (`resend.sender`, key); a failed message is not re-sent automatically: the underlying change (reply, reminder) is saved, so re-create the message only through the operator if needed |
| Guests unreachable / suppressed | hard bounce, complaint, or repeated soft bounces                    | ask the host for a correct address or another channel for that guest; a permanent suppression is not lifted                                                                                                         |
| Host unreachable                | the host's address bounced                                          | the final headcount cannot be emailed: read it on the dashboard and tell the host another way; fix the host address before the next event                                                                           |
| Held for review > 0             | messages that look automatic by wording only                        | look at the originals in the mailbox. A real reply: have the automation resubmit with `treat_as_human: true`. An auto-reply: do nothing                                                                             |
| Automatic replies ignored       | working as intended                                                 | none                                                                                                                                                                                                                |

## Event closure

The scheduler closes the event when the window ends (or `POST /integrations/events/{id}/close`). The host receives one `Final headcount` email and one `ESCALATION` per silent VIP. Check the closure panel: final headcount, escalations, "Final headcount email: Sent". Later replies are refused with 409 and nothing is sent.

## Incidents

**A guest says they received the same email twice.** Check the delivery log (`GET /integrations/events/{id}`): every message has one record and one idempotency key. Two records with different keys would be a defect: stop sending (unset `EMAIL_SEND_MODE`), keep the log, and report it.

**A guest says they were emailed after opting out or bouncing.** Check their delivery rows and the suppression state. A message sent before the opt-out or bounce was recorded cannot be recalled; one sent after would be a defect: stop sending and report it.

**Many bounces.** Stop sending (unset `EMAIL_SEND_MODE`) and check the sending domain and the list quality before resuming. Do not raise the soft-bounce limit.

**A complaint arrives.** The address is already suppressed permanently. Do not contact the guest by this system again.

**The provider is down.** Deliveries stay queued and retry with backoff; replies are still applied. Nothing to do unless it lasts beyond the event window; then tell the host.

**The database is unavailable.** Integration calls answer 503 and change nothing; Mihir's automation should retry (inbound is idempotent by `message_id`). Keep the scheduler running; it recovers on its own.

**Emergency stop.** Unset `EMAIL_SEND_MODE` (everything becomes simulated) and redeploy. To stop the whole integration, unset `LIVE_STORE` or the secrets.

## Rollback

See `RESEND-AND-INBOUND-RSVP.md` 7.4 (database) and `RELEASE-PLAN.md` (code). The database rollback refuses while any event is active and destroys all live data: back up first.

## What this runbook cannot yet say

The reply address, the scheduler's identity, the exact Resend webhook payload (until a real test event is seen), and the real throughput (until a real send is timed) are unknown. Update this document after the first live test.
