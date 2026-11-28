# Execution log

Chronological record of the work, with what ran and what did not. Times omitted; order is accurate. The instruction asked for both
`execution-log.md` and `EXECUTION-LOG.md`, which are the same file on a case-insensitive filesystem, so one file exists.

## Earlier milestones (summary)

- **M0** repository foundation, committed (`728bf98`). **M1** UI shell, committed (`b57151c`, with two polish commits before it). Frozen.
- **M2 offline implementation** (uncommitted, branch `milestone/m2-p0-environment`): schema and security model, five migrations, generated
  single-statement artifacts with rehearsal twins, bootstrap, seed, probes, audits, server-side data layer, capability tokens, PoC route,
  gated apply tool, SCRAM helper, bundle scanner, tests, documentation.
- **First security review** of the apply tool: 7 findings (URL parser divergence, inheritable approval, audit order, password persistence,
  missing config row, Supabase CLI auto-discovery, rehearsal persistence). All addressed.
- **Second security review**: SSL semantics, database name, manifest coverage and symlinks, tool-side rollback wrapper, database
  fingerprint, login undo. All addressed.
- **D6 closed:** migration sources moved to `db/migrations` with a guard.
- **PostgreSQL 17 parser integrated** (`libpg-query@17.8.3`, dev-only): 420 units, 387 parsed, 0 failed, 33 PL/pgSQL units opaque.
- **Pre-rehearsal review:** manual review of the 33 units, provisioning values, migration matrix, rehearsal plan, a zero-persistence
  `rehearse` plan added to the apply tool.

## Master execution order (this session)

1. Baseline: branch `milestone/m2-p0-environment`, base `b57151c`, working tree with uncommitted M2 work. Confirmed no `.env.local`,
   no database credentials, `postgres@4.1.1` present.
2. Scope decision: M3 to M11 (Excel ingestion, lifecycle, RSVP processing, Gemini, email, scheduler, capacity) are separate milestones that
   each need their own approval, and none can be verified without a database. They were **not** implemented. The submission documents say so.
3. Launched two read-only review agents in parallel: (a) application workflow and API gap review, (b) independent hostile review of the SQL.
   Documentation and integration stayed with the coordinating agent, so no two agents edited the same file.
4. Ran the full offline battery (results in `TEST-RESULTS.md`).
5. Workflow review result: capabilities 3, 4, 5 do not exist; 2 and 6 are demo-only; 1, 7, 8, 10 exist server-side and are unverified against a
   database; 9 partial. Recorded in `FEATURES-AND-WORKFLOWS.md`.
6. **Fix applied:** the PoC route cleared the workspace cookie with a substring match on the whole Cookie header, so an unrelated cookie
   whose name merely contained `bb_ws` could trigger it. Replaced by an exact cookie-name check (`hasWorkspaceCookie`), with tests.
7. **Test gap closed:** the route handler had no behavioural tests. Added 17 tests for the feature gate, same-origin rejection, 201/200/401/403/
   404/429/503/500 mapping, cookie flags, token hashing, malformed and expired tokens, and the envelope, with the database layer mocked.
8. The SQL review agent reported 3 Medium, 4 Low and several Info findings (no defect in grants, policies, definer functions, RLS, cascades,
   ledger order, bootstrap, seed or probes). **Fixed:** explicit `clock_timestamp()` for `created_at` and `last_seen_at` in provisioning,
   removal of an expired row that still holds a re-presented token hash, re-check of expiry after the sliding-expiry update in
   `resolve_workspace`, and an explicit `::"char"` cast in catalog audit A02. Regenerated artifacts and manifest, re-ran the grammar check.
   **Not fixed, needs approval:** role-level timeouts on `bb_app` (availability finding): it changes the role bootstrap and adds numeric
   values, and the bootstrap test forbids ALTER ROLE. Documented as open.
9. Re-ran the full battery on the final code: all pass (`TEST-RESULTS.md`). Updated the README status.
10. Wrote the submission package (nine documents) and the completion estimate.

## Examination build (final phase)

Scope decision reversed by the grading rubric: build the smallest complete working RSVP workflow rather than only documents.
Built: workbook parsing and validation (exceljs, server-side), the engine, rules, allocation, report and CSV (`lib/rsvp`), the interpretation contract with a
labelled deterministic reader and a Gemini adapter, three routes (`/api/v1/workbook/parse`, `/sample`, `/api/v1/interpret`), the evaluator page `/lab`, Vercel
configuration, an evaluation harness and browser tests. An independent agent wrote the evaluation corpus without reading the implementation; its 14 failures
were real (retractions and contradictions read as yes, a phone number read as a plus-one, a prompt-injection line read as a confirmation, recall gaps, a blank key)
and were fixed. The official template workbooks, found in Downloads, revealed that the 500-guest file lists 500 events, so an event chooser was added.
Not done: real email, Supabase persistence for the evaluator, live Gemini, deployment, and any change to frozen M0/M1 files, with two later exceptions explicitly authorised by the user: `next.config.ts` now redirects `/` to `/lab`, and `tests/e2e/smoke.spec.ts` expects that new root (ADR 0004). Final E2E: 42 passed.

## Publication

After explicit authorisation: pre-publication review (no secrets in the tree or history; no private datasets; screenshots regenerated from synthetic data only),
release commit, new GitHub repository created and pushed, made public, deployed to Vercel, live smoke test. The live test found one real defect ("Can't wait!" read as
unclear), fixed in a follow-up commit and redeployed; the final live run passed 28 of 28. See `LIVE-VERIFICATION.md`.

## Not done, on purpose

No connection to Supabase, no SQL executed, no apply-tool execute run, no migration or role change, no `.env.local`, no service-role key,
no Data API, no deployment, no commit, push, merge or rebase. M1 and M0 files untouched.
