# Testing on Supabase Free (no local database)

The two proposed test-only functions (`get_provisioning_state`, `release_workspace`) are **not** added.

## Tiers

1. **Static and unit** (no database, run everywhere): migration lint and builder, artifact drift and structure, seed versus
   the M1 fixture, token/cookie/origin/envelope/pooler-URL/test-target logic, the transaction helper with a fake driver,
   the service-role and Data API prohibition, secret-scan logic. `npm run test:unit`, `npm run db:check`.
2. **Integration as `bb_app` only** (`tests/integration/db`, needs `TEST_DATABASE_URL` and `TEST_ALLOWED_PROJECT_REF` in the
   git-ignored `.env.local`). Without them the suite reports **NOT RUN** (skipped tests are not passed tests). A fail-closed
   target guard allows only `bb_app.<allow-listed ref>` through `*.pooler.supabase.com`.
3. **Owner probes** (`supabase/probes`, `supabase/audit`): each probe is one `DO` statement that ends in a deliberate
   `RAISE EXCEPTION 'BB_PROBE_RESULT pass=N failures=[...]'`, so nothing persists whatever the editor does.

## What each tier covers

| Area                                                                                                                                                                                   | Where                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Constraints accept/reject (blank, non-positive, duplicates, padded or mixed-case values, window 1440, gap >= window, plus-ones NULL/large, wrong workspace), cascades, audit retention | Owner probe `constraints`                                      |
| Template UPDATE/DELETE/INSERT blocked, clone fidelity, template untouched by cloning, purge removes only expired rows                                                                  | Owner probe `template`                                         |
| RLS enabled everywhere, PUBLIC and platform roles hold nothing, `bb_app` attributes and exact privileges, definer functions pinned and static, audit columns, no email index           | `catalog-audit.sql` (owner or `bb_app`)                        |
| A cannot read B, DML/DDL/SET ROLE/row_security denied, token resolve, idempotent provisioning, search-path attack, known limitation                                                    | `security.test.ts` as `bb_app`                                 |
| Pooler: P1 basics, P2 transaction-local setting, P3/P3b no leakage, P4 sequential correctness, P6 reuse, P7 failure isolation                                                          | `pooler.test.ts`                                               |
| P5 pipelining and P8 plaintext connection                                                                                                                                              | **Characterisation only**, recorded and never asserted as safe |

## Limited or deferred because the two functions are absent

- Tests cannot read the live-workspace count or the configuration. They rely on known limits set by the owner and a
  verified zero-live baseline, and fail with a baseline diagnosis if the cap is reached earlier than expected.
- No per-test cleanup: tests reuse two workspaces per run. Expiry frees the cap automatically (the cap counts only
  unexpired workspaces), and the owner can purge or run the exact-id cleanup.
- Cap exactness, rate exactness, token expiry and sliding extension need dedicated owner-set profiles and minutes of waiting:
  recorded as `it.todo`, not run.
- Provisioning racing a purge, lock-held `PROVISIONING_BUSY`, and mid-clone failure rollback need an owner session:
  owner probe or manual, deferred.
- Own-workspace deletion by tests is not testable (the feature does not exist).
- A from-empty rebuild is not tested (the rebuild script is not implemented). "Applies in order on the baseline project"
  replaces "executable from an empty database".
- PostgreSQL 15 and long idle-timeout behaviour are deferred.

## Cleanup strategy

1. Expiry is primary (short initial lifetime frees the cap).
2. Tests print the ids of workspaces they created (never tokens).
3. Owner exact-id cleanup: delete only listed non-template ids, assert the deleted count equals the list length, rehearse first.
4. Crashed runs: purge expired workspaces, or a created-at-window cleanup with the same guards.
5. Never an unscoped delete.

## The test-target guard

Tests run only when the URL user is `bb_app.<ref>`, the ref equals `TEST_ALLOWED_PROJECT_REF`, the host is a shared pooler
host and TLS is not disabled. Anything else fails closed. Because `bb_app` cannot read the configuration table, the
environment label cannot be checked from tests: the allow-listed project reference is the project check, and the label is
used by owner-side tooling.
