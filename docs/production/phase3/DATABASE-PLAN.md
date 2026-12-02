# Database implementation plan (not executed)

Nothing here has been run. No database was contacted, no SQL executed, no role or policy changed. The proposal is `proposed-migrations-v3.sql` (parses offline, 36 statements; guarded by tests that keep it out of `db/migrations/`, forbid write grants to `bb_app`, require RLS on every new table and require a pinned `search_path`).

## 1. Requirements mapped to the design

| Requirement                           | Design                                                                                                                                                     |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Survive refresh and other devices     | Server-side aggregate keyed by a host key; the browser keeps only the key                                                                                  |
| Persist replies and event state       | `bb.guests` state columns, `bb.messages`, `bb.interpretations`, `bb.status_history`, `bb.final_reports`                                                    |
| Deterministic allocation and waitlist | Allocation is recomputed from persisted guest state by the pure `allocate()`; `confirmed_seq` and `message_seq` persisted; closure freezes a hashed report |
| Audit history                         | Existing structured `bb.audit_log` plus new registry actions; append-only; message bodies stay in `bb.messages`, never in audit                            |
| Tenant isolation                      | `workspace_id` on every table, composite foreign keys, RLS on `bb.current_workspace_id()`, no write privilege for `bb_app`                                 |
| Credentials never in the browser      | Only server routes connect; the restricted `bb_app` URL is a server-only variable; bundle sentinel scan and boundary check keep enforcing it               |
| Least privilege                       | `bb_app` reads through RLS and executes definer functions; owner credential used only by the gated apply tool                                              |
| Migrations and rollback               | Section 3                                                                                                                                                  |

## 2. Exact credentials and permissions required (when you approve)

| Step                      | Credential                                                                        | Permission                                                                                | Notes                                                                                                                         |
| ------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Diagnostic (read-only)    | Supabase owner connection string, **session pooler**, in git-ignored `.env.local` | `SELECT` on catalogs                                                                      | `scripts/db/apply.mjs diagnostic` prints a confirmation token                                                                 |
| Rehearsal                 | same                                                                              | `CREATE` on the database or schema, run in one transaction and **rolled back**            | Proves the whole chain on the real server without keeping anything                                                            |
| Apply                     | same                                                                              | DDL on schema `bb`, `GRANT/REVOKE` on `bb` objects, role administration for `bb_app` only | Your explicit approval per apply. Platform roles (`anon`, `authenticated`, `service_role`, `authenticator`) are never touched |
| Application runtime       | `bb_app` connection string (pooler) with a password set via a SCRAM verifier      | `LOGIN` enabled only at the go-live step; the privileges listed in the proposal           | Server-side Vercel variable `DATABASE_URL`; never `NEXT_PUBLIC_*`                                                             |
| Not needed, not requested | Service-role key; Data API; anon key                                              | n/a                                                                                       | Remain unused and disabled                                                                                                    |

Also needed from you: numeric provisioning limits (workspace cap, creation rate, TTL) that M2 left as unapproved placeholders, and decision D1 (identity model).

## 3. Migration plan

1. **Split** the proposal into atomic migrations using the existing generator: M3-1 columns, M3-2 history tables, M3-3 deliveries, M3-4 jobs, M3-5 audit registry, M3-6 RLS and grants, M3-7 write function, M3-8 retention hook. Each carries its own `harden` assertions (no `PUBLIC` privileges, RLS enabled, pinned search_path, exact EXECUTE list).
2. **Independent review** of the SQL (grammar validation, the pre-rehearsal review checklist, a second reviewer).
3. **Rehearse** the whole chain in one rolled-back transaction on the real server. Record the output.
4. **Apply** to production only with your approval and a backup taken first. Additive changes only; existing rows get defaults (events become `lifecycle = 'active'`).
5. **Backfill** (only if D1 and S2 are done): the browser export (validated by `parseEventState`) can be imported through the same write function; imports are idempotent by event code.
6. **Dual-run**: the Postgres adapter is behind a feature switch; the browser adapter remains the default until parity tests pass and you approve switching.

## 4. Rollback

Migrations are forward-only and additive, so rollback never drops data.

| Failure                        | Response                                                                                                                               |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| A migration fails during apply | Each is one transaction; it rolls back by itself. The ledger shows the last applied migration                                          |
| A bug is found after apply     | Turn the Postgres adapter switch off (the browser adapter keeps working); fix forward with a new migration                             |
| Data damaged                   | Restore from the provider's point-in-time recovery or the pre-apply backup; replay is safe because writes are idempotent and versioned |
| Grants wrong                   | The audit step re-checks privileges; a corrective migration revokes                                                                    |
| Need to remove the feature     | Disable the adapter; tables can stay unused; dropping is a separate, approved, destructive step                                        |

## 5. Tests required before any apply

Pure and offline now: row mapping and patch generation for the adapter (no database), contract suite already shared by the in-memory and browser adapters. After approval, against a throwaway or branch database: RLS isolation between two workspaces, concurrency (parallel replies to one event; exactly one wins per version, the other retries and converges), idempotent replay, closure crash safety, privilege audit (no write grants, exact EXECUTE list), restore drill.
