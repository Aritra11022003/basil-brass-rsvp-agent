# Database and security

**Headline:** the database layer is implemented, reviewed and checked **offline only**. Nothing was applied to or run against any
database. Statuses: **VERIFIED OFFLINE** (a check that ran covers it), **MANUALLY REVIEWED** (read, not executed), **UNVERIFIED**
(no evidence), **BLOCKED** (needs an owner connection that does not exist).

Detailed companions: `docs/database/` (README, migrations, security-model, testing, runbook, pre-rehearsal-review) and ADR 0003.

## 1. Design

- Private schema `bb` in Supabase PostgreSQL 17. Eight tables: workspaces, events, guests, audit_action, audit_entity_type, audit_log,
  provisioning_config, schema_migrations (ledger).
- Application role `bb_app` (NOLOGIN until enabled, no superuser, no create-db, no create-role, no bypass-RLS, no memberships, owns nothing).
  It has SELECT on `events` and `guests` and EXECUTE on exactly five functions. No DML, no DDL, no access to workspaces, audit,
  configuration or the ledger.
- Row-level security is enabled on all eight tables, with policies for `bb_app` only. Write policies exclude the template workspace.
- Nine functions in `bb`: four SECURITY DEFINER (`is_template_workspace`, `template_workspace_id`, `resolve_workspace`, `create_workspace_from_template`) and five invoker (two helpers, two template-protection trigger functions, and the owner-only purge). All pin `search_path = pg_catalog, pg_temp` and there is no dynamic SQL in any definer function. `bb_app` may execute exactly five of them.
- Template workspace (synthetic, versioned, content-hashed) is immutable through privileges, RLS and triggers.
- Capability-token workspaces: 256-bit random token, only the SHA-256 hash stored, HttpOnly SameSite=Lax cookie, server-side expiry.
- The Supabase service-role key and the Data API are never used. Database access is server-side only.

```mermaid
flowchart TD
  subgraph Server["Next.js server only"]
    R["route (flag, origin check)"] --> L["lib/database (serialised transactions, leak tripwire)"]
  end
  L -->|"bb_app, parameterised, set_config(...,true)"| F["5 EXECUTE grants + SELECT events/guests"]
  F --> T[("bb.* tables, RLS on all")]
  Owner["owner role (tool only)"] -->|"migrations, seed, purge"| T
```

## 2. Migrations and execution safety (VERIFIED OFFLINE unless noted)

- Five reviewed sources in `db/migrations` compile to one atomic `DO` statement each (guard, one `EXECUTE` per statement, postconditions,
  ledger insert last) plus a rehearsal twin that aborts on purpose. Generated files match their sources (`npm run db:check`).
- The owner-side apply tool is gated: dry run by default, `--execute --confirm=<token>` needed, strict owner-URL validation (host, port,
  database, user, no query string), every file read once and hash-checked against a manifest, structure-checked, rehearsals run inside a
  transaction the tool always rolls back, a database fingerprint compared before and after, login enabled only after a clean audit.
  It was **never run in execute mode**.
- A new `rehearse` plan runs the whole chain (bootstrap, migrations, seed, audit, probes, login-verifier check) in one transaction that is
  always rolled back. **Never run.**
- The migration sources live outside `supabase/migrations` on purpose, because the Supabase CLI and Branching would otherwise run them
  without the guards. A guard fails the build checks if any file appears there.

## 3. Review results

| Review                                                                           | Result                                                                                                         |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| PostgreSQL 17 grammar (libpg-query 17.8.3, dev-only)                             | 420 units discovered, 387 parsed, 0 failed, 33 PL/pgSQL units opaque, 0 extraction problems. **Grammar only.** |
| Manual review of all 33 PL/pgSQL units (`docs/database/pre-rehearsal-review.md`) | No defect found. MANUALLY REVIEWED, not parser-verified, not executed                                          |
| Independent adversarial review of the SQL by a second reviewer                   | See section 4                                                                                                  |
| First security review (apply tool)                                               | 7 findings, all addressed                                                                                      |
| Second security review (apply tool)                                              | Findings on SSL semantics, database name, manifest coverage, rehearsal safety: all fixed                       |
| Provisioning values                                                              | Four numeric placeholders plus a one-minute window are **not approved**; listed in `KNOWN-LIMITATIONS.md`      |

## 4. Independent adversarial SQL review

A second reviewer read the SQL as a hostile reader (manual review: PL/pgSQL cannot be parsed or executed offline). It found no defect in
the harden macros, grants and policies, definer functions, RLS, cascade and trigger behaviour, constraints, ledger ordering, bootstrap, seed
or probes (it also re-checked that every rehearsal twin differs from its apply file only by the rehearsal exception, and that the seed's hard-coded
counts match the seed data). Its findings and their disposition:

| #   | Severity | Finding                                                                                                                                                                                                                                                            | Disposition                                                                                                                                                                                                                                                                                                                             |
| --- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Medium   | `bb_app` can hold the provisioning config row lock by leaving a transaction open, blocking every other creation and the purge (availability)                                                                                                                       | **OPEN, needs approval.** Fix is role-level `idle_in_transaction_session_timeout` and `statement_timeout` on `bb_app`, which changes the role bootstrap (a role change) and adds numeric values. Not applied because role changes need explicit approval and the bootstrap test forbids ALTER ROLE. Must be decided before any real use |
| 2   | Medium   | `created_at` defaulted to `now()` (transaction start), so a long-open transaction could stamp a workspace in the past, bypass the per-minute count and shorten its lifetime                                                                                        | **FIXED** in `create_workspace_from_template`: `created_at` and `last_seen_at` are now explicit `clock_timestamp()` values                                                                                                                                                                                                              |
| 3   | Medium   | Re-presenting a token hash whose workspace expired but was not yet purged hit the unique index (raw 23505)                                                                                                                                                         | **FIXED:** the function removes the expired row holding that hash before inserting. The route always generates a fresh token, so this only affected direct callers                                                                                                                                                                      |
| 4   | Low      | `resolve_workspace` could return an id that expired between its read and its update                                                                                                                                                                                | **FIXED:** it re-selects with the expiry condition after the update                                                                                                                                                                                                                                                                     |
| 5   | Low      | A pre-existing `bb_app` with LOGIN, a password or role settings is accepted by bootstrap and migration 400                                                                                                                                                         | **Documented.** Rejecting LOGIN would make the bootstrap non-repeatable after the login step. The application must connect as `bb_app` directly, never as the owner with `SET ROLE` (injected SQL could undo it)                                                                                                                        |
| 6   | Low      | Owner-only template-protection gaps: `UPDATE` can flag a live row as template or move rows into a template, `TRUNCATE` is unguarded                                                                                                                                | **Documented, not fixed.** Not reachable by `bb_app` (no write privileges). Changing trigger logic now is not justified by the risk                                                                                                                                                                                                     |
| 7   | Low      | Purge run by a non-owner silently returns 0 (no RLS policy for that role)                                                                                                                                                                                          | **Documented**                                                                                                                                                                                                                                                                                                                          |
| 8   | Info     | Catalog audit A02 passed a text-typed CASE to `acldefault(char, oid)`; platform roles beyond the four are not checked; audit rows are deleted with their workspace; only migration 1 sets `statement_timeout`; probes run as owner so they never exercise `bb_app` | A02 **FIXED** with an explicit `::"char"` cast (grammar re-checked). Others documented                                                                                                                                                                                                                                                  |

After these SQL changes the generated artifacts and the manifest were regenerated, the PostgreSQL 17 grammar check was re-run (0 failures)
and the full offline suite re-run (see `TEST-RESULTS.md`). The changed function bodies are PL/pgSQL, so they remain MANUALLY REVIEWED only.

## 5. Security boundary assessment

- **Browser to database:** no path. All database code imports `server-only`, the only reader of `DATABASE_URL` is `lib/database/client.ts`,
  and a sentinel scan of the client bundle found no secret (VERIFIED, scanner negative-controlled).
- **Credentials:** none exist in the repository (secret-pattern scan, 0 hits). No `.env.local` exists.
- **Cross-workspace access:** RLS plus the data layer prevent accidental access. Arbitrary SQL as `bb_app` is not prevented (documented, tested).
- **Tokens:** bearer capability, not authenticated ownership. No recovery or revocation except expiry.
- **Abuse:** a global cap and rate limit bound workspace creation; the limit values are unapproved.
- **TLS:** encrypted, server certificate not verified.

## 6. Not performed, by design

No connection to Supabase, no SQL executed, no migration, seed or role change applied, no apply-tool execute run, no `.env.local`,
no service-role key, no Data API, no deployment. The first database operation is designed as a read-only diagnostic followed by a
rolled-back whole-chain rehearsal (`docs/database/pre-rehearsal-review.md`, section 4).
