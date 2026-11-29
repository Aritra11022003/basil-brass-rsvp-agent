# Blocker register

Each blocker lists the decision or approval needed, why it is needed, the exact request, impact, and what continues meanwhile.

## B-1 Authentication and workspaces vs the "no login" constraint (DECISION NEEDED)

The project's governing constraints (README, "Hard constraints (from the brief)") say: no login, signup, password, API-key form or keyed page, ever. The new request asks for
authentication, accounts, roles and workspace membership. These conflict. The assignment PDF itself does not mention login, so this is a question of what you want.
Request: choose one. (a) Keep "no login" and use the existing capability-token workspace model; (b) lift the constraint and approve Supabase Auth (needs enabling it on the project).
Impact: a large rebuild of access control and every route. Continues meanwhile: all single-event workflow work.

## B-2 Applying database migrations / any SQL (APPROVAL + CREDENTIALS NEEDED)

Needed for any server-side persistence. Prepared and waiting: the five reviewed migrations, the generated artifacts, the whole-chain rehearsal plan
(`docs/database/pre-rehearsal-review.md` section 4). First safe operations: `diagnostic` (read-only) then `rehearse` (everything rolled back).
Request: provide an owner connection string for the session pooler in a git-ignored `.env.local` as documented in `docs/database/runbook.md`, and approve running `scripts/db/apply.mjs diagnostic`
and `rehearse` with the printed confirmation token. Also decide the numeric provisioning limits (unapproved placeholders). Impact if declined: no persistence beyond the browser.
Note (Phase 1): a draft v2 schema now exists in `design/proposed-schema.sql` (parsed offline only). The M2 schema was designed for the capability-token workspace model; the assignment's workflow additionally needs tables for messages, interpretation evidence and state history (a new reviewed migration, not yet written).

## B-3 Real email delivery (PROVIDER + CREDENTIALS + AUTHORISATION NEEDED)

Request: name a provider (Resend is already in the environment schema), provide its key as a server-side secret, an allowlist of recipients for testing, and authorise sending.
Until then every email is simulated and labelled as not sent. Impact: the system cannot actually email guests or the host.

## B-4 Live Gemini verification (API KEY NEEDED)

Request: set `GEMINI_API_KEY` as a server-side Vercel environment variable (never public). Impact: the adapter has never been exercised live; the labelled deterministic reader is used.

## B-5 Scheduler (DEPENDS ON B-2)

Window close and reminders without a browser need server state. Not started.

## B-6 Demo video (USER ACTION)

Cannot be produced by this work.

## B-7 Unidentified 20% of the grading rubric (USER ACTION)

Draft message ready in `docs/submission/INSTRUCTOR-CLARIFICATION.md`.

## Decisions needed that do not block other work (added in Phase 2)

- **D-1 Release of Phase 2:** the work is local and uncommitted; releasing it needs your approval.
- **D-2 CSP strictness:** a nonce-based CSP removes `'unsafe-inline'` for scripts but forces dynamic rendering of every route. Decide whether that rendering trade-off is acceptable.
- **D-3 exceljs and uuid:** choose between waiting for an upstream release or trialling an npm `overrides` pin on a branch (see SECURITY-REVIEW.md). No change was made.
- **D-4 Shared rate limiting:** the in-memory limiter is per instance; a shared store needs a service decision (and, if it is a database, B-2).
