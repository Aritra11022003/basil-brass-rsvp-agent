# Retired tests

## `tests/e2e/dashboard.spec.ts` (28 tests): retired, excluded from the active run

**Reason.** These tests validate the retired M1 interface demo (Demo Mode badge, demo event selector, countdown, profile menu, demo guest list and so on) at `/dashboard`, `/events` and `/guests`. With the Phase 2 release those routes intentionally redirect (HTTP 307, `next.config.ts`) to the new Overview dashboard, so the pages the tests assert on are no longer reachable. 24 of the 28 failed against the redirected routes; the other 4 passed only incidentally. They are **not reported as passed**: they are reported as retired/excluded (28).

**How.** The file is unchanged and its history is preserved. The `test:e2e` script in `package.json` names the active spec files explicitly (`smoke`, `root`, `lab`, `workspace`), so `dashboard.spec.ts` is not run. `playwright.config.ts` was not modified. To run it for reference, check out a commit before the redirects (for example `ee59a54`) and run `npx playwright test tests/e2e/dashboard.spec.ts`.

**What replaced their routing intent.** `tests/e2e/root.spec.ts` (active) asserts that `/dashboard`, `/dashboard/*`, `/events` and `/guests` redirect to the Overview, that no old demo host, avatar or demo wording appears, that `/` opens the Overview, that old evaluator routes return 404, and that no console page has a login, signup, password field, account or profile control.

The M1 React components (`components/dashboard`, `components/events`, `components/guests`, `components/layout`) remain in the repository, unchanged and unreachable from any route.
