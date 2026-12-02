# Supabase rehearsal runbook (disposable project only)

Status: **tooling written and proven on an in-process PostgreSQL. Never run against Supabase.** It needs your explicit authorization and a disposable project.

## What it does

`scripts/db/live-rehearsal.mjs` (library: `scripts/db/lib/live-rehearsal.mjs`) rehearses `db/live/20261201000100_bb_live_integration.sql` and its rollback on a database you can throw away:

| Stage                  | Checks                                                                                                                                                                                                                                                                                                                                 |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Preflight              | the migration is not already applied (or `--reset` rolls a previous attempt back first)                                                                                                                                                                                                                                                |
| Apply                  | the migration runs without error                                                                                                                                                                                                                                                                                                       |
| Objects and privileges | all fourteen `public.bb_live_*` functions exist, are `SECURITY DEFINER` with a pinned `search_path`; the ten tables exist with row level security; `service_role` can execute each function; **`anon`, `authenticated` and PUBLIC cannot**; no platform role has any privilege on the schema or tables                                 |
| Running as each role   | `anon` and `authenticated` are refused (permission denied) on every function and table; `service_role` can call the functions but cannot read the tables                                                                                                                                                                               |
| Behaviour              | event creation and duplicate refusal, roster persistence, inbound reply stored once and a repeat changing nothing, stale version refused, unknown guest rolled back, delivery insert/claim/finish rules, bulk insert, two reminder rounds and refusal of a third, closure, reopen refused, audit log append-only and free of addresses |
| Concurrency            | **8 parallel connections** racing: commits from one version (one winner), claims of one delivery (one winner), inserts of one key (one row), closes of one event (one closure)                                                                                                                                                         |
| Rollback               | refused while an event is active (nothing dropped), completes once every event is closed, harmless when repeated; the migration then applies again cleanly                                                                                                                                                                             |

It sends no email. Its test data uses reserved `.invalid` addresses and lives only in the `bb_live` schema, which the rollback removes. By default it ends with the migration applied and empty; `--final=rolled-back` leaves the project clean.

## The gates (same style as `scripts/db/apply.mjs`)

Nothing connects unless **all** of these hold:

- `--execute` and `--confirm=<token>`. The token is printed by the dry run and is derived from the exact up and down scripts: change either and it changes. The environment cannot supply it.
- `BB_OWNER_DATABASE_URL`: the owner role through the **session pooler** (`postgresql://postgres.<ref>:<password>@<host>.pooler.supabase.com:5432/postgres`).
- `BB_ALLOWED_PROJECT_REF`: the 20-character reference of the **disposable** project.
- Refused if that reference equals the project in `SUPABASE_URL` (the application's own project), or if `NODE_ENV` or `VERCEL_ENV` is `production`.

It never prints a password or a connection string.

## Steps

1. **You** create a disposable Supabase project (free tier is fine) and authorize the rehearsal in writing.
2. Put `BB_OWNER_DATABASE_URL` and `BB_ALLOWED_PROJECT_REF` in your own env file for that project. They must not be the production credentials.
3. Dry run (connects to nothing): `node --env-file=<your-env-file> scripts/db/live-rehearsal.mjs`. Read the plan and copy the token.
4. Run: `node --env-file=<your-env-file> scripts/db/live-rehearsal.mjs --execute --confirm=<token>`. Expect `REHEARSAL PASSED` and exit code 0.
5. If a step fails, the output names it. Fix the cause, then re-run with `--reset` (refused while an event is active).
6. Review the result. Only then plan the same migration for the real project (see `RELEASE-PLAN.md`).

## What this does not prove

PGlite proves the SQL. A rehearsal on a real Supabase project additionally proves the platform roles and default privileges, the owner connection, and parallel connections through the pooler. It still does not exercise the Supabase API layer (PostgREST) that the application uses at runtime; the first end-to-end call through `supabase.rpc` happens in the deployed preview with `LIVE_STORE=supabase` (step 3 of the production steps in `RELEASE-PLAN.md`).
