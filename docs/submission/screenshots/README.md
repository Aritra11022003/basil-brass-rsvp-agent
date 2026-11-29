# Screenshot evidence

> **Historical.** `01` to `08` show the retired M1 interface demo (its routes now redirect to the Overview) and `10` to `14` show the retired single-page evaluator. They are kept as milestone evidence only. Current screenshots: `final-demo/`, `production-check/`, `production-final-demo/`.

All images here are genuine captures of the production build (`npm run build && npm start`) taken with Playwright's Chromium on the final
working tree, with no editing. They show a **demo interface on synthetic data**. They do not show a database, email, RSVP processing or any
unimplemented capability.

| File                               | Shows                                                                                              | Viewport |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- | -------- |
| `01-dashboard-desktop.png`         | Overview dashboard, Demo Mode badge, RSVP summary (30 of 60), attention queue                      | 1440x900 |
| `02-edit-event-session-only.png`   | Edit dialog stating "Demo only: changes last for this browser session and are never saved or sent" | 1440x900 |
| `03-guest-list.png`                | Read-only guest list with filters                                                                  | 1440x900 |
| `04-placeholder-not-available.png` | Budget section: an honest "not available" page                                                     | 1440x900 |
| `05-new-event-not-available.png`   | New Event dialog: "Not available yet. Nothing is created or sent from this dialog"                 | 1440x900 |
| `06-dashboard-dark.png`            | Dark theme                                                                                         | 1440x900 |
| `07-dashboard-mobile.png`          | Mobile layout                                                                                      | 390x844  |
| `08-mobile-drawer.png`             | Mobile navigation drawer                                                                           | 390x844  |

The earlier set in `docs/screenshots/m1` was taken at the M1 commit. The interface is unchanged since then (the frozen M1 paths have no diff
against `b57151c`), so those images remain accurate for the interface, but they predate the final polish checks above.

## Evaluator screenshots (`/lab`)

Captured the same way from the production build, using the generated synthetic 500-guest sample workbook (no examiner-supplied file appears in any screenshot).

| File                              | Shows                                                           |
| --------------------------------- | --------------------------------------------------------------- |
| `10-evaluator-upload.png`         | Upload step: status badges, workbook requirements, sample links |
| `11-evaluator-wrong-file.png`     | A wrong file type rejected with a plain message                 |
| `12-evaluator-workbook-valid.png` | A synthetic 500-guest workbook validated                        |
| `13-evaluator-after-replies.png`  | Active event after five typed replies; provider label shown     |
| `14-evaluator-final-report.png`   | Final report (long: lists unresolved cases)                     |
