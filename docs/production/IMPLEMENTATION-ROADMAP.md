# Implementation roadmap

Phases are ordered by value and by what can proceed without approvals. Status is recorded in PROGRESS.md.

| Phase | Scope                                                                                                                                       | Needs approval?                            | Status                                                       |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------ |
| 0     | Baseline, gap analysis, read the real assignment                                                                                            | No                                         | Done                                                         |
| 1     | Specification conformance of the engine, UI and CSV with the written assignment; stateless HTTP API for scripted evaluation                 | No                                         | Done offline; release pending                                |
| 2     | Observability: health endpoint, structured logging without PII, error reporting hook                                                        | No                                         | Not started                                                  |
| 3     | Security review of the evaluator routes, dependency audit, CSP, formal findings                                                             | No                                         | Review done locally (uncommitted); CSP and audit triage open |
| 4     | Accessibility and performance tests (axe checks, 500 to 5,000 guest timing)                                                                 | No                                         | axe done locally; timing tests open                          |
| 5     | Persistence design: new reviewed migration for messages, interpretations, history, invitations; repository interface with in-memory adapter | Design: no. Apply: **yes (B-2)**           | Not started                                                  |
| 6     | Email provider adapter interface and sandbox mode                                                                                           | Interface: no. Real sending: **yes (B-3)** | Not started                                                  |
| 7     | Server scheduler for reminders and window close                                                                                             | Depends on 5                               | Blocked                                                      |
| 8     | Authentication and workspaces                                                                                                               | **Decision (B-1)**                         | Blocked                                                      |
| 9     | Product redesign and information architecture on real persisted data                                                                        | Depends on 5 and 8                         | Blocked                                                      |
| 10    | Staged release: preview, migration verification, production, rollback drill                                                                 | Per release                                | Ongoing                                                      |

Principles: the pure engine in `lib/rsvp` stays framework-free and is the single source of business rules; every external effect (email, AI, database) sits behind an adapter with a
labelled sandbox implementation; nothing is reported as delivered, persisted or verified unless it was.

## Status after Phase 2 (local, uncommitted)

| Item                                                                  | Status                                                                                      |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Observability: health endpoint                                        | Done locally. Structured logging and error reporting still open                             |
| Security review of evaluator routes, CSP, audit triage                | Done locally (CSP allows inline scripts; nonce policy open)                                 |
| Accessibility tests (axe) and responsive checks on every console page | Done locally                                                                                |
| Repository/service interface with in-memory adapter                   | Done locally; database adapter blocked (B-2)                                                |
| Product redesign and information architecture                         | Done on browser-held data; multi-event and multi-user need persistence and the B-1 decision |
| Performance timing at 500 to 5,000 guests                             | Open                                                                                        |
| Release of Phase 2                                                    | Awaiting approval                                                                           |
