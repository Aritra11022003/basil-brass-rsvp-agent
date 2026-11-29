# Production architecture (proposal)

Status: **design only.** Nothing here is implemented, applied or connected. No SQL was executed and no database was contacted to produce it. `proposed-schema.sql` parses under libpg-query (29 statements, grammar only); its semantics, privileges and RLS are unreviewed against a live server.
The existing M2 `bb` schema (workspaces, events, guests with three provisional status columns) was built for a capability-token demo model and **is not assumed reusable**: it has no messages, interpretations, status history, deliveries, jobs or host-action audit.

## 1. Principles

1. The pure engine in `lib/rsvp` stays the single source of business rules. Persistence wraps it; it never re-implements it.
2. Every external effect (database, email, AI, clock) sits behind an adapter with a labelled sandbox implementation.
3. The AI proposes, code decides: provider output is schema-validated, evidence must quote the message verbatim, thresholds are applied in code, and seats are allocated only by deterministic rules.
4. State changes are transactions on one event, serialised by a row lock plus a version check, so replays and concurrent replies cannot corrupt headcount.
5. Nothing is reported as sent, delivered or persisted unless the provider or database confirmed it.

## 2. Components

```mermaid
flowchart LR
  subgraph Edge["Vercel (Next.js)"]
    UI["Host UI"] --> API["Route handlers: validate, authorise, call service"]
    WH["Inbound email webhook"] --> API
    CRON["Scheduled invocation (Vercel Cron)"] --> JOBS["/api/internal/jobs/run (secret-checked)"]
  end
  API --> SVC["Event service: load event, apply lib/rsvp, persist in one transaction"]
  JOBS --> SVC
  SVC --> CORE["lib/rsvp (pure)"]
  SVC --> REPO["Repository interface"]
  REPO --> PG[("Postgres: bb2 schema, RLS, least-privilege role")]
  SVC --> MAIL["Email adapter: sandbox | provider"]
  SVC --> AI["Interpretation adapter: Gemini | deterministic fallback"]
  MAIL --> EXT1["Email provider (blocked: B-3)"]
  AI --> EXT2["Gemini (blocked: B-4)"]
```

## 3. Data flows

### 3.1 Guest reply (inbound)

```mermaid
sequenceDiagram
  participant G as Guest mailbox
  participant P as Email provider webhook
  participant A as API route
  participant S as Event service
  participant D as Postgres
  G->>P: reply email
  P->>A: POST signed webhook
  A->>A: verify signature, size limit, dedupe by provider_message_id
  A->>S: handleReply(event, sender, body)
  S->>D: BEGIN; SELECT event FOR UPDATE; load guest by sender
  S->>S: sender must equal the guest's invited address, else rejected_reply
  S->>S: interpret (Gemini or fallback), validate, apply thresholds, engine.reply
  S->>D: insert messages, interpretations, status_history; update guests, version+1; enqueue outbound emails and jobs
  S->>D: COMMIT
  A-->>P: 200 (idempotent on replay)
```

### 3.2 Window closure and VIP escalation (no browser involved)

```mermaid
sequenceDiagram
  participant C as Scheduler tick (every minute)
  participant J as Job runner
  participant D as Postgres
  participant S as Event service
  C->>J: invoke with shared secret
  J->>D: SELECT jobs WHERE state=pending AND run_at<=now() FOR UPDATE SKIP LOCKED LIMIT n
  J->>S: close_window(event) with the server clock
  S->>D: BEGIN; lock event; if lifecycle already closed then no-op
  S->>S: engine.close: allocate, waitlist, escalate silent VIPs, build report
  S->>D: write final_reports, status_history, messages (Final headcount, ESCALATION), lifecycle=closed; COMMIT
  S->>D: enqueue send_email jobs (host and guests)
```

Reminders use the same loop (`send_reminders`, at most 2 per guest, never to opted-out guests, none after close). The clock is the server's `now()`; the browser's simulated clock offset exists only in the demo.

### 3.3 Outbound email and retries

```mermaid
flowchart LR
  M["messages row (outbound) + email_deliveries(state=queued)"] --> W["worker claims due row"]
  W -->|"suppressed address"| X["state=suppressed"]
  W --> P["provider send (idempotency key = message id)"]
  P -->|"accepted"| Sent["state=sent, provider_message_id stored"]
  P -->|"transient error"| R["attempts+1, next_attempt_at = backoff with jitter; after N attempts state=failed + host-visible alert"]
  Sent -->|"webhook"| Del["delivered | bounced (suppression added) | complaint"]
```

## 4. Security model

| Concern                | Control                                                                                                                                                                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tenancy                | Every tenant row carries `workspace_id`; composite foreign keys stop cross-workspace references; RLS keyed on a per-transaction `app.workspace_id` that only the server sets.                                                                                        |
| Database access        | Browser never talks to the database. Supabase Data API stays disabled. The application role is non-owner, no `BYPASSRLS`, no DDL, no service-role key in the app. Migrations run by a separate owner credential from a gated tool.                                   |
| Authentication (B-1)   | Undecided. Option A: keep "no login" and use unguessable capability tokens (hash stored, expiry, rotation). Option B: hosted auth provider with `memberships` roles owner/manager/viewer. Authorisation is always checked server-side against the event's workspace. |
| Sender identity        | An inbound reply counts only if the sender address equals the invited guest's address (already enforced in the engine). Production adds provider signature verification and SPF/DKIM/DMARC alignment results from the provider.                                      |
| Replay and idempotency | Inbound dedupe by `provider_message_id`; outbound by idempotency key; closure and jobs idempotent via `dedupe_key` and lifecycle check; per-event row lock plus `version`.                                                                                           |
| Untrusted input        | Zod schemas at every boundary, body and upload size limits (declared length enforced), zip-bomb guard before parsing workbooks, CSV formula escaping, rendering only through React (no raw HTML).                                                                    |
| AI misuse              | Output is data, never instructions. Prompt includes the guest message as quoted data. Schema validation, verbatim evidence, thresholds in code, AI cannot allocate seats, send mail or change capacity. Raw model output stored for audit.                           |
| Secrets                | Server-only environment variables, never `NEXT_PUBLIC_*`, bundle scan in CI, no secrets in logs or error bodies.                                                                                                                                                     |
| Abuse                  | Shared rate limiter in the database or a managed store (the current in-memory limiter is per instance and not sufficient at scale); per-workspace quotas on guests, events, emails per day.                                                                          |
| Audit and monitoring   | `audit_log` append-only for the application role; host actions, job runs and provider callbacks recorded; structured logs without guest PII; health endpoint; alerts on failed deliveries and stuck jobs.                                                            |
| Backup and recovery    | Provider point-in-time recovery, restore drill documented and exercised before launch, `final_reports` hashed so tampering is detectable. Retention policy and guest data deletion path to be decided with the owner.                                                |

## 5. Migration plan (nothing below has been run)

| Step | Action                                                                                                                                                                                      | Needs                                                  |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 0    | Resolve B-1 (auth model). Decide retention and the numeric limits.                                                                                                                          | Owner decision                                         |
| 1    | Turn `proposed-schema.sql` into reviewed, atomic, forward-only migrations in `db/migrations/` with the existing generator, validator and independent review.                                | Offline work; no approval                              |
| 2    | Add the repository interface and an in-memory adapter; run the whole evaluation suite against it. Property tests that the DB adapter and in-memory adapter agree.                           | Offline work; no approval                              |
| 3    | Read-only `diagnostic`, then whole-chain `rehearse` (everything rolled back) on a throwaway or branch database.                                                                             | **B-2: owner credential and the printed confirmation** |
| 4    | Apply to a staging database. Run integration tests: RLS isolation (two workspaces), concurrency (parallel replies), idempotent replay, closure crash-safety.                                | **B-2**                                                |
| 5    | Email adapter in sandbox mode, then provider with an allowlist of test recipients.                                                                                                          | **B-3**                                                |
| 6    | Scheduler enabled on staging; kill-and-resume drills.                                                                                                                                       | After 4                                                |
| 7    | Production apply with a backup taken first. Rollback is forward-fix plus restore; migrations are not reversible. Dual-run: the browser-only demo remains available until parity tests pass. | **B-2, release approval**                              |
| 8    | Import path from existing browser state: a host exports the event JSON (validated by `parseEventState`) and imports it server-side.                                                         | After 4                                                |

## 6. What does not exist today

Server persistence, accounts, workspaces, real email, live Gemini calls, a server scheduler, delivery tracking, host audit and monitoring. The live product is a labelled simulation whose state lives in the visitor's browser.
