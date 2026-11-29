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

## Earlier phases

See `docs/submission/EXECUTION-LOG.md`.
