# Completion checklist

Legend: [x] done and verified by a check that ran, [~] done but not verified against a database, a live service or a deployment, [ ] not done.

## Examination build

- [x] Workbook upload and validation (1, 5, 50, 500 guests, official templates, every error case)
- [x] Event activation, simulated invitations, simulated inbox with arbitrary replies, history, reset
- [x] Provider-independent interpretation with strict validation, thresholds, evidence, deterministic fallback labelled as such
- [~] Gemini adapter (implemented and tested with a mocked transport; never run live, no key)
- [x] Deterministic rules (transitions, one clarification, opt-out suppression, reminders, VIP escalation, party size)
- [x] Capacity and waitlist allocation with reasons; never exceeds capacity
- [x] Final report on screen and CSV; idempotent closure
- [x] Exception handling for all listed cases; page usable after failures
- [x] Public experience: no login, no API-key form, no real email, no preloaded-data dependency
- [x] Evaluation harness (`npm run eval`, 241 tests)
- [~] Demo persistence in the browser (documented as not Supabase)
- [ ] Real email delivery (deliberately not built)
- [ ] Supabase-backed persistence for the evaluator (not built; M2 layer never run)
- [ ] Background scheduler (time is simulated)
- [x] Deployment: published and live-tested (28 of 28 live checks), see `LIVE-VERIFICATION.md`

## Verification

- [x] Format, lint, typecheck, build, unit (372 passed, 2 optional skipped), evaluation (241 passed), E2E (42 passed, 0 failed), SQL grammar (0 failures), db:check, bundle scan, secret scan
- [ ] Integration tests against a database: **0 passed, 33 skipped, 5 todo** (no database)
- [ ] Live Gemini: not run (no key configured)

## Safety boundaries kept

- [x] No database connection or SQL execution, no apply-tool execute run, no `.env.local`, no service-role key, no Data API, no real email, no deployment,
      no commit, push, merge or rebase. M0/M1 files unchanged except the two user-authorised exceptions: `next.config.ts` (root redirect to `/lab`) and `tests/e2e/smoke.spec.ts` (new root expectation), both recorded in ADR 0004. `postgres@4.1.1` preserved. Existing changes preserved

## Completion estimate and calculation

12 milestones (M0 to M11) weighted equally, each scored by the share that works and is verified offline:
M0 1.0, M1 1.0, M2 0.7 (reviewed, never run), M3 0.9, M4 0.6 (in-browser only), M5 0.5 (fallback works, Gemini unverified), M6 0.9, M7 0.2 (simulated only),
M8 0.5 (simulated clock, no scheduler), M9 0.9, M10 0.7, M11 0.8 (published, deployed and live-tested; demo video outstanding).
Sum 8.7 of 12 = **about 72%**. The weights are a judgement. The grading rubric itself was not available to me, so this is not a predicted score.
