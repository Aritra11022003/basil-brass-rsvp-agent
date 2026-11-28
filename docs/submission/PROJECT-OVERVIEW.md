# Project overview

**Basil & Brass: AI RSVP and Headcount Agent.** Examination prototype for the Mesa School of Business (Term 2 mid-term build).

## Intended product

An agent that ingests an Excel guest roster, sends RSVP invitations and reminders, interprets natural-language replies, manages capacity and
waitlists with deterministic rules, and emails the host a final headcount. Constraints from the brief: no login, signup, password, API key or keyed
page at any point; free tier only; the public deployment defaults to simulated email; secrets never leave the server.

## What has actually been built

| Part                                              | What exists                                                                                                                                                                                                                                                  | State                                                                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| **Evaluator workflow at `/lab`**                  | Workbook upload and validation, event activation, simulated invitations and inbox, free-text reply interpretation, deterministic rules, reminders on a simulated clock, capacity and waitlist allocation with reasons, final report with CSV download, reset | **Working and tested** (unit, evaluation suite, browser E2E). Demo persistence in the browser only          |
| Reply interpretation                              | Provider-independent interface, strict validation, confidence thresholds, deterministic fallback; server-side Gemini adapter                                                                                                                                 | Fallback working and labelled. **Gemini adapter never run live (no key)**                                   |
| Interface demo (`/dashboard`)                     | Frozen M1 shell on a synthetic fixture                                                                                                                                                                                                                       | Working, E2E tested, read-only                                                                              |
| Database and security layer (M2)                  | Schema, migrations, security model, server-side data layer, capability tokens, off-by-default route                                                                                                                                                          | Reviewed and checked offline. **Never applied to or run against a database. The evaluator does not use it** |
| Real email, real Supabase persistence, deployment | Not built or not performed                                                                                                                                                                                                                                   | Simulated email only by design; Vercel configuration prepared but **nothing deployed**                      |

So the submission is a working, publicly usable RSVP evaluator on in-browser demo persistence, plus a reviewed but unexecuted database
foundation. Everything the documents call verified was checked by a command that ran in this repository.

## Milestone view

| Milestone                    | State                                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| M0 foundation, M1 UI shell   | Approved                                                                                                                 |
| M2 database and security     | Offline implementation reviewed; not applied                                                                             |
| M3 Excel ingestion           | Implemented (`lib/rsvp/workbook*.ts`, upload route), tested at 1, 5, 50, 500 guests and with the official template files |
| M4 event and guest lifecycle | Implemented in the browser engine (statuses, history, reset); no database persistence                                    |
| M5 interpretation            | Fallback implemented and tested; Gemini adapter implemented, unverified live                                             |
| M6 deterministic rules       | Implemented as pure functions with tests                                                                                 |
| M7 email                     | **Simulated only**, no sender exists                                                                                     |
| M8 scheduler and demo mode   | Simulated clock and reminders; no background scheduler                                                                   |
| M9 capacity and closure      | Implemented and tested, idempotent closure                                                                               |
| M10 evaluation harness       | `npm run eval`: 241 tests                                                                                                |
| M11 release                  | Published to GitHub and deployed to Vercel; live-tested (`LIVE-VERIFICATION.md`)                                         |

## Where it lives

Source: https://github.com/Aritra11022003/basil-brass-rsvp-agent. Live: https://basil-brass-rsvp-agent.vercel.app (deployed on Vercel, no environment variables, simulated email only).

## Reading order

`EVALUATOR-GUIDE.md`, `FEATURES-AND-WORKFLOWS.md`, `TEST-RESULTS.md`, `KNOWN-LIMITATIONS.md`, `ARCHITECTURE.md`,
`DATABASE-AND-SECURITY.md`, `SETUP-AND-RUNNING.md`, `DEMO-SCRIPT.md`.
