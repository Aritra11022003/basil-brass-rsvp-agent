# Release plan for the live-email and RSVP integration

Status: **prepared, nothing committed, pushed or deployed.** HEAD is `71a7f89` (the released dashboard design). The working tree holds three kinds of uncommitted work that were developed in sequence and must be released separately:

1. **Phase 3 foundations** (written earlier, never committed): design documents, the delivery outbox, the scheduler, request signatures, Gemini retry hardening.
2. **Live integration backend**: Resend, the inbound endpoint, the live service, Supabase storage and migration, rehearsal tooling, readiness report.
3. **Dashboard and documentation**: the Live Events screen, its read-only routes, and the integration documents.

Never commit: `private/` (stray screenshots), `docs/screenshots/*` (evidence images; add only if you want them), `.env.local` and any credential.

## Commit plan

Each state below was rebuilt in a scratch copy of the repository and tested before this plan was written (results at the end).

### Commit 1: Phase 3 foundations

Files: `docs/production/PROGRESS.md`, `docs/production/SECURITY-REVIEW.md`, `docs/production/PHASE3-*.md`, `docs/production/phase3/`, `lib/email/{types,outbox,providers}.ts`, `lib/scheduler/*.ts`, `lib/security/signatures.ts`, `lib/rsvp/gemini.ts`, `tests/evaluation/eval-gemini-adapter.test.ts`, `tests/unit/{dependency-triage,email-delivery,gemini-resilience,phase3-proposal,scheduler,signatures}.test.ts`, and from `package.json` only the `overrides.uuid` entry.

Two of those files, `lib/email/types.ts` and `lib/email/outbox.ts`, were later extended by the integration. To commit their Phase 3 versions, reverse the integration's changes with the patch kept in this repository:

```bash
git apply -R docs/integrations/release/phase3-shared-files.patch   # types.ts and outbox.ts back to their Phase 3 content
```

(Verified: applying it in reverse reproduces the original Phase 3 files byte for byte.) Stage commit 1, commit, then re-apply the patch (`git apply docs/integrations/release/phase3-shared-files.patch`) before commit 2. For `package.json` use `git add -p` to take only the `overrides` block, then regenerate the lock file for that state with `npm install --package-lock-only` and stage `package-lock.json`.

### Commit 2: live integration backend

Files: `lib/email/{recipients,resend-sdk,service}.ts` and the integration changes to `lib/email/{types,outbox}.ts`, `lib/integrations/` (everything except `live-summary.ts`, including `ops-store.ts`, `inbound-filter.ts`, `provider-webhook.ts`), `app/api/v1/integrations/{inbound-rsvp,events,readiness,resend-webhook,tick}/`, `db/live/`, `scripts/db/live-rehearsal.mjs`, `scripts/db/lib/live-rehearsal.mjs`, `lib/config/env.ts`, `.env.example`, `tests/unit/{live-email-integration,inbound-rsvp-route,supabase-store,readiness,inbound-filter,resend-webhook}.test.ts`, `tests/integration/{live-store-pglite,live-rehearsal,live-ops-store}.test.ts`, `tests/unit/db-security-static.test.ts` (the approved, narrow exception), and in `package.json` the dependencies `resend` and `@supabase/supabase-js`, the devDependency `@electric-sql/pglite`, and the script `db:live-rehearsal`. Regenerate the lock file (`npm install --package-lock-only`).

### Commit 3: dashboard and documentation

The dashboard commit also carries the tests that read the dashboard's summary or routes (`live-safeguards`, `tick-route`). Files: `components/console/pages/live.tsx`, `app/lab/live/`, the `Live Events` entry in `components/console/shell.tsx`, `app/api/v1/integrations/live/`, `lib/integrations/live-summary.ts`, `LIVE_VIEW_SECRET` in `lib/config/env.ts` and `.env.example` (if you split by hunk), `tests/unit/{live-summary,live-safeguards,tick-route}.test.ts`, `tests/integration/live-end-to-end.test.ts`, `tests/e2e/live.spec.ts`, `tests/e2e` entry in the `test:e2e` script, and `docs/integrations/` (this folder).

Suggested messages: `feat: Phase 3 foundations (delivery outbox, scheduler, signatures, Gemini retries)`, `feat: live email integration (Resend, inbound RSVP, Supabase storage)`, `feat: Live Events dashboard and integration documentation`.

### Added after the scratch-copy verification (assignment of each file to a commit)

These changes came after the three states above were tested. Each file belongs to the commit shown; these additions are now included in all three stages, each of which was rebuilt and tested independently in a scratch repository (see "Verification status" below).

| Change                                                                                | Files                                                                                                                                                                     | Commit |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Tick-only secret `TICK_ONLY_SECRET` (the only credential the tick accepts)            | `app/api/v1/integrations/tick/route.ts`, `TICK_ONLY_SECRET` hunks in `lib/config/env.ts`, `.env.example`, `lib/integrations/readiness.ts`, `tests/unit/readiness.test.ts` | 2      |
| Single-recipient live test command                                                    | `scripts/email/live-test-email.mjs`, `scripts/email/lib/live-test.mjs`, `tests/unit/live-test-email.test.ts`                                                              | 2      |
| Display-name `From` accepted (matched on the address) and the local inbound rehearsal | `lib/integrations/live-service.ts` (one line), `scripts/email/inbound-local-test.mjs`                                                                                     | 2      |
| Tick-secret tests and the Mihir contract test                                         | `tests/unit/tick-route.test.ts`, `tests/unit/mihir-handoff-contract.test.ts`                                                                                              | 3      |
| Documents                                                                             | `docs/integrations/{MIHIR-HANDOFF,RESEND-LIVE-PREFLIGHT}.md` and edits to the other integration documents                                                                 | 3      |

`LIVE_VIEW_SECRET` and `TICK_ONLY_SECRET` share hunks in `lib/config/env.ts` and `.env.example`; use `git add -p` to put the tick-secret lines in commit 2 and the view-secret lines in commit 3, or simply put both in commit 2 (harmless, a few lines).

### Verification status

**All three commit stages have been independently rebuilt from `71a7f89` in a scratch repository and tested (2 December 2026).** Stage 1 is the Phase 3 foundations only; stage 2 adds the live backend on top; stage 3 adds the dashboard and documentation and equals the working tree.

| Stage | Prettier | Lint | Typecheck | Unit                  | Integration        | Evaluation | DB check | Build and boundary scan | E2E       |
| ----- | -------- | ---- | --------- | --------------------- | ------------------ | ---------- | -------- | ----------------------- | --------- |
| 1     | clean    | 0    | clean     | 605 passed, 3 skipped | skipped (database) | 561        | OK       | OK                      | not run   |
| 2     | clean    | 0    | clean     | 801 passed, 3 skipped | 45 passed          | 561        | OK       | OK                      | 43 passed |
| 3     | clean    | 0    | clean     | 850 passed, 3 skipped | 46 passed          | 561        | OK       | OK                      | 49 passed |

Also verified: no stage-1 file imports `resend`, `@supabase/supabase-js` or `@electric-sql/pglite`; every import in the final tree is a declared dependency; no commit contains `.env*`, `private/`, screenshots or credential-shaped strings; reverting the three commits in reverse order restores the starting tree exactly. The client-bundle sentinel scan (needs `BB_SCAN_SENTINEL`) was not re-run in this pass. Homepage photographs were checked in the rendered build at 1024, 768 and 375 px, and all four return 200 in production.

### Release script

`docs/integrations/release/kit/release.sh` creates the three local commits (it never pushes or deploys). It refuses to run unless `HEAD` is `71a7f89` and nothing is staged. The kit holds the exact file assignment for each commit (`c1.files`, `c2.files`, `c3.files`) and the `package.json` and lock file for stages 1 and 2 (stage 3 uses the working copies). A dry run in a throwaway copy produced commits whose file lists and contents matched the tested stages.

## Dependencies, separated

| Change                                                          | Belongs to         |
| --------------------------------------------------------------- | ------------------ |
| `overrides.uuid ^11.1.1`                                        | Commit 1 (Phase 3) |
| `resend ^6.41.0`, `@supabase/supabase-js ^2.120.0` (runtime)    | Commit 2           |
| `@electric-sql/pglite ^0.6.1` (dev only, runs the SQL in tests) | Commit 2           |
| Scripts `db:live-rehearsal`                                     | Commit 2           |
| `test:e2e` gains `tests/e2e/live.spec.ts`                       | Commit 3           |

`npm audit` reports one critical finding in `cross-spawn` (a Windows-only advisory in dev tooling: eslint and shadcn). It is not introduced by these dependencies.

## Security controls: what changed

The service-role key and `supabase-js` are used by exactly one server-only module (`lib/integrations/runtime.ts`). The static security test's exception lists exactly that file, one test file and the one package, and a second test fails if the list grows or if an exempt file does not need the exemption. Everything else is still scanned. Other code refers to the key only through that module (`LIVE_STORE_ENV`, `describeLiveStore`), so no other file names it. A build with a sentinel value as the key found it in no client or server output.

## Verification results

| State                | Typecheck | Lint     | Unit                                     | Integration | Evaluation                                  | Build                                  | E2E       |
| -------------------- | --------- | -------- | ---------------------------------------- | ----------- | ------------------------------------------- | -------------------------------------- | --------- |
| Commit 1 (Phase 3)   | clean     | 0 errors | 605 passed, 3 skipped; Gemini adapter 27 | n/a         | n/a                                         | n/a                                    | n/a       |
| Commit 2 (backend)   | clean     | 0 errors | 780 passed, 3 skipped                    | 45 passed   | not rerun after this phase (unchanged code) | passed                                 | 43 passed |
| Commit 3 (full tree) | clean     | 0 errors | 814 passed                               | 46 passed   | 561 passed (assignment 452, ZIP 25)         | passed, boundary and sentinel scans OK | 49 passed |

Integration runs skip 33 older database tests that need a live database (as before) and list 5 `todo` items.

## Production steps (in order; each needs your approval)

1. **Review** `db/live/20261201000100_bb_live_integration.sql` and its rollback.
2. **Authorize and run the rehearsal** on a disposable Supabase project (`SUPABASE-REHEARSAL.md`). Expect `REHEARSAL PASSED`.
3. **Release commits 1 to 3** to a Vercel preview with live sending **off** (`EMAIL_SEND_MODE` unset). The new routes answer 503 until configured; the existing app is unchanged.
4. **Apply the migration to the real project** (Supabase SQL editor, as owner), then verify the function count and that `anon` cannot execute (`RESEND-AND-INBOUND-RSVP.md` section 7.4).
5. **Set server-only variables** on Vercel: `LIVE_STORE=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `INBOUND_RSVP_SECRET`, `LIVE_ADMIN_SECRET`, `LIVE_VIEW_SECRET`, `TICK_ONLY_SECRET` (four different 24+ character values), then redeploy.
6. **Check readiness**: `GET /api/v1/integrations/readiness` with the operator secret. Resolve every blocker it lists.
7. **Prepare Resend**: account, verified sending domain (SPF, DKIM, DMARC), API key, sender address; then `?dns=1` on the readiness call.
8. **Register the Resend webhook** (`/api/v1/integrations/resend-webhook`; bounce, complaint and suppression events), set `RESEND_WEBHOOK_SECRET`, and send a Resend test event to confirm the payload shape.
9. **Get Mihir's answers** (`MIHIR-AUTOMATION-CHECKLIST.md`): how event ids and message ids arrive, that headers are passed, the monitored reply address and his ability to receive mail there. Only then set `REPLY_TO_EMAIL`.
10. **Choose and start the scheduler** (`RESEND-AND-INBOUND-RSVP.md` 7g) and confirm the heartbeat on the Live Events screen.
11. **First live test**: `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `EMAIL_ALLOWLIST` containing only your own addresses, then `EMAIL_SEND_MODE=live`. Run a one-event test whose guests are you; verify invitations, a reply through the automation, the acknowledgement, a reminder, closure, and the Live Events screen.
12. **Widen** the allowlist step by step; use `*` only when the test passes and bounce handling exists.

## Rollback

- Stop sending: unset `EMAIL_SEND_MODE` (back to simulated) and redeploy.
- Stop the integration: unset `LIVE_STORE` (events then live in memory) or the secrets (routes answer 503).
- Remove the database objects: run `db/live/...down.sql` (refused while any event is active; destroys all live data, so back up first).
- Revert code: revert the three commits in reverse order; nothing outside this feature depends on them.
