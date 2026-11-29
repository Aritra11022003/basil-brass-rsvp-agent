# Known limitations

Listed so a reviewer does not have to discover them.

## The evaluator workflow (`/lab`)

- **Demo persistence only.** The event, history and report live in the visitor's browser storage. They are not stored in Supabase, are lost if
  the browser data is cleared, and are not shared between visitors or devices. Browser storage can fill up on very large events (a warning is shown).
- **No real email and no scheduler.** Invitations, reminders, clarifications and host notifications are simulated history entries. Time is simulated by the
  operator (advance the clock). Real delivery (Resend) was not built.
- **Gemini has never been run live.** No key exists in this repository. The adapter is tested only against a mocked transport. Without a key (the
  default) a built-in deterministic rule reader interprets replies; it is labelled everywhere and is **not** Gemini.
- **The rule reader is heuristic and English-only.** Its confidences are fixed heuristic values, not calibrated probabilities. It fails safe (unclear,
  one clarification) rather than guessing, but real examiner phrasing it does not recognise will be treated as unclear. The independent evaluation
  corpus was written without reading the implementation, but its failures were then used to fix the reader, so the pass rate on it is not an unbiased accuracy estimate.
- **Assumptions where the brief was silent:** a reply after the RSVP window is recorded and flagged but does not change the RSVP; an identical repeated reply is ignored; a later clear reply replaces the earlier status and moves the guest to the
  end of the confirmation order; a later, smaller party may take seats a larger party could not (the larger one is waitlisted); a party whose plus-one count stays unclear is seated as the guest alone and flagged for the host; a blank vip value counts as
  not VIP with a warning; duplicate emails are warnings; opted-out guests and replies still unclear after the one clarification are reported `DECLINED` in the Final headcount email (the brief's four values are ATTENDING, DECLINED, WAITLISTED, NO_REPLY);
  the data in the Final headcount email counts dietary requirements only for guests who are in the headcount.
- **The window closes by itself only while the page is open.** There is no server scheduler, so with no browser tab open nothing closes and no host email is produced. The stateless HTTP API closes an event when its `close` action is called.
- **Guests carry no event id**, so when an Event sheet lists several events (the official 500-guest workbook lists 500) the operator chooses one and all
  guests are invited to it.
- Upload limit about 4 MB and 5,000 guests. The upload route and the rate limiter are per server instance, with no distributed abuse protection.
  The Excel library (`exceljs` 4.4.0) has an open moderate advisory in a transitive dependency (`uuid`, missing bounds check when a buffer is supplied,
  which the library does not do); it runs only on the server.
- The root URL `/` redirects to `/lab` (two user-authorised changes to frozen files: `next.config.ts` and `tests/e2e/smoke.spec.ts`, ADR 0004). The frozen interface demo has no link back to the evaluator.
- **Deployed publicly** at https://basil-brass-rsvp-agent.vercel.app (see `LIVE-VERIFICATION.md`). The evaluator relies on in-memory per-instance rate limiting and browser storage, so it has no shared state between visitors. Gemini, real email and Supabase are not configured there.

## The interface demo (frozen M1)

- Runs on a synthetic fixture. Event "create" is a placeholder dialog and event edits are session-only. It is not connected to the evaluator.
- Three review notes were left unfixed because the files are frozen: a name length mismatch in the edit dialog (input 120, validation 80), a "Save" label on a
  session-only edit, and a heading qualified only by a small pill.

## Database and security (implemented offline, never run)

- **Nothing was ever applied to or tested against a database.** No Supabase connection was made at any point. The SQL has been grammar-checked
  by the PostgreSQL 17 parser (387 statement units, 0 failures) and the 33 PL/pgSQL units (16 `DO` blocks, 12 function bodies and 5 harden macros, including generated rehearsal twins) were reviewed by hand, which is **not** execution.
  Object existence, permissions, `search_path` behaviour, constraint and trigger behaviour, rollback behaviour and Supabase platform
  behaviour are unverified. A rehearsal on PostgreSQL is still required before any real use.
- The 33 integration tests (`tests/integration/db`) are **skipped** without a database, plus 5 `todo` placeholders. Skipped is not passed.
- **Workspace isolation is a bearer-capability model, not authenticated ownership.** Whoever holds the cookie acts as that workspace.
  Row-level security keyed to a transaction-local setting guards against **accidental** cross-workspace access only. A party able to run
  arbitrary SQL as the application role can set that setting itself. This is documented and asserted by a test.
- TLS to the pooler uses `sslmode=require`: encrypted but the server certificate is not verified.
- **Open Medium finding (availability):** the application role could hold the provisioning configuration lock by leaving a transaction open, blocking every other workspace creation and the purge. The fix (role-level `idle_in_transaction_session_timeout` and `statement_timeout`) is a role change that adds numeric values, so it was not applied without approval. Other review notes (owner-only template-protection gaps, a pre-existing `bb_app` with LOGIN is accepted, purge by a non-owner silently returns 0) are in `DATABASE-AND-SECURITY.md`.
- **Provisioning limits are unapproved placeholders** (20 live workspaces, 5 creations per minute, 30 minute idle lifetime, 2 hour maximum
  lifetime; a one-minute rate window). They would take effect the moment migration 300 is applied. The rate limit is global, so one
  visitor could make creation wait for everyone for up to a minute. **No purge scheduler exists**: expired workspaces are removed only when
  the owner runs the purge function manually (the cap counts live rows only, so provisioning keeps working).
- Audit logging writes one event type (workspace provisioned). Nothing else is logged, and the application has no logging.
- The Supabase SQL Editor, the owner role's attributes, SCRAM login through the pooler, transaction pooler isolation and Supabase default
  privileges are **unverified assumptions** (see `docs/database/pre-rehearsal-review.md`).
- The pg17 SQL parser cannot parse PL/pgSQL bodies, and its grammar is 17.7 while the target database is 17.12.
- The M0 environment schema still declares an unused `SUPABASE_SERVICE_ROLE_KEY` variable (M0 file, untouched; nothing reads it, and a test
  forbids the key's use). It should be removed with explicit approval.
- CI (an M0 file) does not run `db:check` or `db:validate-sql`.

## Process

- Nothing is committed. Everything is in the working tree on branch `milestone/m2-p0-environment` (base commit `b57151c`).
- `postgres@4.1.1` and `libpg-query@17.8.3` are development dependencies. `postgres` must be promoted to a runtime dependency before any
  deployment, and only after pooler compatibility tests pass.
- No deployment was made, no screenshots were generated for M2 (there is no new interface), and no external integration was exercised.

## Added in Phase 2 (local, not yet released)

- The console holds **one event at a time in this browser**. "Events in this browser: 1" is literal. There is no multi-event workspace, no accounts and no server storage.
- The Live Activity trace timings are measured in the browser and are mostly sub-millisecond; bar widths are scaled for readability and the page says so.
- Evaluations run scripted scenarios in the browser with the deterministic reader and a fixed clock. They are **sandbox runs, not production executions**, and regression comparison is between runs in this browser.
- The Content Security Policy allows inline scripts (a nonce policy would force dynamic rendering of every page).
- There is no chart or number for model usage or cost, because nothing meters it.
- The frozen M1 pages (`/dashboard`, `/events`, `/guests`) show one automated WCAG 2.1 A finding each (`label-content-name-mismatch`); they are frozen and were not changed.
