# Milestones

One milestone at a time; each ends with review. Source: governing engineering instructions.

| #   | Name                              | Status                                       |
| --- | --------------------------------- | -------------------------------------------- |
| M0  | Repository Foundation             | Approved                                     |
| M1  | Design System + Application Shell | Approved                                     |
| M2  | Database + Security               | In progress (offline work done, not applied) |
| M3  | Excel Ingestion                   | Implemented (evaluator, in-browser)          |
| M4  | Event + Guest Lifecycle           | Implemented (browser persistence only)       |
| M5  | Gemini Interpretation             | Fallback working; Gemini adapter unverified  |
| M6  | Deterministic Business Rules      | Implemented                                  |
| M7  | Email Integration                 | Simulated only (no sender)                   |
| M8  | Scheduler + Demo Mode             | Simulated clock, no scheduler                |
| M9  | Capacity + Closure                | Implemented                                  |
| M10 | Test Lab + Evaluation Harness     | Implemented (`npm run eval`)                 |
| M11 | Release                           | Prepared, not deployed                       |

## Dataset note (for M3)

The professor's template and a 500-guest synthetic fixture (same sheets/columns/order, safe
`example` domains, reproducible generator script) will be built in M3 as a test fixture, never as
hardcoded application data.
