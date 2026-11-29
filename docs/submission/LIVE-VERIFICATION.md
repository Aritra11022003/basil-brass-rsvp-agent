# Release `0c05439` (adversarial hardening): live evidence

Deployed by the Vercel Git integration from `milestone/m2-p0-environment` (commit status `success`). `GET /api/v1/health` returned `"commit":"0c05439"`, `status: ok`, `email: simulated`, `database: not_used`; no environment variables are set.

- **The 11 fixed phrasings and a control, against the live engine API: 12 of 12 passed** (a quoted invitation plus "Yes" is confirmed with no opt-out and no invented dietary need; quoted invitation plus "STOP" is an opt-out; "No problem, I'll be there" and "No worries, count me in" are confirmed; "I do not wish to receive further communication" is an opt-out; "Yes, my partner and I will attend" is a party of 2; "bringing eleven guests" is flagged unresolved and asked once; "bringing 2 guests, no wait, just 1" is not counted as 2; "no plus-one" is seated alone with no flag; "Likely yes" is asked once; "Wish I could, but I can't" is a decline; "Yes, bringing 2 guests." is 2 plus-ones).
- **Assignment demo through the live interface** (`tests/e2e/demo.spec.ts` against the production URL): passed, headcount 14 of 14, VIPs seated first, G006 and G014 waitlisted, dietary counts, one `ESCALATION [G003]`, closure, report lines, CSV download.
- **Browser adversarial scenarios against production: 6 of 6 passed.** Route, no-login, legacy-redirect and smoke tests: 7 of 7. Application-level API checks: 24 of 24.
- During the demo run the browser contacted only the site's own host; 0 console errors; 0 failed requests.
- Not tested live: real email delivery (not built), live Gemini (no key), any database.

---

# Release `4cd1b61` (Phase 2): live evidence

Pushed to `milestone/m2-p0-environment` on 29 November 2026 and built by the Vercel Git integration (commit status `success`; deployment link ending `3mqjfYDtdX9q1qUr5iqnrmEwyfPp`). `GET /api/v1/health` on the production URL returned `"commit":"4cd1b61"`, `status: ok`, `database: not_used`, `email: simulated`. No environment variables are set.

**Routes (HTTP, production):** `/` 307 to `/lab`; `/lab` 200; `/lab/overview` 307 to `/lab`; `/dashboard`, `/dashboard/timeline`, `/dashboard/does-not-exist`, `/events`, `/guests` each 307 to `/lab`; `/lab/events`, `/lab/events/new`, `/lab/event`, `/lab/guests`, `/lab/inbox`, `/lab/activity`, `/lab/waitlist`, `/lab/reports`, `/lab/evaluations`, `/lab/settings` 200; `/lab/evaluator` and `/evaluator` 404. The response carries the Content-Security-Policy, `X-Content-Type-Options` and `X-Frame-Options`.

**Application-level API checks, 24 of 24 passed:** valid parse and engine flow; a chunked body with no `Content-Length` is read under a bound (the application answers 400 for invalid state, not 411); corrupt archive reported as `corrupt_workbook`; a declared-1.5 GB bomb and, new in this release, a 204 KB archive that understates its size (declares 1 KB, holds 200 MB) both refused as `unsafe_archive` (422) by the parse and engine routes; forged state, invalid senders, replay, idempotent closure, late reply, unknown action and malformed JSON all handled as before. Platform-level: bodies over about 4.5 MB are rejected by Vercel itself with 413 before the application runs.

**Browser checks against production, 13 of 13 passed** (route, no-login, legacy-redirect, navigation, phone drawer, empty-state, health, CSP and axe-core scans of every page in the empty state), plus a full scripted workflow on production with synthetic data (import, activate, six replies, rejected stranger reply, evaluations, forced closure, report, settings, phone and tablet layouts) with 0 browser console errors. Screenshots: `docs/production/screenshots/production/`.

Retired, not reported as passed: the 28 tests of `tests/e2e/dashboard.spec.ts` (see `docs/production/RETIRED-TESTS.md`).

Not tested live: real email, live Gemini, any database, authentication (none exist).

---

# Release `ee59a54` (Production Readiness Phase 1): live evidence

Pushed to `milestone/m2-p0-environment` on 29 November 2026; the Vercel Git integration built it automatically (Vercel commit status for `ee59a54`: `success`, deployment link ending
`C4w9j7tfJucNwDiQKzDmGt7bkZyt`). The alias https://basil-brass-rsvp-agent.vercel.app served this code: behaviour that exists only in `ee59a54` (an HTTP 411 for a chunked body) was observed on it.
No environment variables were set. This section describes only that release. Release `ee59a54` required a `Content-Length` header (HTTP 411 without one); that rule is replaced
in later local work by bounded streaming enforcement and is **not yet released**, so it must not be read as the current deployed behaviour of any later commit.

**Application-level checks (requests answered by this application's own code), 22 of 22 passed.** Run with Node `fetch`/`FormData` and `curl`:

- valid workbook parse (multipart with client-computed Content-Length) and engine activate;
- a chunked request with no Content-Length refused with the application's own 411 `LENGTH_REQUIRED` (curl, engine and interpret routes);
- a corrupt "PK" archive reported as `corrupt_workbook`, and a declared 1.5 GB zip bomb reported as `unsafe_archive` (HTTP 422);
- forged state: wrong type, duplicate guest ids, and a closed state with no report all refused with HTTP 400;
- invalid senders (unknown address, plus-tag and case tricks, malformed display name) refused with 422 and no state change;
- a valid reply, a replayed identical reply (no change to status, party size or confirmation order), reminders, closure with the final report and `Final headcount` email,
  a second closure (identical report, no extra messages), and a late reply after closure (report unchanged);
- unknown action 404, malformed JSON 400, interpret without a same-origin header 403.

**Known gap in this release's ZIP check.** The zip-bomb test above used an archive whose declared sizes were honest. `ee59a54` only reads declared sizes, so an archive that _understates_ its size is not stopped by it (measured locally: the library allocated about 359 MB before failing). That case was not tested on the live site. It is fixed in later, unreleased local work (see `docs/production/SECURITY-REVIEW.md`).

**Platform-level observations (answered by Vercel before the application ran), not application tests.** A JSON body of about 4.5 MB to an engine route returned 413 with `server: Vercel`,
and a 5 MB upload returned 413. Vercel enforces its own request-body ceiling of about 4.5 MB for serverless functions, so the application's own 413 branch could not be reached by sending
larger bodies to the production URL. That branch is exercised instead by unit tests that call the route handlers directly with oversized streamed bodies (see `tests/unit/security-engine.test.ts`).
A body between this application's limit (4 MB plus 64 KB for the engine route) and Vercel's ceiling is the only range where the application's own 413 could be seen live; it was not tried.

**Browser checks against the alias, 21 of 21 passed** (Playwright, Chromium): `/` redirects to `/lab`; the evaluator journeys; the eight-step workflow; the needs-attention and capacity panels from real state;
no horizontal overflow at phone, tablet and desktop widths; axe-core (WCAG 2.x A and AA rules) with no violations in the upload, active and closed states; corrupt-file handling; a 500-guest workbook.
A separate scripted run downloaded both CSV exports, and recorded 0 console errors and 0 failed or 4xx/5xx requests.

Not tested live: real email, live Gemini, any database, authentication (none exist).

---

# Publication and live verification

| Item                      | Value                                                                                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Public repository         | https://github.com/Aritra11022003/basil-brass-rsvp-agent (public; opens without authentication)                            |
| Published branch          | `milestone/m2-p0-environment` (also the repository's default branch)                                                       |
| Deployed production URL   | https://basil-brass-rsvp-agent.vercel.app                                                                                  |
| Hosting                   | Vercel, project `basil-brass-rsvp-agent`, production deployment built by the Vercel Git integration from the pushed commit |
| Environment variables set | **None.** No Gemini key, no Supabase credentials, no email credentials. The evaluator needs none                           |

## Commits

The release commit `e827e62` was pushed first and deployed with the Vercel CLI. The first live smoke test then failed one check: a reply
beginning "Can't wait! ..." was read as unclear, because the rule reader only knew the refusal sense of "can't". That was a real defect that no offline
test had covered. It was fixed in commit `243c3b8` (with regression tests), pushed, and rebuilt automatically by Vercel from that commit. The Vercel API
recorded `githubCommitSha` `243c3b8` for that deployment, and the 28 live checks passed on it. A later docs-only commit, `d42551d`, added this document and was
rebuilt automatically; the Vercel API recorded `d42551d` for the serving deployment, the public GitHub branch head was also `d42551d`, and the same 28 live checks were run again on
it and passed. Application code is identical between `243c3b8` and `d42551d` (documentation only). This file cannot name the commit that contains it, so the final commit hash is
reported separately in the hand-over message.

## Live checks run against the public URL (28 of 28 passed on the final deployment)

Root opens the evaluator at `/lab` (HTTP 307 then 200); the evaluator heading is visible; no login, password or API-key field; nothing preloaded; `/lab` works directly;
the reply reader is labelled "deterministic fallback (Gemini not configured)"; a wrong file type and a corrupt workbook are rejected with plain messages; a 50-guest workbook
generated by the live sample route uploads, validates and activates; five typed replies are processed (confirmed party of 2, declined, one clarification, opt-out, and a
new phrasing with dietary needs and a party of 2); the provider is labelled as the fallback, not Gemini; seats allocated 4; the event closes with a final headcount of
4 of capacity 20 and a dietary summary; both CSV downloads work (`EV-DEMO-guests.csv` and `EV-DEMO-summary.csv`, content checked); the closed report survives a reload;
the older interface still opens at `/dashboard` and `/events`, `/guests`, `/dashboard/timeline` load; the database proof-of-concept route returns 404.
No unexpected failed requests and no browser console errors (the only 4xx responses came from the deliberate negative tests).

## What was NOT verified live

Gemini (no key is configured, deliberately); real email (never sent); Supabase or any database (none is connected); behaviour under concurrent public load; browsers other than Chromium; the
Vercel plan tier (the account's billing page was not inspected, and nothing paid was enabled or requested by this work).

## Notes about the hosting set-up

- Vercel's Deployment Protection redirected the first per-deployment URL to a Vercel login (HTTP 302; later per-deployment URLs were not individually probed). The production URL above is public and needs no login, which the checks confirmed.
- Linking the project connected it to the GitHub repository, so every push to the default branch now triggers a production deployment.
- `vercel link` created a local `.env.local` holding a Vercel token; it was inspected by variable name only and deleted immediately, and it was never committed (it is git-ignored).
