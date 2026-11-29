# Test results

> **Retired tests.** `tests/e2e/dashboard.spec.ts` (28 tests of the retired M1 demo) is excluded from the active run since Phase 2; see `docs/production/RETIRED-TESTS.md`.
>
> **Later results.** The numbers in this file describe the earlier release `799c7fe`. Counts for later work are in `docs/production/PHASE1-RESULTS.md` (release `ee59a54`) and `docs/production/PHASE2-RESULTS.md` (local, unreleased).

Every number below was copied from the output of the command run on the final working tree (28 November 2026). Passed, failed, skipped and todo
tests are reported separately. **Skipped and todo tests are not passes.**

| Check                                                | Command                    | Passed  | Failed | Skipped                                                            | Todo  |
| ---------------------------------------------------- | -------------------------- | ------- | ------ | ------------------------------------------------------------------ | ----- |
| Unit tests                                           | `npm run test:unit`        | **378** | 0      | 2 (optional official-workbook tests, need `OFFICIAL_WORKBOOK_DIR`) | 0     |
| Evaluation suite                                     | `npm run eval`             | **252** | 0      | 0                                                                  | 0     |
| End-to-end (Chromium, production build, no database) | `npm run test:e2e`         | **42**  | 0      | 0                                                                  | 0     |
| Integration tests (need a database)                  | `npm run test:integration` | **0**   | 0      | **33**                                                             | **5** |

The 43 end-to-end tests are: 32 interface tests (`dashboard.spec.ts` 31 plus `smoke.spec.ts` 1), 7 evaluator-journey tests (`lab.spec.ts`) and 4 root and
routing tests (`root.spec.ts`). The 2 skipped unit tests were run separately with `OFFICIAL_WORKBOOK_DIR=/Users/<user>/Downloads` and passed (the 1-guest and
500-guest official template workbooks parse; the 500-guest file offers 500 events). The integration tests exit 0 because nothing failed, not because anything was tested.

| Other check                                   | Command                                                                                       | Result                                                                                                                                                                                                                      |
| --------------------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Formatting                                    | `npm run format:check`                                                                        | Pass                                                                                                                                                                                                                        |
| Lint                                          | `npm run lint`                                                                                | Pass                                                                                                                                                                                                                        |
| TypeScript                                    | `npm run typecheck`                                                                           | Pass                                                                                                                                                                                                                        |
| Production build                              | `npm run build`                                                                               | Pass                                                                                                                                                                                                                        |
| Generated SQL artifacts vs sources            | `npm run db:check`                                                                            | Pass (17 artifacts, no drift)                                                                                                                                                                                               |
| PostgreSQL 17 grammar                         | `npm run db:validate-sql`                                                                     | Pass: 420 units discovered, 387 parsed, 0 failed, 33 PL/pgSQL units opaque (unverified), 0 extraction problems                                                                                                              |
| Client-bundle scan                            | `npm run security:scan-bundle`                                                                | Pass: sentinel not found in 41 client files (negative control exits 1). `exceljs` and `libpg-query` appear in 0 client files                                                                                                |
| Secret pattern scan                           | grep for API keys, JWTs, database URLs with passwords, service-role assignments, private keys | 244 files, one match: a deliberately fake key used as a leak canary in `tests/evaluation/eval-gemini-adapter.test.ts`. No real secret. No `.env.local` exists                                                               |
| Frozen M0/M1 integrity                        | `git diff b57151c` over all M0/M1 paths                                                       | Only the two authorised exceptions differ: `next.config.ts` (2 insertions, 1 deletion) and `tests/e2e/smoke.spec.ts` (3 insertions, 3 deletions). See ADR 0004                                                              |
| Root redirect and direct `/lab`               | `smoke.spec.ts`, `root.spec.ts`                                                               | Pass: `/` returns 200 and ends at `/lab` with no login, key form or preloaded data; `/lab` loads directly; `/dashboard`, `/events`, `/guests`, `/dashboard/timeline` still load; evaluator header link reaches `/dashboard` |
| Real-browser run, official 500-guest workbook | Playwright script, local server                                                               | Upload, event choice (500 events), activate, 5 typed replies, close: final headcount 3 of 250, no application console errors                                                                                                |

## Conformance with the original assignment (added 29 November)

After reading the written assignment, the engine was brought in line with it and checked sentence by sentence in `tests/evaluation/eval-brief-conformance.test.ts` (11 tests): every subject starts with the
event id; only guests and the host are ever addressed; a declined or opted-out guest receives nothing after the invitation; reminders after the gap and at most two; one clarification then counted as not
attending; waitlist notices once and a promotion notice; only a never-replying VIP is escalated, as `ESCALATION [G004]`; exactly one `Final headcount` email with the required line format, total and dietary counts; closing twice sends nothing more.
These were written by the same author as the fix, from the assignment text, so they are weaker evidence of independence than the earlier corpus. Three older tests that encoded my own earlier assumptions (an unclear VIP is escalated; a
CSV header) were corrected to the real assignment, and the new tests exposed one parsing flaw ("one of us is vegetarian" was read as a party size), which was fixed. The stateless HTTP engine API has its own 5 tests (`tests/unit/engine-api.test.ts`).

## What the evaluation suite checks

It was authored by a separate agent from the written requirements without reading the implementation. It asserts that no message that is not a clear yes is
ever confirmed; that no allergy or party size is invented; that an opt-out silences all later messages; one clarification per guest; reminder limits;
late, duplicate, empty, unknown-sender and closed-event handling; allocation against its own reference allocator (including 360 seeded random scenarios);
capacity never exceeded; idempotent closure; CSV validity and formula-injection safety; and the Gemini adapter's fallbacks, with the key and guest email never leaking.

**Caveat:** its first run found 14 real failures (retractions and contradictions read as confirmations, a phone number read as a plus-one, a prompt-injection
sentence read as a confirmation, recall gaps, a blank API key). They were fixed and all now pass. Because the fixes were guided by that corpus, 100% on it
overstates real-world accuracy.

## Not verified

The real Gemini service; any database behaviour (all M2 SQL, and the 33 PL/pgSQL units beyond manual review); deployment; real email; browsers other than
Chromium; the evaluator under concurrent public load.
