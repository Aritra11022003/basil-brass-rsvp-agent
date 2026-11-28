# Runbook: applying to the Supabase test project

Nothing here has been run. Applying changes the live database and creates a role, which needs explicit written approval.

## The minimum user action

Create `.env.local` (git-ignored) with two lines, and never paste the values anywhere else:

```
BB_OWNER_DATABASE_URL=<session-pooler connection string for the owner role, port 5432>
BB_ALLOWED_PROJECT_REF=<the 20-character project reference>
```

Run the tool without `--execute`. It prints a **confirmation token** that is bound to the exact reviewed artifact set
(a hash of `supabase/apply/CHECKSUMS.txt`, whose entries the tool also verifies against the files on disk). Your
approval is passing it on the command line, per run:

```
node scripts/db/apply.mjs all --execute --confirm=<token>
```

Environment variables, including a leftover `BB_APPLY_APPROVED`, are never an approval. Change any artifact and the
token changes. Without `--execute` it is a dry run that connects to nothing. It refuses anything that is not exactly
`postgresql://postgres.<ref>:<password>@<host>.pooler.supabase.com:5432/postgres` (optionally `?sslmode=require`; `verify-ca` and `verify-full` are refused because the tool cannot verify the server certificate, so it never pretends to): query
strings, host lists and port overrides are rejected because the driver would interpret them differently from the
validator. The driver is given explicit host/port/user/password options, never the raw string. It never prints a
password or URL.

## First database operations: use `rehearse` before anything is applied

The per-plan flow below rehearses each artifact right before applying it, so migration 100 is persisted before migration 200 has
ever run. Use the `rehearse` plan first:

```
node scripts/db/apply.mjs diagnostic --execute --confirm=<token>
node scripts/db/apply.mjs rehearse --execute --confirm=<token>
```

`rehearse` runs bootstrap, all five migrations, the seed, the catalog audit, both probes (in savepoints) and a login-verifier check
inside ONE transaction that the tool always rolls back, then compares a database fingerprint (counts and hashes of roles, memberships,
bb objects and ACLs) before and after. It applies nothing and cannot be combined with plans that do. It cannot test a real `bb_app`
login through the pooler (the role does not outlive the transaction), concurrency, or platform behaviour after a real commit. The
full sequence, evidence and limits are in [pre-rehearsal-review.md](pre-rehearsal-review.md).

## What it does, in order (each artifact is rehearsed first, then applied)

0. `rehearse` (separate, see above) applies nothing.
1. `diagnostic` (optional) read-only platform inspection.
2. `bootstrap` creates only `bb_app` (NOLOGIN, no password, no grants). Fails closed on an existing role with unexpected
   attributes. If the owner lacks CREATEROLE this stops and presents options.
3. `migrate` applies pending migrations in order, verifying the ledger checksum after each.
4. `label` sets `environment_label` to `m2-test` once.
5. `seed` applies template version 1 (idempotent, refuses drift).
6. `probes` runs the rollback-only constraint and template probes.
7. `audit` runs the catalog audit and stops if any check fails. Only after that:
8. `login` generates the `bb_app` password locally, sets it through a SCRAM verifier (plaintext never enters the SQL
   history), and writes `TEST_DATABASE_URL`, `TEST_ALLOWED_PROJECT_REF` and `DATABASE_URL` to `.env.local` (mode 600).
9. The audit is repeated once after login.

Then `npm run test:integration` runs the `bb_app` suites, including the pooler compatibility suite.

## Manual alternative (no credentials on disk)

Paste the generated artifacts into the SQL Editor one at a time, always rehearsal first: bootstrap, then each
`supabase/apply/<version>.rehearsal.sql` then `.apply.sql`, then `supabase/seed.sql`. Run `supabase/probes/*.sql` and
`supabase/audit/catalog-audit.sql` and read the result or the `BB_PROBE_RESULT` error text.

## Stop conditions

Stop and present options if: the owner cannot create the role, the pooler rejects `bb_app` or the SCRAM secret, the
transaction-local context is not visible or leaks, prepared-statement errors appear, a catalog audit check fails, a
concurrency check overshoots, or the project asks for payment.

## After an editor error or timeout

The statement is all-or-nothing, but the client may not know which. Run `select version from bb.schema_migrations`
(or `to_regnamespace('bb')` for the first migration) before retrying. A retry of an applied migration fails closed.

## Why the sources are in `db/migrations`, not `supabase/migrations`

Per the Supabase documentation, `supabase db push` and the GitHub integration / Branching run every file in
`supabase/migrations` that has no history entry. The sources contain valid SQL, and the guards, ledger, hardening and
postconditions exist only in the generated artifacts, so a file there would run without them. The sources therefore live
in `db/migrations`. A guard (`npm run db:check`, a unit test and the apply tool's integrity check) fails if any file exists
under `supabase/migrations`. `supabase/seed.sql` is still read by `supabase db reset` (local database by default); it is
idempotent and guarded, and only the artifacts in `supabase/apply/` are meant to be applied to a hosted project.

## Integrity and rehearsal guarantees enforced by the tool itself

- Every file the tool can execute or parse (migration sources, apply and rehearsal artifacts, seed, probes, both audit
  files) is read once, hashed against `CHECKSUMS.txt` and served from memory. Symlinks, traversal, unlisted or missing files
  and an unsorted or malformed manifest all stop the run before any connection.
- Each artifact must be exactly one top-level `DO` statement without transaction control. A rehearsal must equal its apply
  artifact plus exactly one rehearsal exception.
- Rehearsals and probes run inside a transaction that the **tool** always rolls back, so even an artifact that lost its
  deliberate exception cannot persist. Before and after each rehearsal the tool compares a database fingerprint.
- Interrupted login set-up: if the run stops after the credentials were written but before the role was altered, remove the
  three generated lines from `.env.local` and rerun `login`. A failed alter or post-login audit restores the file and, if
  needed, sets `bb_app` back to NOLOGIN.

## Offline SQL validation before any rehearsal

```
npm run db:validate-sql
```

Run it after `npm run db:build`. It uses the pinned `libpg-query` 17.8.3 (PostgreSQL 17 grammar, dev-only) and parses every statement
unit offline, with no connection. Exit 0 means every required unit was accepted by the grammar and extraction was consistent. It does **not** mean the SQL
will run: PL/pgSQL bodies remain UNVERIFIED (opaque to the parser) and semantics need the PostgreSQL rehearsal that the apply tool performs
first, rolled back by the tool. Parser success is a prerequisite for a rehearsal, never a substitute for it.
