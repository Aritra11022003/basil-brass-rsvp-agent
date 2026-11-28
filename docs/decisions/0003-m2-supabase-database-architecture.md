# ADR 0003: M2 Supabase-only database and security architecture

Status: implemented offline, awaiting architecture and security review. Not applied to any database.

## Decisions

- Supabase Free is the sole PostgreSQL environment. No local database, no disposable-database harness.
- Private schema `bb`, restricted role `bb_app`, server-side `postgres` driver through the shared pooler, Data API disabled,
  service-role key never used.
- Migrations are plain sources compiled to ONE `DO` statement per migration with one `EXECUTE` per statement
  (docs/database/migrations.md). The ledger is inserted last inside the same atomic unit. Rehearsals are the same artifact
  plus one deliberate exception.
- Constraints follow the governing sources and the real workbook: no uniqueness on email (duplicates are warnings),
  `rsvp_window_minutes > 0` with no upper bound, no gap-versus-window rule, no plus-one cap, `vip` and `rsvp_status`
  without defaults, status values not constrained (M4 owns the lifecycle), template protected by privilege, RLS and triggers.
- Audit is structured and PII-free: registry-governed action and entity codes, ids and counters only, no free text, JSON or IP.
- Provisioning: a row lock on the single config row serialises creation, with a global cap, a creation-rate limit and a
  bounded lock wait. Config values are PLACEHOLDERS and NOT APPROVED.
- `bb.get_provisioning_state()` and `bb.release_workspace()` are not added.

## Corrections recorded

- An earlier statement that DDL cannot appear directly in a PL/pgSQL block was too strong: PostgreSQL allows any no-row
  command there. `EXECUTE` strings are used for other reasons (resilience to naive client-side splitting, opacity).
- `bb_app` cannot read `provisioning_config`, so tests cannot check the environment label. The allow-listed project
  reference is the project check for automated tests, and the label is used by owner tooling.

## Deviations and flags

- `supabase/seed.sql` is a single file (per decision) with versioning in database metadata and in the file's content.
- The M0 environment files (`lib/config/env.ts`, `.env.example`, `docs/environment.md`) are untouched. The unused
  `SUPABASE_SERVICE_ROLE_KEY` variable still exists in the M0 schema and should be removed with explicit approval.
- `postgres` is a pinned dev dependency. It must be promoted to a runtime dependency before any deployment, and only after
  the pooler smoke tests pass. A test pins its current provisional state.
- A gated owner-side tool (`scripts/db/apply.mjs`) was added so one written approval enables all remaining steps. It is
  untested against a database. It is a dry run unless `--execute`, a valid owner URL and a per-run `--confirm=<token>` bound to the artifact checksums are present. A
  strict URL pattern plus explicit driver options prevent the driver's own URL parser from redirecting the connection.

## Addendum: migration sources moved to `db/migrations` (closes review finding D6)

Supabase's CLI (`db push`) and Branching (GitHub integration) auto-discover and run every file in `supabase/migrations`
that has no history entry, and the plain sources are valid SQL without our guards, ledger, hardening or postconditions.
A documentation warning is not a control, so the five sources now live in `db/migrations` (same names, timestamps and
byte-identical contents, verified by hash before and after the move). A guard fails `npm run db:check`, a unit test and the
apply tool's integrity check if any file exists under `supabase/migrations`.

Decisions recorded: no `supabase/config.toml` is created. The directory no longer holds anything for Branching to run, and a
hand-written partial config of unverified validity could suggest that `db push` is disabled, which the documented
`db.migrations.enabled` option does not claim (it is documented for Branching only). `supabase/seed.sql` remains in the CLI's
seed location (read by `db reset` against a local database and by Branching on preview branches); it is idempotent and
guarded.

SQL validation: see the second addendum below.

## Addendum: PostgreSQL 17 grammar validation with libpg-query

Decision: add `libpg-query` 17.8.3 (exact pin, devDependency only; transitive dev dependency `@pgsql/types` 17.6.2) so every SQL unit is
grammar-checked offline against the PostgreSQL 17 grammar (17.7 at this release; the target database is 17.12). No embedded database,
Docker or server was used. The package is a WASM build of PostgreSQL's parser with no install scripts, and exposes only
`parse`/`parseSync`/`loadModule` in the pg17 line.

What it can and cannot establish is recorded in `docs/database/README.md`. In short: statement grammar is verified, extraction is independently
verified, PL/pgSQL bodies are opaque and reported UNVERIFIED (no PL/pgSQL parser exists in the pg17 package), and parser success does not
prove execution correctness. A PostgreSQL rehearsal remains mandatory. The validation command fails closed when the parser is missing,
broken, or not a 17.x release.

## Addendum: pre-rehearsal review and the `rehearse` plan

A manual review of all 33 opaque PL/pgSQL units found no defect and is recorded in `docs/database/pre-rehearsal-review.md` (status:
manually reviewed, not parser-verified, not executed). One structural weakness was found in the apply flow: rehearsing each artifact
immediately before applying it persists migration 100 before migration 200 has ever run. The tool therefore gains a `rehearse`
plan that executes the whole chain (bootstrap, migrations, seed, audit, probes in savepoints, login-verifier check) inside one
transaction that it always rolls back, verified by a database fingerprint that now also covers role attributes, memberships and ACLs.
The application client also pins `channel_binding`. Numeric provisioning values remain unapproved placeholders, and no purge
scheduler exists; both are listed as decisions before any real apply.
