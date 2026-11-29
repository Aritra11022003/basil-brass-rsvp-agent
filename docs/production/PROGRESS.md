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

## 29 November 2026, Production Readiness Phase 1 (local, uncommitted)

- Security review of the evaluator routes: fixed a zip-bomb exposure and a body-size bypass; tested ReDoS, forged state, sender near-misses, replay, error leakage (SECURITY-REVIEW.md).
- `/lab` restructured into an eight-step workflow with a needs-attention queue and a capacity/waitlist/VIP/dietary panel, all derived from real state; axe-core clean in three states (PHASE1-RESULTS.md).
- Production architecture proposal, data-flow diagrams, security model, migration plan and a draft v2 schema (`design/`). Not applied, not executed.
- Full check battery recorded in PHASE1-RESULTS.md. Not committed, not deployed.

## Earlier phases

See `docs/submission/EXECUTION-LOG.md`.
