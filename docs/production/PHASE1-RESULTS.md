# Production Readiness Phase 1: results (working tree, NOT committed, NOT deployed)

Base: branch `milestone/m2-p0-environment`, HEAD `799c7fe` (the published and deployed release). All changes below are uncommitted local edits.
Numbers are from commands run on this working tree on 29 November 2026.

| Check                | Command                                                 | Result                                                                                   |
| -------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Format               | `npm run format:check`                                  | Pass                                                                                     |
| Lint                 | `npm run lint`                                          | Pass                                                                                     |
| Typecheck            | `npm run typecheck`                                     | Pass                                                                                     |
| Unit                 | `npm run test:unit`                                     | 411 passed, 0 failed, 2 skipped (need `OFFICIAL_WORKBOOK_DIR`), 19 files                 |
| Evaluation           | `npm run eval`                                          | 252 passed, 0 failed, 5 files                                                            |
| End-to-end           | `npm run test:e2e`                                      | 53 passed, 0 failed (10 new workspace/a11y tests). Production build, Chromium            |
| Build                | `npm run build`                                         | Pass                                                                                     |
| Migration artifacts  | `npm run db:check`                                      | 17 generated artifacts match sources                                                     |
| SQL grammar          | `npm run db:validate-sql`                               | 387 parsed, 0 failed, 33 opaque PL/pgSQL units unverified. Grammar only                  |
| Proposed v2 schema   | offline libpg-query parse                               | 29 statements parsed. Grammar only; not in `db/migrations`; never executed               |
| Client bundle secret | `security:scan-bundle` with fake sentinel in server env | Sentinel absent from 41 client files                                                     |
| Client/server split  | grep of `.next/static`                                  | `exceljs` and `libpg-query` absent from client bundles (0 files); client JS 1.5 MB total |
| Dependencies         | `npm audit --omit=dev`                                  | 2 moderate advisories reported (not triaged in this phase)                               |
| Integration          | `npm run test:integration`                              | Not run: needs a database (not authorised)                                               |

Live read-only check of the deployed release (799c7fe, which does NOT contain this phase): `/lab` 200, `/api/v1/workbook/sample` 200.
The new body-length enforcement and zip guard are not live; a post-release check that real clients send Content-Length (node fetch with FormData) is still owed.

One regression found and fixed during the run: the zip guard first reported a garbage "PK" file as unsafe instead of corrupt; structurally malformed archives are now reported as corrupt (existing E2E caught it).

Screenshots (synthetic data): `screenshots/20` to `26`. Accessibility is automated axe-core only.
