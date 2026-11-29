# Final 80-mark readiness

Non-video criteria: link opens 10, case tests 20, output as expected 15, exceptions as expected 15, GitHub repository 10, Vercel deployment 10 (80 in all). **80 of 80 is not guaranteed and I do not claim it**: the instructor's own tests and the undisclosed 20% of the rubric are unknown, and email is simulated.

## Evidence summary (release `0c05439`, deployed)

| Evidence                                        | Result                                                                                                                                                                  |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Adversarial scenarios through the real pipeline | 297 executed, 297 passed (after 16 defects were fixed; 30 failed on the first run)                                                                                      |
| Browser adversarial scenarios                   | 6 of 6 passed (console errors, failed requests, accessibility and overflow checked)                                                                                     |
| Existing suites                                 | unit 501 passed (2 skipped), ZIP 25, official workbooks 15, evaluation 561 including the 297, active E2E 43, build, bundle checks, SQL checks: all pass                 |
| Retired                                         | 28 tests of the retired M1 demo, not run and not counted                                                                                                                |
| Deployed site                                   | `0c05439`: health ok, routes and no-login verified, 12 of 12 fixed phrasings, assignment demo end to end, 24 API checks, 13 browser checks (see `LIVE-VERIFICATION.md`) |

## Honest estimates per criterion

Ranges, not promises; they depend on how the instructor tests and on whether real email is required.

| Criterion              | Max    | Estimate     | Why                                                                                                                                                                                                                                                                          |
| ---------------------- | ------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Link opens             | 10     | **9 to 10**  | The URL opens the dashboard with no login, in under a second; legacy routes redirect; the demo workbook link works. Residual: a cold start, or an evaluator expecting a login or a different landing page                                                                    |
| Case tests             | 20     | **13 to 17** | Every brief rule is implemented and tested end to end, and the reader now handles a wide set of phrasings. Residual: unknown input channel, real email not sent, phrasings outside the reader's coverage fail safe to a clarification, rate limits for scripted bulk testing |
| Output as expected     | 15     | **10 to 13** | Final headcount email, lines, totals, dietary counts, ESCALATION email, subjects, CSV all match the brief exactly. Residual: the emails are shown, not delivered                                                                                                             |
| Exceptions as expected | 15     | **11 to 14** | Missing sheets, empty list, missing email, missing host email, corrupt and hostile files, forged and malformed requests are all handled with plain messages and nothing reaches guests. Residual: the host is told on screen, not by email                                   |
| GitHub repository      | 10     | **8 to 9**   | Public, one default branch, README, coverage matrix, test results, 800+ tests, honest limitations. Residual: size and noise, and (until released) the newest fixes are not on the default branch                                                                             |
| Vercel deployment      | 10     | **9 to 10**  | Production deployment from the default branch, health endpoint reports the commit, headers set, no secrets. Residual: free-tier cold starts; the deployed commit lags the release candidate until you approve                                                                |
| **Total**              | **80** | **60 to 73** | A central expectation of roughly 66 to 68, with the swing mostly in "case tests" and "output as expected" (simulated email, unknown test method)                                                                                                                             |

## What would move the estimate most

1. Releasing the candidate (the quoted-reply and "no problem" fixes matter for any test that pastes a real email thread).
2. The instructor's answer on email delivery and on how tests are run.
3. Real email delivery and live Gemini (designed; need credentials and approval).
