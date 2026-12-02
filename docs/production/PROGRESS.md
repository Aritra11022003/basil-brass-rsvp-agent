# Progress log

## 29 November 2026

- Read the original assignment PDF and the lectures; established the baseline (PROJECT-BASELINE.md).
- Found 10 discrepancies between the written assignment and the build (subjects without event id, acknowledgement emails to declined guests, no waitlist notices, unclear replies left unresolved,
  VIP escalation in the wrong cases and format, no `Final headcount` email, no dietary counts, manual closure).
- Fixed them in `lib/rsvp` with brief-based tests (`tests/evaluation/eval-brief-conformance.test.ts`); corrected three older tests that had encoded my own earlier assumptions; fixed a plus-one parsing flaw
  ("one of us is vegetarian") the new tests exposed.
- UI: automatic closure when the RSVP window passes, subjects shown in the history, the host's Final headcount email and dietary counts shown in the report, CSV gained a `headcount_status` column.
- New stateless HTTP engine API (`/api/v1/engine/*`) so a script can drive the whole workflow over HTTP (the L7 evaluation approach), with tests.
- Not started: persistence, real email, scheduler, authentication, redesign (blocked or dependent; see BLOCKERS.md).

## 29 November 2026, Phase 3 (local, uncommitted): production-readiness design and first credential-free increments

- Roadmap, architecture, security review, database plan with a v3 migration proposal (parses offline, guarded by tests, not applied), Gemini, email and scheduler designs, cost assessment, testing and rollback strategy (`PHASE3-*.md`, `phase3/`).
- Implemented with no external dependency: Gemini retry, budget and circuit breaker; email provider layer and delivery outbox (simulated default, Resend adapter tested with fake fetch only); server-side scheduler core; webhook and worker-secret verification; uuid advisory fixed (audit 0).
- Nothing connected, sent, called or deployed. See `PHASE3-ROADMAP.md` for approvals needed.

## 29 November 2026, Phase 2: console redesign and engineering (local, uncommitted)

- Request-size enforcement reworked from "411 without Content-Length" to bounded streaming (413 from the application's own code at the limit; small chunked bodies accepted). Tests added for chunked, missing, understated and oversized bodies and malformed requests.
- `docs/submission/LIVE-VERIFICATION.md` now records the exact `ee59a54` release evidence, separating application-level checks from platform-level observations.
- New dark SaaS console under `/lab/*` (Overview, Events, Event workspace, Guests, RSVP Inbox, Live Activity with trace waterfall, Waitlist, Reports, Evaluations, Settings), built from reusable components. The old single-page evaluator was removed; all behaviour moved into the console and its tests were rewritten.
- `lib/service`: `EventRepository` interface, in-memory, browser-storage and resilient adapters, and an `EventService` that records an activity trace for every operation. Prepared for a future persistent adapter; no database was touched.
- CSP and security headers (`proxy.ts`), `GET /api/v1/health`, npm audit triage with test evidence, client-boundary check script, remaining API risks documented.
- Evaluation workspace: eight built-in cases (all run the real engine and pass), custom cases, baselines, regression comparison, sandbox labelling.
- Full results: `PHASE2-RESULTS.md`. Nothing committed or deployed.

## 29 November 2026, Production Readiness Phase 1 (local, uncommitted)

- Security review of the evaluator routes: fixed a zip-bomb exposure and a body-size bypass; tested ReDoS, forged state, sender near-misses, replay, error leakage (SECURITY-REVIEW.md).
- `/lab` restructured into an eight-step workflow with a needs-attention queue and a capacity/waitlist/VIP/dietary panel, all derived from real state; axe-core clean in three states (PHASE1-RESULTS.md).
- Production architecture proposal, data-flow diagrams, security model, migration plan and a draft v2 schema (`design/`). Not applied, not executed.
- Full check battery recorded in PHASE1-RESULTS.md. Not committed, not deployed.

## Earlier phases

See `docs/submission/EXECUTION-LOG.md`.
