# Database and security (milestone M2)

Supabase Free is the only PostgreSQL environment (project `basil-brass-m2-test`, PostgreSQL 17, Mumbai, Data API
disabled). There is no local database. Application access is server-side only, as the restricted role `bb_app`,
through the shared pooler. The service-role key and the Data API are never used.

## Status of every claim

| Claim                                                                                               | Status                                                                                                    |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Migration lint, builder, artifact generation, drift check                                           | **Verified** (unit tests, `npm run db:check`)                                                             |
| Quoting structure of every artifact (one top-level statement, one statement per `EXECUTE`)          | **Verified** lexically, not by PostgreSQL                                                                 |
| SQL grammar and semantics of migrations, functions, probes, audit                                   | **Implemented, not externally verified** (no database and no offline SQL parser available)                |
| Atomicity and zero-persistence rehearsal                                                            | **Implemented, not externally verified** (argued from documented PostgreSQL semantics, see migrations.md) |
| Template totals equal the M1 fixture (30/17/9/4, 16 plus-ones, 46/48 seats)                         | **Verified** on the data model. In-database fidelity: not externally verified                             |
| Capability-token, cookie, origin, envelope, pooler-URL and test-target logic                        | **Verified** (unit tests)                                                                                 |
| Transaction mutex (no pipelining), leak tripwire, typed errors                                      | **Verified** with a fake driver. Behaviour through the real pooler: not externally verified               |
| PoC route disabled by default; route behaviour with and without a database                          | **Verified** against a running production build                                                           |
| No credential reaches browser bundles                                                               | **Verified** (sentinel scan of `.next/static`, scanner negative-controlled)                               |
| M1 untouched and fully working                                                                      | **Verified** (frozen paths diff empty, 32 E2E tests pass)                                                 |
| Role bootstrap, grants, RLS, definer functions, seed, probes, audit on Supabase                     | **Blocked**: needs an authorised owner connection (see runbook.md)                                        |
| Pooler compatibility (`prepare:false`, transaction-local context, no leakage, pipelining behaviour) | **Blocked**, suite implemented in `tests/integration/db/pooler.test.ts`                                   |
| Numeric provisioning limits (cap, rate, expiry)                                                     | **Deferred**: placeholders only, not approved                                                             |
| PostgreSQL 15                                                                                       | **Deferred**                                                                                              |
| Cap and rate exactness, expiry, purge race, lock-held, mid-clone failure                            | **Deferred or owner-run**, see testing.md                                                                 |

## Map

- `db/migrations/*.sql` plain, reviewable sources (statements separated by `--@@`). They deliberately live OUTSIDE `supabase/migrations/`, which the Supabase CLI and Branching auto-discover.
- `supabase/apply/*` generated single-statement artifacts: `*.apply.sql`, `*.rehearsal.sql`, bootstrap, `CHECKSUMS.txt`.
- `supabase/seed.sql` generated, idempotent, versioned template (data only).
- `supabase/probes/*.probe.sql` owner-run, rollback-only constraint and template probes.
- `supabase/audit/*.sql` read-only catalog audit and platform diagnostic.
- `scripts/db/` builder, generator, apply tool, SCRAM helper. `npm run db:build` / `npm run db:check`.
- `lib/database`, `lib/security`, `lib/errors`: server-only data access and security primitives.
- `app/api/v1/poc/workspace`: proof-of-concept route, **off unless `POC_ROUTES_ENABLED=true`**.

See [pre-rehearsal-review.md](pre-rehearsal-review.md) (33-unit PL/pgSQL review, policy values, first-rehearsal plan), [migrations.md](migrations.md), [security-model.md](security-model.md), [testing.md](testing.md), [runbook.md](runbook.md).

## Offline SQL grammar validation (`npm run db:validate-sql`)

- **Parser:** `libpg-query` 17.8.3, pinned as a **devDependency only** (WASM build of PostgreSQL's own parser, grammar 17.7, no
  install scripts, MIT). It is absent from production dependencies and from client bundles (checked by `npm ls --omit=dev` and the bundle scan).
- **Target database:** PostgreSQL 17.12. The parser's grammar is the 17 major line (17.7 at this release); the grammar does not
  differ between 17 minors for the constructs used, but that is an inference, not a test.
- **What it validates:** that the PostgreSQL 17 grammar accepts each unit **as exactly one statement**: the outer `DO`
  statements, every `EXECUTE` statement inside them, `language sql` function bodies, the `require`/`assert` conditions, the migration source
  statements, the probe cases (placeholders substituted), the audit and diagnostic SELECTs, and role/revoke statements embedded literally in
  PL/pgSQL (heuristic extraction, labelled as such).
- **Extraction is independently checked:** raw dollar-tag counts must equal the extracted units, statement numbering must be consecutive,
  every extracted statement must equal its migration-source statement after whitespace normalisation, apply and rehearsal statements must
  match, the ledger insert must be last, and every SQL file in the SQL directories must be accounted for.
- **What stays opaque (reported UNVERIFIED, never skipped):** every PL/pgSQL body, i.e. each `DO` block and each plpgsql function body.
  To the SQL grammar they are dollar-quoted strings, and the pg17 package has no PL/pgSQL parser (`parsePlPgSQL` exists only from
  `libpg-query` pg18, which targets a different major version). The test suite proves this: a plpgsql body that is not PL/pgSQL
  at all still parses.
- **Why parser success is not execution correctness:** it cannot know whether objects exist, whether the owner may create them, `search_path`
  resolution, constraint and trigger behaviour, transaction and rollback semantics, or Supabase platform behaviour. A rehearsal on PostgreSQL
  (the rollback-only artifacts) is still required before anything is applied.
- **Fails closed:** a missing, broken or non-17 parser exits 3 ("NOT RUN"), a unit that fails to parse or an extraction inconsistency exits 1.
