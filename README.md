# Basil & Brass: AI RSVP and headcount agent

Examination prototype for Mesa School of Business (Term 2 mid-term build, "Getting the Headcount Right at Basil & Brass"). A host uploads an Excel guest workbook; the agent invites every guest, reads their replies in their own words, applies deterministic rules for seats, plus-ones, VIPs, waitlists and opt-outs, and produces the host's final headcount email and CSV reports.

- **Live:** https://basil-brass-rsvp-agent.vercel.app (opens the Overview dashboard; no login, no key)
- **Source:** https://github.com/Aritra11022003/basil-brass-rsvp-agent
- **How requirements are covered:** [docs/submission/ASSIGNMENT-COVERAGE-MATRIX.md](docs/submission/ASSIGNMENT-COVERAGE-MATRIX.md)
- **Using it:** [docs/submission/EVALUATOR-GUIDE.md](docs/submission/EVALUATOR-GUIDE.md) · demo script: [docs/submission/FINAL-DEMO-SCRIPT.md](docs/submission/FINAL-DEMO-SCRIPT.md)
- **Evidence from the deployed site:** [docs/submission/LIVE-VERIFICATION.md](docs/submission/LIVE-VERIFICATION.md)

## For evaluators (shortest path)

| You want to                          | Do this                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open it                              | https://basil-brass-rsvp-agent.vercel.app (no login). **Create event**, then download the **assignment demo** workbook on that page and upload it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Type your own replies                | RSVP Inbox: pick a guest, type any reply, **Send simulated reply**. Every reply has a trace under Live Activity                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Script it in one call                | `curl -X POST https://basil-brass-rsvp-agent.vercel.app/api/v1/engine/run -F "file=@guests.xlsx" -F 'replies=[{"from":"g1@example.com","body":"Yes, bringing 2 guests"}]' -F close=true` (multipart: `file`, `replies`, optional `close`, `event_index`, `include_state`). The JSON answer has every reply's outcome, the **Final headcount** email, both CSVs, a flat `summary` (guest lines, headcount, dietary counts, waitlist, escalations) and the list of simulated `emails`. `GET` on the same URL describes the contract. **Email is simulated: nothing is sent.** Full schema, errors and limits: [evaluator guide](docs/submission/EVALUATOR-GUIDE.md#one-call-post-apiv1enginerun) |
| Re-run the checks                    | `npm run test:assignment` (brief conformance, demo scenario, workbook rules, 297 adversarial scenarios, the scripted run) or `npm run eval` and `npm run test:unit` for everything                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| See requirement-by-requirement proof | [Evidence matrix](docs/submission/ASSIGNMENT-EVIDENCE-MATRIX.md), then [coverage matrix](docs/submission/ASSIGNMENT-COVERAGE-MATRIX.md) and [adversarial results](docs/submission/ADVERSARIAL-TEST-RESULTS.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

Email is simulated: the emails are generated exactly as the brief requires and shown, but nothing is sent.

## What it does

1. **Create event:** upload the workbook (`Guests` and `Event` sheets). Every problem is listed by row; nothing is sent if the file is bad.
2. **Activate:** one simulated invitation per guest, subject starting with the event ID, asking whether they are coming, bringing anyone, and any dietary needs.
3. **RSVP inbox:** type any guest reply. A reader extracts attendance, plus-ones, dietary needs and opt-outs with quoted evidence. Unclear or conditional replies get exactly one clarification, then count as not attending. Declined and opted-out guests are never emailed again; reminders go only to non-repliers, at most two.
4. **Seats:** plus-ones take seats, capacity is a hard limit, VIPs first then reply order, whole parties only, everyone who does not fit is told they are waitlisted.
5. **Close:** when the window passes (or on demand) the host gets one `Final headcount` email (`G001 | ATTENDING | 2`, total including plus-ones, dietary counts), a silent VIP gets a separate `ESCALATION [G003]` email, and CSV reports are available. Closing twice changes nothing. The caterer is never contacted.
6. **Live activity and evaluations:** every action has a step-by-step trace; the Evaluations page runs scripted scenarios through the same engine in a sandbox.

A complete synthetic demonstration (20 guests, 3 VIPs, capacity 14: confirmations, declines, plus-ones, dietary needs, ambiguous, conditional and opt-out replies, a waitlisted party, an unanswered VIP) is built in: **Create event, then "assignment demo"**, and the **Demo script** panel in the RSVP inbox. Its outcome is computed by the engine, not hard-coded.

## Honest status

| Real and tested                                                                                                                                                                      | Simulated or not built                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Workbook validation, ZIP-bomb protection, deterministic RSVP engine, allocation, waitlist, closure, report, CSV, console with traces, evaluations, health endpoint, security headers | **Email is simulated: nothing is ever sent.** The emails are generated in the required form and shown.   |
| About 500 unit, 560 evaluation (incl. 297 adversarial), 25 ZIP adversarial, 15 official-workbook, 43 end-to-end tests                                                                | **Persistence is browser-only** (one event per browser). A database design exists and was never applied. |
| Gemini adapter with schema validation, evidence checks and fallback (tested with a scripted transport)                                                                               | **Gemini has never run live** (no key). A labelled, English-only rule reader interprets replies.         |
|                                                                                                                                                                                      | **No server scheduler:** the window closes in the browser (including on the next page load).             |

See [docs/submission/KNOWN-LIMITATIONS.md](docs/submission/KNOWN-LIMITATIONS.md). Hard constraints: no login, signup or password, free tier only, simulated email by default.

## Run it locally

```bash
npm install
npm run build && npm start      # http://localhost:3000
```

Node 20.19+ (developed on 24). No environment variables are needed: the app starts in simulation mode.

## Commands

| Command                                                             | Purpose                                                                              |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `npm run lint` / `npm run typecheck` / `npm run format:check`       | Static checks                                                                        |
| `npm run test:unit`                                                 | Unit tests (engine, parser, ZIP guard, repositories and services)                    |
| `npm run eval`                                                      | Evaluation suite (workbooks, replies, full event flow, the brief, the demo scenario) |
| `npm run test:e2e`                                                  | Playwright against a production build (run `npx playwright install chromium` once)   |
| `npm run build`                                                     | Production build                                                                     |
| `npm run security:scan-bundle`, `npm run security:check-boundaries` | Client-bundle secret and server-only-code checks                                     |

The 28 tests in `tests/e2e/dashboard.spec.ts` belong to the retired M1 demo interface and are excluded from the run ([docs/production/RETIRED-TESTS.md](docs/production/RETIRED-TESTS.md)).

## Stack

Next.js (App Router) · TypeScript · Tailwind CSS 4 · Zod · ExcelJS · Vitest · Playwright · Vercel. Not built: Supabase PostgreSQL persistence, live Gemini, real email delivery, a server scheduler (see Honest status above).

## Documentation

[Assignment coverage](docs/submission/ASSIGNMENT-COVERAGE-MATRIX.md) · [Architecture](docs/submission/ARCHITECTURE.md) · [Security review](docs/production/SECURITY-REVIEW.md) · [Test results](docs/production/PHASE2-RESULTS.md) · [Milestones](docs/milestones.md) · [Environment](docs/environment.md) · [Decision records](docs/decisions/)
