# Phase 3 architecture

Target: durable, multi-device RSVP with the same deterministic engine, server-side jobs, optional live email and AI, and **no login**. Phase 2 behaviour is preserved by the repository abstraction: the browser adapter stays as a fallback and as the offline path.

## 1. Principles carried forward

1. `lib/rsvp` stays the single source of business rules. Persistence, scheduling, email and AI wrap it; none re-implements it.
2. The AI proposes, code decides. Interpretation output is validated, evidence must quote the message, thresholds are applied in code, and the model has no field that can express a seat, a capacity or an email.
3. Every external effect (database, email, AI, clock) sits behind an interface with a labelled simulated implementation that is the default.
4. A state change is one transaction on one event, serialised by a row lock and an expected-version check, so concurrent replies and duplicate jobs cannot corrupt headcount.
5. Nothing is reported as sent, delivered or stored unless the provider or database confirmed it.

## 2. Components

```mermaid
flowchart LR
  subgraph Browser
    UI["Console /lab/*"] --> Store["StoreProvider"]
  end
  subgraph Vercel["Vercel (server)"]
    API["Route handlers: validate, authorise by host key, rate limit"]
    TICK["/api/internal/tick (WORKER_SECRET)"]
    HOOK["/api/webhooks/email (signature verified)"]
    SVC["EventService + engine"]
    OUT["Email outbox worker"]
    AI["Interpretation: Gemini adapter with retry and breaker, deterministic fallback"]
  end
  subgraph Data["Postgres (bb schema, RLS)"]
    FN["definer write functions"]
    TBL[("events, guests, messages, interpretations, history, deliveries, jobs, audit")]
  end
  Store -->|"fetch"| API
  API --> SVC
  TICK --> SVC
  SVC --> AI
  SVC --> FN --> TBL
  OUT --> TBL
  OUT -->|"simulated by default"| MAIL["Email provider (B-3)"]
  MAIL -->|"bounce, complaint"| HOOK --> TBL
  CRON["Free scheduled trigger"] --> TICK
```

The browser never receives a database credential. It talks to route handlers with a host key (section 4); handlers use `bb_app` through the pooler and only call definer functions for writes.

## 3. Persistence design

**Aggregate.** An event with its guests, messages, interpretations, status history, deliveries, jobs and final report. The pure engine consumes and returns an `EventState`; the Postgres repository loads the aggregate, calls the engine, and persists the **difference** (changed guests, new messages) in one call to `bb.apply_event_transition`, passing the expected version. A stale version raises `BB_VERSION_CONFLICT`; the service reloads and re-applies (replies are idempotent by sender and content, so a retry converges).

**Determinism of headcount and waitlist.** Allocation is not stored as authority. It is recomputed from guest state (status, confirmation order, plus-ones, VIP) by `allocate()`, exactly as today, so any reader computes the same seats. `confirmed_seq` and `message_seq` are persisted so ordering survives restarts. Closure freezes `final_reports` with a SHA-256 so tampering is detectable.

**Audit.** The existing M2 `bb.audit_log` (structured columns only, registry-governed actions, no free text or IP) records activations, replies, closures, sends and job runs. Message bodies live in `bb.messages` (needed for the evidence trail); audit rows never contain them.

**Tenant isolation.** Every table carries `workspace_id`, composite foreign keys stop cross-workspace references, and RLS keys on `bb.current_workspace_id()`, set per transaction from the resolved host key. As the M2 security model already states, RLS reduces accidental cross-workspace access; it is not proof against arbitrary SQL as the application role, which is why `bb_app` has no write privilege and no dynamic SQL path.

**Least privilege.** `bb_app`: `USAGE` on schema, `SELECT` through RLS on read tables, `EXECUTE` on exactly the listed definer functions. No DML, no DDL, no access to workspaces, config or the migration ledger. Migrations run under a separate owner credential through the gated apply tool. The service-role key and the Data API stay unused and disabled.

**Reuse of M2.** Phase 1 said the M2 schema was not assumed reusable; for the data tables that remains true (they are additive migrations), but the workspace, token, RLS, role and provisioning design is a capability-token model that matches the no-login decision, so Phase 3 extends it rather than replacing it. The earlier `bb2` draft with accounts and memberships is superseded unless D1 chooses accounts.

## 4. Multi-host identity: options and trade-offs (decision D1, nothing implemented)

|                        | (a) Capability links (recommended)                                                                                                                                                                                                                                                                                              | (b) Accounts (magic link or password)                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Meets "no login"       | Yes                                                                                                                                                                                                                                                                                                                             | No: introduces sign-up                                       |
| How it works           | Creating an event returns a random 256-bit host key once, shown in a link. The server stores only its hash (M2 already does this for workspaces). The key travels in the URL fragment and is kept in browser storage; anyone with the link is the host. A separate read-only guest-facing key is not needed (guests only email) | Hosts sign in; events belong to a user; co-hosts are invited |
| Recovery               | None by design. Lose the link, lose access. Mitigations: show the link prominently, offer "email me this link" (needs B-3), allow exporting event JSON                                                                                                                                                                          | Standard password reset or magic link                        |
| Sharing with a co-host | Share the link (also shares full control)                                                                                                                                                                                                                                                                                       | Fine-grained roles                                           |
| Abuse                  | Key guessing is infeasible; link leakage equals takeover; rate limits and per-workspace quotas needed                                                                                                                                                                                                                           | Account takeover and spam sign-ups need their own defences   |
| Compliance and privacy | Less personal data held (no accounts)                                                                                                                                                                                                                                                                                           | Needs account data, deletion and breach processes            |
| Effort                 | Lowest; extends M2                                                                                                                                                                                                                                                                                                              | Highest; adds an identity provider                           |

Recommendation: (a) now, with the schema left account-ready (a nullable `owner_id`) so (b) can be added later without rewriting events. **Do not** implement either until you decide.

## 5. Interpretation (Gemini) path

`processReply` calls `interpretMessage`. With a key: one request (system instruction, message as quoted data, JSON schema, temperature 0), retry only transient failures (timeout, network, 408, 429, 5xx) with exponential backoff and jitter inside a 14-second budget, then fall back. A circuit breaker pauses Gemini after repeated outages. Every outcome is validated by `parseInterpretation`; invalid output is never retried (it is a model problem) and never trusted. See `phase3/GEMINI-DESIGN.md`.

## 6. Email path

Engine messages become `DeliveryRecord`s keyed `${eventId}:${messageId}`; `processDue` sends them through the provider with that key as the provider idempotency key; opt-outs are checked at send time; transient failures retry with backoff up to five attempts; webhooks update bounce and complaint suppression. Simulated stays the default. See `phase3/EMAIL-DESIGN.md`.

## 7. Scheduler path

Activation plans a reminder job and a closure job with stable keys; the runner claims due jobs with leases, runs the idempotent handlers, schedules each later reminder relative to when the previous one ran, and writes an audit entry per step. The trigger is a protected endpoint called by a free scheduler, with lazy catch-up whenever a host opens an event. See `phase3/SCHEDULER-DESIGN.md`.

## 8. Migration and rollback (summary; detail in `phase3/DATABASE-PLAN.md` and `phase3/TESTING-AND-ROLLBACK.md`)

Additive migrations only (new columns with defaults, new tables); no existing data is rewritten. Each migration is atomic and ledgered. Rollback is forward-fix plus restore, never destructive down-migrations, and the application keeps the browser adapter so a database outage degrades to the Phase 2 experience rather than an outage.
