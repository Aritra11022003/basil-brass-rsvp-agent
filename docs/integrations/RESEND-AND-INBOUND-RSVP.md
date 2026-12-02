# Real email (Resend) and the inbound RSVP endpoint

Status of this document: written alongside the code. **Nothing here has been run against Resend, against a Supabase project, or against Mihir's automation.** Tests use a mocked Resend client, a mocked Supabase client, an in-process PostgreSQL (PGlite) for the SQL, and a stubbed `fetch`; no email has been sent and no database was contacted.

## 1. What is implemented, configured and verified

| Capability                                                                                                                                                                                                                                                                                                        | Implemented and unit-tested (mocks only)                                                           | Needs configuration                                                                   | Verified live                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Official Resend SDK provider (`lib/email/resend-sdk.ts`), idempotency key on every send, error classification, timeout                                                                                                                                                                                            | Yes                                                                                                | `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, verified sending domain                        | **No**                                                                                                                                     |
| Safe provider choice: simulated unless live is fully and explicitly configured (`lib/email/service.ts`)                                                                                                                                                                                                           | Yes                                                                                                | `EMAIL_SEND_MODE=live`, `EMAIL_ALLOWLIST`                                             | No                                                                                                                                         |
| Placeholder-recipient guard (`example.com`, `.invalid`, `.test`, `localhost`, bad syntax)                                                                                                                                                                                                                         | Yes                                                                                                | none                                                                                  | No                                                                                                                                         |
| Invitations to the real guests in the workbook                                                                                                                                                                                                                                                                    | Yes                                                                                                | operator secret                                                                       | No                                                                                                                                         |
| Reminders (engine limits: gap, two at most, none after a reply, decline or opt-out)                                                                                                                                                                                                                               | Yes                                                                                                | a caller for `tick` (see section 6)                                                   | No                                                                                                                                         |
| Inbound reply endpoint with shared-secret authentication, payload validation, event and guest matching, duplicate protection                                                                                                                                                                                      | Yes                                                                                                | `INBOUND_RSVP_SECRET`                                                                 | No                                                                                                                                         |
| Replies run through the existing engine; clarification, waitlist, escalation and final-headcount emails to the right person                                                                                                                                                                                       | Yes                                                                                                | none                                                                                  | No                                                                                                                                         |
| One thank-you email when a reply gives a guest a seat                                                                                                                                                                                                                                                             | Yes (can be turned off)                                                                            | `SEND_ACKNOWLEDGEMENTS=false` to disable                                              | No                                                                                                                                         |
| Delivery log with provider message ids, retries with backoff, never-twice delivery                                                                                                                                                                                                                                | Yes                                                                                                | none                                                                                  | No                                                                                                                                         |
| Durable storage of live events on Supabase PostgreSQL (`lib/integrations/supabase-store.ts`, `db/live/*.sql`): atomic commit, duplicate-proof inbound ids, one-claim delivery outbox, reminder history, audit log                                                                                                 | Yes: adapters against a mock, and the real SQL against an in-process PostgreSQL (PGlite)           | Run the migration; `LIVE_STORE=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | **No** (never run on a Supabase project; Supabase-specific behaviour such as the API layer is unverified)                                  |
| Dashboard screen for live events (`/lab/live`): status, dates, RSVP counts, headcount, deliveries by state, failures, reminders, closure; auto-refresh from read-only server routes                                                                                                                               | Yes: server routes and summary builder under test, screen under browser test with mocked responses | `LIVE_VIEW_SECRET`, and `LIVE_STORE=supabase` for durable data                        | **No** (never shown real data)                                                                                                             |
| Bounce, complaint and provider-suppression handling: Resend webhook (`/api/v1/integrations/resend-webhook`, Svix signature), permanent suppression for hard bounces, complaints and provider suppressions, temporary deferral for repeated soft bounces, suppression enforced at send time for every kind of mail | Yes: policy, webhook and database function under test (mock, real SQL)                             | `RESEND_WEBHOOK_SECRET`; register the endpoint and events in the Resend dashboard     | **No** (never received a real Resend event; the payload shape follows Resend's documentation and must be checked with a Resend test event) |
| Automatic-reply, out-of-office and delivery-notice filtering before RSVP processing; clarification loops prevented                                                                                                                                                                                                | Yes: classifier and service under test                                                             | none (Mihir should pass the email headers)                                            | No                                                                                                                                         |
| Dedicated reply address (`Reply-To`) and auto-responder headers on outgoing mail                                                                                                                                                                                                                                  | Yes                                                                                                | `REPLY_TO_EMAIL` once the real address and Mihir's receiving are confirmed            | No                                                                                                                                         |
| External scheduler endpoint (`POST /api/v1/integrations/tick`) with a time budget, overlap safety and a heartbeat the dashboard watches                                                                                                                                                                           | Yes                                                                                                | the scheduler itself (not chosen yet)                                                 | No                                                                                                                                         |

## 2. How it fits together

```
Operator ──xlsx──> POST /integrations/events ──> event kept on the server ──> invitations ──> Resend ──> guests
Guest replies by email ──> Mihir's automation ──> POST /integrations/inbound-rsvp
      (message_id, event_id, from or guest_id, body)
        └─> authenticate ─> validate ─> find event and guest ─> duplicate check
            └─> existing RSVP engine (processReply) ─> new outbound messages
                └─> delivery outbox ─> Resend ─> the original guest (or the host for escalations and the final headcount)
Scheduler or operator ──> POST /integrations/events/{id}/tick ──> reminders, closure, retries
```

No business rule was added. Allocation, VIP priority, plus-ones, waitlist, clarification, opt-out, escalation and the final headcount all come from the existing engine. The only addition is the optional thank-you email (section 5).

## 3. Environment variables

All server-side. None is ever sent to the browser. Nothing is read at build time and nothing sends at start-up.

| Variable                    | Purpose                                                                                                                                                                                                                                                              | Default                                   |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `EMAIL_SEND_MODE`           | `live` turns real sending on. Anything else (or unset) is simulated                                                                                                                                                                                                  | simulated                                 |
| `RESEND_API_KEY`            | Resend API key (starts with `re_`)                                                                                                                                                                                                                                   | none                                      |
| `RESEND_FROM_EMAIL`         | Sender, for example `Basil & Brass <events@your-verified-domain>`. `EMAIL_FROM` is accepted as an older name                                                                                                                                                         | none                                      |
| `EMAIL_ALLOWLIST`           | Comma-separated recipients that may receive real email, or `*` for every non-placeholder recipient. **Required for live**: start with your own addresses, move to `*` only when ready                                                                                | empty                                     |
| `INBOUND_RSVP_SECRET`       | Shared secret for the inbound endpoint, at least 24 characters                                                                                                                                                                                                       | none (endpoint answers 503)               |
| `TICK_ONLY_SECRET`          | Scheduler-only secret, at least 24 characters, different from every other secret. The ONLY credential `POST /api/v1/integrations/tick` accepts; it authenticates nothing else                                                                                        | none (tick answers 503)                   |
| `LIVE_ADMIN_SECRET`         | Shared secret for the operator endpoints, at least 24 characters. Different from the inbound secret                                                                                                                                                                  | none (endpoints answer 503)               |
| `LIVE_STORE`                | `supabase` stores live events in Supabase. Anything else keeps them in memory (tests and local runs only; **not durable on Vercel**). If `supabase` is chosen but the settings below are missing or malformed, calls fail with 503 and **never fall back to memory** | memory                                    |
| `SUPABASE_URL`              | `https://<project-ref>.supabase.co` (exactly that shape; anything else is refused)                                                                                                                                                                                   | none                                      |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service-role key. **Server only**: it bypasses row level security, is never sent to the browser, never logged, and is used only by `lib/integrations/runtime.ts`                                                                                            | none                                      |
| `RESEND_WEBHOOK_SECRET`     | Signing secret of the Resend webhook (`whsec_...`), from the Resend dashboard. Required before live sending: without it bounces and complaints cannot suppress anything                                                                                              | none (the webhook answers 503)            |
| `REPLY_TO_EMAIL`            | The dedicated, monitored address guests' replies are directed to (Reply-To on guest mail, never on host mail). Leave unset until the real address is confirmed and Mihir's automation receives mail there                                                            | unset (replies go to the sending address) |
| `TICK_BUDGET_MS`            | How long one scheduler beat may keep starting sends (1000 to 50000)                                                                                                                                                                                                  | 8000                                      |
| `SEND_ACKNOWLEDGEMENTS`     | `false` disables the thank-you email                                                                                                                                                                                                                                 | on                                        |
| `GEMINI_API_KEY`            | Optional. Without it the deterministic rule reader interprets replies                                                                                                                                                                                                | none                                      |

**Live sending happens only when all of these hold:** `EMAIL_SEND_MODE=live`, a key of the right shape, a valid non-placeholder sender, and a non-empty allowlist. If any is missing the service stays simulated, and every response says `email.mode: "simulated"`, `email.degraded: true` and lists the reasons (never a secret). A half-configured deployment cannot send and does not pretend to.

Added to `.env.example` (no real values). Never commit real values.

## 4. The inbound endpoint (for Mihir)

`POST /api/v1/integrations/inbound-rsvp`

**Headers**

```
Authorization: Bearer <INBOUND_RSVP_SECRET>
Content-Type: application/json
```

**Body**

```json
{
  "message_id": "<CAF1234@mail.gmail.com>",
  "event_id": "EV-01",
  "from": "aarav.kulkarni@guest-domain.com",
  "guest_id": "G001",
  "body": "Yes, I'll be there! Bringing my wife, she is vegetarian.",
  "subject": "Re: [EV-01] You are invited: Welcome Dinner",
  "received_at": "2026-12-01T10:15:00Z"
}
```

| Field                    | Required                   | Meaning                                                                                                                                                                                                                     |
| ------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `message_id`             | yes                        | Unique per inbound email (use the email's `Message-ID`). Used for duplicate protection: the same id twice changes and sends nothing the second time. Max 255 characters                                                     |
| `event_id`               | yes                        | The event, for example `EV-01`. Every email we send has `[EV-01]` at the start of its subject, so it can be read from the thread's subject                                                                                  |
| `from`                   | one of `from` / `guest_id` | The address the guest replied from (a bare address, or the raw `From` header value `Name <a@b.c>`, which is matched on the address alone). It must be that guest's address in the workbook                                  |
| `guest_id`               | one of `from` / `guest_id` | The guest's id (`G001`). If both are given they must agree                                                                                                                                                                  |
| `body`                   | yes                        | The reply text. The schema accepts up to 10,000 characters, but a reply over **2,000** characters is refused (`REPLY_TOO_LONG`), so send only the new text; trim quoted history. Whitespace-only is refused (`EMPTY_REPLY`) |
| `subject`, `received_at` | no                         | `subject` (max 500) is read by the automatic-reply filter (e.g. "Automatic reply:", "Undeliverable:"); `received_at` is informational                                                                                       |
| `headers`                | recommended                | The email's headers as a name-to-value object (at least `Auto-Submitted`, `Precedence`, `Content-Type`, `Return-Path`, `X-Auto-Response-Suppress` when present). Used to recognise automatic messages (section 7d)          |
| `treat_as_human`         | no                         | `true` after a person has checked a held message: it is then processed as an ordinary reply                                                                                                                                 |

The reply is always answered at the guest's address in our workbook, whatever address the automation reports in other fields.

**Success: 200**

```json
{
  "success": true,
  "data": {
    "event_id": "EV-01",
    "guest_id": "G001",
    "duplicate": false,
    "outcome": {
      "ok": true,
      "code": "reply_processed",
      "message": "Aarav Kulkarni confirmed (party of 2)."
    },
    "guest_status": "CONFIRMED",
    "emails": [
      {
        "kind": "acknowledgement",
        "to": "aarav.kulkarni@guest-domain.com",
        "subject": "[EV-01] Thank you: Welcome Dinner",
        "guest_id": "G001",
        "event_id": "EV-01",
        "state": "sent",
        "provider_message_id": "re_...",
        "attempts": 1,
        "last_error": null
      }
    ],
    "email": { "mode": "live", "degraded": false, "reasons": [] }
  }
}
```

`emails[].state` is `sent` (accepted by Resend), `queued` (will be retried), `failed`, `suppressed`, or `simulated` (nothing left this system). A repeated `message_id` returns `200` with `"duplicate": true` and `"emails": []`. This also holds for a reply the RSVP rules refused (the refusal is recorded; the retry returns `duplicate: true` with `outcome.ok: false`). A request refused with `GUEST_NOT_FOUND` / `GUEST_MISMATCH` is not recorded. Automatic replies are answered `200` with an `ignored` object (`kind`, `held`) and no emails; `event_id` must match the live event exactly.

**Errors** (body: `{"success": false, "error": {"code", "message", "details", "request_id"}}`)

| Status | `code`                               | When                                                                                |
| ------ | ------------------------------------ | ----------------------------------------------------------------------------------- |
| 400    | `INVALID_JSON` / `INVALID_PAYLOAD`   | Not JSON, or the payload breaks the table above (`details.issues` lists the fields) |
| 401    | `UNAUTHORIZED`                       | Missing or wrong secret                                                             |
| 404    | `EVENT_NOT_FOUND`                    | No such live event                                                                  |
| 409    | `EVENT_CLOSED`                       | The event has closed. The reply is not applied and nothing is sent                  |
| 400    | `INVALID_LENGTH`                     | A bad `Content-Length` header                                                       |
| 409    | `CONFLICT`                           | The event was busy; retry (safe)                                                    |
| 413    | `PAYLOAD_TOO_LARGE`                  | Body larger than 64 KB                                                              |
| 422    | `GUEST_NOT_FOUND` / `GUEST_MISMATCH` | No guest matches, or `from` is not the address of `guest_id`                        |
| 422    | `REPLY_TOO_LONG` / `EMPTY_REPLY`     | Over 2,000 characters, or only whitespace                                           |
| 429    | `RATE_LIMITED`                       | More than 300 calls a minute from one client                                        |
| 500    | `INTERNAL_ERROR`                     | Unexpected failure; retry with backoff                                              |
| 503    | `NOT_CONFIGURED`                     | `INBOUND_RSVP_SECRET` is not set on the server                                      |
| 503    | `STORE_UNAVAILABLE`                  | Database unavailable; retry after `retry-after` (30 s)                              |

Retrying with the same `message_id` is always safe.

```bash
curl -s -X POST https://<deployment>/api/v1/integrations/inbound-rsvp \
  -H "Authorization: Bearer $INBOUND_RSVP_SECRET" -H "Content-Type: application/json" \
  -d '{"message_id":"<abc@mail>","event_id":"EV-01","from":"guest@their-domain.com","body":"Yes, count me in"}'
```

## 5. What the guest receives

| Situation                                                    | Email                                                                            | Rule                                                                                                                |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Event activated                                              | Invitation to every guest                                                        | Once each                                                                                                           |
| No reply after the event's reminder gap                      | Reminder                                                                         | At most two per guest; none after a reply, decline, opt-out or closure                                              |
| Unclear reply (maybe, conditional, no number for a plus-one) | One clarification                                                                | Existing engine rule; a second unclear reply gets none and counts as not attending                                  |
| Reply that gives the guest a seat                            | One thank-you                                                                    | Integration layer; sent again only if their seat or party size changes. Turn off with `SEND_ACKNOWLEDGEMENTS=false` |
| Reply that does not fit                                      | Waitlist notice (engine), and a notice if later promoted                         | Existing rule                                                                                                       |
| Decline or opt-out                                           | **Nothing**, and anything still queued for that guest is suppressed at send time | Existing rule                                                                                                       |

The host receives the `ESCALATION [Gxxx]` emails and the single `Final headcount` email. The caterer is never an address.

## 6. Operator endpoints (`Authorization: Bearer <LIVE_ADMIN_SECRET>`)

| Call                                                                           | What it does                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/v1/integrations/events` (multipart: `file`, optional `event_index`) | Reads the workbook, creates the event on the server, invites every guest. 409 if the event id already exists. With live sending on, **refuses a workbook that contains placeholder addresses** and sends nothing |
| `GET /api/v1/integrations/events/{eventId}`                                    | The event state plus the delivery log (state, attempts, provider message id for every message)                                                                                                                   |
| `POST /api/v1/integrations/events/{eventId}/tick`                              | One scheduler beat: closes the event when the window has ended, otherwise sends due reminders; then retries queued deliveries. Call it every minute or so                                                        |
| `POST /api/v1/integrations/events/{eventId}/reminders`                         | Reminders only                                                                                                                                                                                                   |
| `POST /api/v1/integrations/events/{eventId}/close`                             | Closes now: escalations and the final headcount go to the host. Closing again sends nothing                                                                                                                      |

## 7. Durable storage on Supabase

Live events must survive across serverless invocations, cold starts, deployments and overlapping requests, so nothing about an event lives in process memory when `LIVE_STORE=supabase`.

### 7.1 Architecture

```
Vercel function (any instance) ──service-role key──> supabase.rpc("bb_live_*") ──> SECURITY DEFINER functions ──> tables in schema bb_live
```

- The two storage ports (`LiveEventStore` in `lib/integrations/event-store.ts`, `DeliveryStore` in `lib/email/types.ts`) are unchanged. `lib/integrations/supabase-store.ts` implements them; the live service, the routes and the engine do not know which store is behind them.
- The server never reads or writes a table directly. It calls fourteen functions, `public.bb_live_*`. They are `SECURITY DEFINER`, pin `search_path`, and may be executed **only by `service_role`**. `anon` and `authenticated` have no privilege on the functions or on any table, and every table has row level security enabled with no policies, so a browser using the public key can reach nothing.
- The service-role key is read in one place (`lib/integrations/runtime.ts`), only on the server, never logged, and never part of an error message.

### 7.2 Tables (schema `bb_live`, not exposed through the Supabase API)

| Table                 | Holds                                                                                                                                                                                                                                                                                     | Constraints that matter                                                                                               |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `events`              | `id uuid`, `event_ref` (for example `EV-01`), name, host email, capacity, reminder gap, RSVP window, `status` (`active`/`closed`), `activated_at`, `window_ends_at`, `closed_at`, `version`, `state jsonb` (the engine's own snapshot: guests' RSVP status, party sizes, message history) | `event_ref` unique; `status = 'closed'` exactly when `closed_at` is set; window after activation                      |
| `guests`              | the roster as imported: `guest_ref`, name, email, VIP, sheet row. Mutable RSVP fields are stored once, inside `events.state`                                                                                                                                                              | unique `(event_id, guest_ref)`; FK to `events` (cascade)                                                              |
| `inbound_messages`    | one row per inbound email: `message_id`, guest, outcome code and message, `processed_at`                                                                                                                                                                                                  | **unique `(event_id, message_id)`**; FK to the guest                                                                  |
| `deliveries`          | the outbox: idempotency `key`, message id, guest, kind, address, subject, body, `state`, `attempts`, `due_at`, `last_error`, `provider_message_id`                                                                                                                                        | **unique `key`** and unique `(event_id, message_id)`; state check; FK to the guest                                    |
| `reminder_history`    | one row per reminder: guest, `round` (1 or 2), message id, `sent_at`                                                                                                                                                                                                                      | **unique `(event_id, guest_ref, round)` and `round` between 1 and 2**: the two-reminder limit is also a database rule |
| `suppressions`        | addresses that must receive no further email: `address_key` (lower-cased), `kind` (complaint, hard_bounce, provider_suppressed, soft_bounce_limit), `until_at` (null = permanent)                                                                                                         | a check ties kind to permanence: only `soft_bounce_limit` expires                                                     |
| `provider_events`     | one row per provider webhook delivery, keyed by the provider's event id (a retry is applied once)                                                                                                                                                                                         | primary key on the provider event id                                                                                  |
| `soft_bounces`        | soft-bounce strikes, counted inside a window                                                                                                                                                                                                                                              | unique `(provider_event_id, address_key)`                                                                             |
| `scheduler_heartbeat` | one row: when the scheduler last called `tick` and what it did                                                                                                                                                                                                                            | single-row check                                                                                                      |
| `audit_log`           | append-only record of event creation, inbound replies, reminders and closure                                                                                                                                                                                                              | a trigger rejects update and delete; stores ids and codes only, never addresses or reply text                         |

All timestamps are `timestamptz` (UTC). The engine's millisecond clock is converted at the boundary.

### 7.3 Concurrency

| Risk                                                            | Guard                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The same inbound message delivered twice, or five times at once | `bb_live_commit_event` is a compare-and-swap on `events.version` inside one transaction that also records the message; the loser re-reads, sees the message, and returns `duplicate: true`. The unique `(event_id, message_id)` index is the backstop. Tested with five simultaneous deliveries: one acknowledgement |
| Two scheduler beats overlapping                                 | Each beat commits through the same compare-and-swap, so reminders are computed from the winner's state; `reminder_history` refuses a duplicate or third round                                                                                                                                                        |
| Two beats closing the event                                     | Closing is one committed change; `events` cannot go from `closed` back to `active` (`EVENT_REOPEN_FORBIDDEN`); one final headcount, one `event_closed` audit row                                                                                                                                                     |
| Two workers sending the same message                            | `bb_live_delivery_put` claims a message only if its stored `attempts` is exactly one behind, so one claim wins; a finished record (sent, simulated, failed, suppressed) can never change again. The provider idempotency key is the second layer                                                                     |
| A crash between "event saved" and "emails queued"               | The next scheduler beat compares the event's outbound messages with the outbox and queues what is missing. A message can be late, never lost                                                                                                                                                                         |
| Cold start, deployment, instance replacement                    | Nothing is held in memory; every invocation reads the database                                                                                                                                                                                                                                                       |

### 7.4 Applying the migration

The migration (ten tables, fourteen `public.bb_live_*` functions) is `db/live/20261201000100_bb_live_integration.sql` (rollback: `...down.sql`). It is a separate track from `db/migrations` and its generator, because those migrations are written for a directly connected restricted role, while this feature uses the service-role key through the API. **It has not been applied anywhere.**

1. Read both files. Rehearse on a disposable project or local PostgreSQL first (`npm run test:integration` does exactly this in-process, with PGlite).
2. Apply the `.sql` file once, in the Supabase SQL editor or with `psql` as the project owner. It is forward-only and not idempotent: it creates the schema and objects.
3. Check: in the SQL editor, `select count(*) from pg_proc where proname like 'bb_live_%';` should return 14, and `select has_function_privilege('anon', 'public.bb_live_get_event(text)', 'execute');` should return `false`.
4. Set `LIVE_STORE=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` on the server (Vercel environment, never in the browser or the repository).

**Rollback.** To switch back, unset `LIVE_STORE` (events then live in memory; existing database rows are untouched). To remove the feature entirely, run the `.down.sql` file. **It deletes every live event, delivery, inbound reply, reminder record and audit row**, so back up first. As a guard it **refuses to run while any live event is still active** (close them first); it drops only the fourteen `public.bb_live_*` functions and the `bb_live` schema, and running it twice is harmless. The integration tests apply it, check the refusal, check that nothing was dropped by the refused run, and re-apply the migration afterwards.

### 7.5 Local development

No Supabase project is needed. `npm run test:unit` runs the adapter against a mock, and `npm run test:integration` runs the migration against PGlite (PostgreSQL running in the test process, no network, no Docker). To run the app locally against the in-memory store leave `LIVE_STORE` unset. To rehearse against a real PostgreSQL, apply the migration to a local database and point a local Supabase stack at it.

### 7.6 Error handling and retries

| Situation                                                  | Behaviour                                                                                                                                                                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Store selected but URL or key missing or malformed         | 503 `STORE_UNAVAILABLE` on every integration route; no fallback to memory                                                                                                                                                |
| Database error or unreachable                              | 503 `STORE_UNAVAILABLE` with `retry-after`; nothing is changed; the same request can be sent again (inbound is idempotent by `message_id`)                                                                               |
| Stale write (another request won)                          | Re-read and retry up to three times, then 409 `CONFLICT`                                                                                                                                                                 |
| Provider rate limit or outage                              | Delivery stays `queued`; retried by the next `tick` after a backoff (30 s doubling to one hour, up to five attempts), with the **same idempotency key** and an incremented `attempts`; then `failed` with the last error |
| Permanent provider error (bad sender, bad key, validation) | `failed` at once; no retry                                                                                                                                                                                               |
| Crash after commit                                         | Reconciled by the next `tick` (section 7.3)                                                                                                                                                                              |

A `tick` drains up to 50 due deliveries; large events are sent over several beats. Call it about once a minute.

## 7a. The dashboard: Live Events

The console has a **Live Events** screen (`/lab/live`, in the sidebar under Operate). It shows, for every live event and for the one you select: status and dates; guests by RSVP status; confirmed headcount against capacity; awaiting replies and silent VIPs; waitlisted parties; deliveries by state (queued, sending, sent, simulated, failed, suppressed) and by kind; the failed deliveries with their last error; reminder activity (guests reminded, first and second round, last sent); and closure (status, final headcount, host escalations, whether the final headcount email was sent). It refreshes itself every 15 seconds while the tab is visible.

How it is protected without a login: the screen asks for the read-only **access code** (`LIVE_VIEW_SECRET`). The code is kept in that browser tab only (session storage), sent as a bearer credential to two read-only server routes, and never stored on the server. The routes (`GET /api/v1/integrations/live/events` and `/live/events/{eventId}`) also accept the operator secret, are rate limited, and return **counts and statuses only: no guest name, address, reply text or message body** (a test checks this). The existing local simulator screens are unchanged and still work without any of this.

## 7b. Readiness report

`GET /api/v1/integrations/readiness` (operator secret) reports, without sending anything or revealing a secret: whether the Resend key, sender, allowlist and mode are set and well-formed; the three secrets (set, 24+ characters, all different); the storage settings; the idempotency design; and what is **not built** (bounce and complaint handling) or **not checked** (the domain showing Verified in the Resend dashboard; a real send). With `?dns=1` it also looks up SPF, DKIM (`resend._domainkey`) and DMARC for the sender's domain in public DNS. Those checks look for the shape of the records; confirm them against the exact records the Resend dashboard shows for your domain.

## 7c. Testing layers

| Layer                         | File                                                                                                                                             | What it proves                                                                                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit, mocks                   | `tests/unit/live-email-integration.test.ts`, `inbound-rsvp-route.test.ts`, `supabase-store.test.ts`, `live-summary.test.ts`, `readiness.test.ts` | provider and store behaviour, routes, authentication, summaries, readiness                                                                                                                                    |
| SQL on a real engine (PGlite) | `tests/integration/live-store-pglite.test.ts`                                                                                                    | the migration, constraints, privileges, compare-and-swap, claims, rollback                                                                                                                                    |
| Rehearsal tooling             | `tests/integration/live-rehearsal.test.ts`                                                                                                       | the rehearsal checks pass on the migration, **fail when it is weakened**, and the command-line gates hold                                                                                                     |
| End to end                    | `tests/integration/live-end-to-end.test.ts`                                                                                                      | workbook, invitations, reply through the automation endpoint, acknowledgement, dashboard counts, reminders, closure and the final delivery log, through the real routes with a mocked Resend and the real SQL |
| Browser                       | `tests/e2e/live.spec.ts`                                                                                                                         | the Live Events screen against mocked responses: prompt, list, summary, refresh, errors, accessibility, phone width                                                                                           |

## 7d. Automatic messages never become RSVPs (and never start a loop)

Before the RSVP rules see an inbound message, `lib/integrations/inbound-filter.ts` classifies it. Out-of-office replies, delivery notices and no-reply systems are **never applied and never answered**, so a vacation responder can never be sent a clarification email.

| Class                        | Signals                                                                                                                                                                                                                                                                                   | What happens                                                                                                                                                                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ignored: automatic reply** | `Auto-Submitted` other than `no`; `Precedence` bulk, junk or auto_reply; `X-Autoreply` or `X-Autorespond`; a subject beginning "Automatic reply", "Auto-reply", "Out of office", "OOO", "Away from the office" or "On leave"; a no-reply or do-not-reply sender                           | `200`, `ignored: {kind: "auto_reply"}`, nothing sent, nothing changed, the message id recorded (a repeat is a duplicate)                                                                                                           |
| **Ignored: delivery notice** | a `multipart/report` delivery-status or disposition report; `X-Failed-Recipients`; an empty `Return-Path`; a `mailer-daemon` or `postmaster` sender; a subject such as "Undeliverable", "Mail delivery failed", "Delivery Status Notification" or "Read:"                                 | the same, with `kind: "bounce"`. Real bounces are handled through the Resend webhook, not here                                                                                                                                     |
| **Held for review**          | wording only: "I am out of the office ... will respond when I return", "This is an automatic reply", "Do not reply to this email", "Your message could not be delivered", or an `X-Auto-Response-Suppress` header, in a **short** message (under 700 characters) **with no RSVP wording** | `200`, `ignored: {kind: "possible_auto_reply", held: true}`, nothing sent, counted as "held for review" on the dashboard. The automation resubmits it with a new `message_id` and `treat_as_human: true` after a person has looked |
| **Reply**                    | everything else, including "I'm out of the office that week, but yes, count me in" (RSVP wording wins over a weak signal)                                                                                                                                                                 | processed normally                                                                                                                                                                                                                 |

Design choice: a **strong** signal discards; **wording alone only holds**, because a wrongly discarded RSVP is as bad as a loop. The held message's text is not stored (privacy); the automation still has the original email. An ignored or held message is recorded with its code (`ignored_auto_reply`, `ignored_delivery_notice`, `held_possible_auto_reply`) and counted on the Live Events screen.

Prevention at the source: every message we send carries `Auto-Submitted: auto-generated` and `X-Auto-Response-Suppress: OOF, AutoReply, RN, NRN`, which compliant auto-responders and Exchange honour by not answering. The engine still allows at most one clarification per guest.

## 7e. Bounces and complaints: suppression policy

Resend sends webhook events to `POST /api/v1/integrations/resend-webhook`. The request is authenticated by Resend's Svix signature over the raw body with `RESEND_WEBHOOK_SECRET`, within a five-minute timestamp window; an unset or malformed secret answers 503. Each webhook delivery has an id (`svix-id`) and is applied **once**, however often Resend retries it.

| Resend event                                                     | Treated as           | Effect                                                                                                             |
| ---------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `email.bounced`, bounce type **Permanent**                       | hard bounce          | the address is suppressed **permanently**                                                                          |
| `email.complained`                                               | complaint            | suppressed **permanently**; the most severe record, never downgraded or lifted                                     |
| `email.suppressed`                                               | provider suppression | suppressed permanently                                                                                             |
| `email.bounced`, **Transient**, **Undetermined** or unclassified | soft bounce          | a strike. **Three strikes inside seven days suppress the address for 72 hours**; the suppression expires by itself |
| `email.delivery_delayed`                                         | note                 | recorded; no strike                                                                                                |
| anything else (delivered, opened, clicked, ...)                  | ignored              | acknowledged with 200 so Resend stops retrying                                                                     |

A suppressed address receives **nothing further, of any kind, from any event, guest or host**: the check happens at **send time**, so a message queued before the bounce is withheld too (state `suppressed`, reason recorded). For a **temporary** suppression the message is not dropped: it stays queued and is sent once, after the suppression expires. A permanent suppression is never made temporary by a later soft bounce. The dashboard shows how many of an event's addresses are suppressed, by kind, and whether the host is unreachable. The audit log records that a suppression was added (the kind only, never the address).

Not built: lifting a permanent suppression (deliberately no endpoint: do it in SQL, as the owner, and never for a complaint), and emailing the host when a guest bounces (the dashboard shows it).

To verify before relying on it: the payload shape (`type`, `data.to`, `data.email_id`, `data.bounce.type`) follows Resend's documentation. Send a Resend test event to a preview deployment and confirm it.

## 7f. Reply-To

Set `REPLY_TO_EMAIL` to the dedicated, monitored address guests' replies should reach. It is added as the Reply-To header on guest mail only (invitations, reminders, clarifications, acknowledgements, waitlist notices), never on the host's escalation and final headcount. A placeholder or malformed value is ignored, and the readiness report flags it. **Leave it unset until the actual address and Mihir's ability to receive mail there are confirmed**: a wrong address silently loses every reply.

## 7g. The scheduler: requirements and alternatives

`POST /api/v1/integrations/tick` is built for an **external scheduler making an authenticated POST about once a minute**.

| Requirement            | Value                                                                                                                                                                         |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Method, authentication | `POST`, `Authorization: Bearer <TICK_ONLY_SECRET>` (no other secret is accepted), empty body                                                                                  |
| Frequency              | every 60 seconds while any event is open (every 5 minutes is the loosest that still closes an event reasonably on time)                                                       |
| Timeout                | at least 30 seconds (the call stops starting sends after `TICK_BUDGET_MS`, default 8 seconds)                                                                                 |
| Retries                | not needed: every step is idempotent, and the next beat repairs a failed one                                                                                                  |
| Overlap                | safe: beats can run at the same time without duplicating anything                                                                                                             |
| Alerting               | the Live Events screen warns when no beat has arrived for 3 minutes while an event is active; the beat's result carries `truncated: true` when work was left for the next one |

Each beat closes events whose window has ended, sends due reminders, queues any message missing a delivery record, and sends what is queued, over every active event and every event closed in the last 7 days (their final emails may still be queued). Throughput is bounded by the provider's rate limit (Resend's default is about 2 requests per second) and the time budget: roughly 15 to 20 emails per beat with the defaults, so a few hundred guests are invited over several beats. Raise `TICK_BUDGET_MS` where the platform allows a longer function; sending in batches is the next optimisation.

| Scheduler option                     | Notes                                                                                                                                                                                         |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Mihir's automation**               | simplest if it can send a POST with a header once a minute                                                                                                                                    |
| **Supabase `pg_cron` with `pg_net`** | runs inside the project already in use: a job that calls `net.http_post` with the bearer header every minute. The secret would live in the database, so use Supabase's vault. Not tested here |
| **Vercel Cron**                      | sends **GET** requests with its own `CRON_SECRET`, and the Hobby plan limits cron to daily runs (confirm for your plan). It would need a small GET adapter that is not built                  |
| **GitHub Actions `schedule`**        | minimum 5 minutes and often delayed: acceptable only as a backstop                                                                                                                            |
| **An external cron service**         | works if it can send POST with a header; the secret then lives with a third party                                                                                                             |

## 7h. Operating it

Procedures for before an event, the day itself, incidents and rollback are in `PRODUCTION-RUNBOOK.md`.

## 8. Safety properties (each covered by a test)

- Simulated by default; never sends in unit tests, E2E tests or the build; the tests stub `fetch` to throw and fail if it is called.
- Live needs mode, key, sender and allowlist together; otherwise it falls back and says why.
- Placeholder recipients (`example.com` and friends, `.invalid`, `.test`, `localhost`, malformed) are refused before any request.
- Invitations, thank-yous and reminders use a stable idempotency key per message, so retries and crashes cannot send twice.
- Opt-outs and declines suppress queued messages at send time.
- The inbound secret is compared in constant time; an unset or short secret answers 503, not "open".
- Request bodies are size-limited; errors never contain the secret, the key, or the guest's reply text.

## 9. What is still needed from Mihir and from you

From Mihir:

1. **How the replies reach us**: will his automation call `inbound-rsvp` for each email, and can it supply the original email's `Message-ID` as `message_id`?
2. **How the event id is determined**: our subjects start with `[EV-01]`; will he read it from the thread subject, or does he hold a mapping?
3. Whether the automation also sends **bounces and out-of-office replies** (those should not be sent, or we should add handling).
4. The **sending identity** he expects guests to reply to (the `RESEND_FROM_EMAIL` domain must be one that his inbox automation receives mail for, otherwise replies never reach him).
5. Who **calls `tick`** (his automation, a scheduler, or us).

From you:

1. A Resend account, a **verified sending domain** (SPF, DKIM, DMARC records), the API key, and written permission to send to real guests.
2. Apply the migration (section 7.4) to the Supabase project, and set `LIVE_STORE`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` on the server.
3. Whether the dashboard should show live events (a design change not made here).
4. Confirmation that the **thank-you email** is wanted (the original brief lists no guest email beyond invitation, reminder, clarification and waitlist).

Suggested rollout: sandbox sends to your own addresses with `EMAIL_ALLOWLIST` set, check headers and spam placement, then one real test event, then widen to `*`.
