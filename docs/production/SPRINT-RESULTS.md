# Final submission sprint: results (29 November 2026)

Base: `3138d9f` (deployed). The production section below describes the deployed site before this release; the release verification is recorded in `docs/submission/LIVE-VERIFICATION.md`.

## Defect found and fixed

| Defect                                                                                                                                                                                                                                                                                                                                   | Evidence                                                    | Fix                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **"Yes, bringing 2 guests." was read as a party of 1** (the plus-ones were silently lost). Also "bring two friends" / "bringing three colleagues" without "my" or "our". Found by running a hand-built scenario through the engine, not by the existing tests. Reproduced on the **deployed** site: `Aarav Menon confirmed (party of 1)` | probe run; live call to `/api/v1/engine/reply` on `3138d9f` | New phrase pattern in `lib/rsvp/fallback.ts`; conflicting counts in one message still resolve to "unclear, ask once" rather than a guess; regression tests added (`rsvp-fallback.test.ts`) |
| `remaining-seats` test id was attached to the capacity figure (mislabelled)                                                                                                                                                                                                                                                              | code review                                                 | Venue capacity and remaining seats now have separate test ids                                                                                                                              |
| Choosing a demo reply while the previous send was finishing could be cleared by the previous send                                                                                                                                                                                                                                        | e2e demo run                                                | The box is cleared only if it still holds what was sent                                                                                                                                    |

No other assignment-breaking defect was found: allocation, VIP-first, indivisible parties, waitlist notices, opt-outs, clarification limits, final email format, CSV and idempotency all behaved as the brief says in the new scenario run.

## What was added (local)

- `lib/rsvp/demo-scenario.ts`: synthetic 20-guest roster (3 VIPs, capacity 14) and a 17-reply script. It contains no expected results.
- `buildDemoWorkbook()` and `GET /api/v1/workbook/sample?scenario=assignment-demo`; a download link on Create event; a **Demo script** panel in the RSVP inbox (only for the demo event).
- `tests/evaluation/eval-demo-scenario.test.ts` (12 tests through the real engine) and `tests/e2e/demo.spec.ts` (the whole demonstration through the browser: upload, activate, 17 replies, closure, report lines, CSV, escalation email).
- Documents: `ASSIGNMENT-COVERAGE-MATRIX.md`, `FINAL-SUBMISSION-CHECKLIST.md`, `FINAL-DEMO-SCRIPT.md`, rewritten `README.md`.

## What the demonstration produces (computed by the engine)

Capacity 14 exhausted exactly: 8 confirmed parties, headcount 14; two waitlisted parties (G006 confirmed late after a clarification; G014, a party of two that did not fit the one remaining seat); VIPs G011 and G018 seated although they replied last; silent VIP G003 escalated once (`[EV-01] ESCALATION [G003]`); G007 (still unclear) and G008 (conditional, never answered) counted as not attending; G009 opted out; G004 and G015 declined; five guests never replied; dietary counts: vegetarian 1, gluten-free 1, vegan 1, allergy nut 1. Screenshots: `docs/submission/screenshots/final-demo/`.

## Regression (release content, exact)

| Check                                                                                        | Result                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| format / lint / typecheck                                                                    | pass / exit 0 / pass                                                                                                                                                               |
| unit                                                                                         | 493 passed, 2 skipped, 0 failed (24 files)                                                                                                                                         |
| ZIP adversarial                                                                              | 25 passed                                                                                                                                                                          |
| official workbooks (examiner's 1-guest and 500-guest templates, `OFFICIAL_WORKBOOK_DIR` set) | 15 passed                                                                                                                                                                          |
| evaluation                                                                                   | 264 passed (6 files, including the 12-test demo scenario)                                                                                                                          |
| active end-to-end                                                                            | 37 passed, 0 failed (smoke, root, lab, workspace, demo; axe-core on every page, responsive overflow, CSP, no-login, legacy redirects)                                              |
| retired                                                                                      | 28 tests of `tests/e2e/dashboard.spec.ts` (retired M1 demo; not run, not counted as passed; file unchanged)                                                                        |
| `db:check` / SQL grammar                                                                     | pass / 387 parsed, 0 failed (33 opaque PL/pgSQL units unverified)                                                                                                                  |
| production build; sentinel scan; client-boundary check                                       | pass; clean (54 files); clean                                                                                                                                                      |
| `npm audit --omit=dev`                                                                       | 2 moderate (the known `uuid` advisory via `exceljs`, triaged in SECURITY-REVIEW.md as not reachable; a tested remediation exists locally and is held back for a separate approval) |
| integration tests                                                                            | not run (they need a database; not used by this submission)                                                                                                                        |

## Production verification of the deployed site (`3138d9f`), read-only, synthetic data

- Health: `status: ok`, `commit: 3138d9f`. Routes: `/` redirects to `/lab`; legacy `/dashboard`, `/events`, `/guests` redirect to `/lab`; console pages 200; old evaluator routes 404.
- Application API checks: 24 of 24 passed (workbook parse and activate; corrupt and understated-size ZIP refused; forged state; invalid senders; valid reply; replay; reminders; closure with report; idempotent closure; late reply; unknown action; malformed JSON).
- Browser checks: 13 of 13 passed (routes, no login, legacy redirects, navigation, phone drawer, empty state, health, CSP, axe-core on every page) and a complete scripted workflow on the live site from event creation to the final report with CSV downloads: 0 console errors. Screenshots: `docs/submission/screenshots/production-check/`.
- **Not on production yet:** the plus-one fix, the demo workbook link and the Demo script panel (they need your release approval).

## Not done, and why

Real email, live Gemini, database persistence, authentication, a server scheduler: out of scope by your instruction and unchanged. The video is yours to record.
