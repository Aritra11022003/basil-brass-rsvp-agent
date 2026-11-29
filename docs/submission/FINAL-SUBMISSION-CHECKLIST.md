# Final submission checklist

Deadline: 29 November 2026, 11:59 PM IST.

## Links to submit

| Item                      | Value                                                                                                                       |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Production URL            | https://basil-brass-rsvp-agent.vercel.app                                                                                   |
| GitHub repository         | https://github.com/Aritra11022003/basil-brass-rsvp-agent (public, branch `milestone/m2-p0-environment`, the default branch) |
| Currently deployed commit | `3138d9f` (Phase 2 release plus live evidence docs)                                                                         |

## What is in the repository for the examiner

| Document                                                                                                    | Purpose                                                    |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `README.md`                                                                                                 | What the product is, how to run it, honest status          |
| `docs/submission/ASSIGNMENT-COVERAGE-MATRIX.md`                                                             | Requirement-by-requirement coverage with evidence and risk |
| `docs/submission/EVALUATOR-GUIDE.md`                                                                        | How to use the application                                 |
| `docs/submission/KNOWN-LIMITATIONS.md`                                                                      | What is simulated or missing                               |
| `docs/submission/TEST-RESULTS.md`, `docs/production/PHASE2-RESULTS.md`, `docs/production/SPRINT-RESULTS.md` | Exact test results                                         |
| `docs/submission/LIVE-VERIFICATION.md`                                                                      | Evidence from the deployed site                            |
| `docs/submission/FINAL-DEMO-SCRIPT.md`                                                                      | Script for your video                                      |
| `docs/submission/INSTRUCTOR-CLARIFICATION.md`                                                               | Message about the unspecified 20%                          |

## Release

The assignment-fix release (plus-one fix, assignment demo workbook and Demo script panel, demo tests, these documents and screenshots) is deployed. Check `/api/v1/health` for the deployed commit.

## Things only you can do

- [ ] Record the 5 to 7 minute video using `FINAL-DEMO-SCRIPT.md` (about 20 minutes including a retake).
- [ ] Fill the placeholders in `INSTRUCTOR-CLARIFICATION.md` and send it (about 5 minutes): `[Instructor name]`, `[Your name]`, and the list of rubric components with weights that you can see (the repository does not contain the rubric text). Delete questions you already know the answers to.
- [ ] Submit the links and the video in whatever form the course portal asks for (about 5 minutes). The repository does not record what the portal requires.
- [ ] Optional: open the live URL once on your phone to see the mobile layout.

## Verify just before submitting (5 minutes)

- [ ] https://basil-brass-rsvp-agent.vercel.app opens the Overview with zeros and a Create event button (no login).
- [ ] `https://basil-brass-rsvp-agent.vercel.app/api/v1/health` shows `status: ok` and the expected `commit`.
- [ ] The GitHub repository opens without logging in and shows the latest commit.
- [ ] You have watched your video once from start to finish and the screen text is readable.

## Honest limitations to state (also in the README)

Email is simulated and nothing is ever sent; the event lives in one browser; the closing timer runs in the browser (no server scheduler); Gemini has never run live and a labelled deterministic English-only reader interprets replies; the bad-file explanation is shown to the operator, not emailed to the host; the multi-event template needs the operator to choose the event.
