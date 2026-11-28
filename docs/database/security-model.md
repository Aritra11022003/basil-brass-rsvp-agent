# Security model

## Statement to reuse

The public demo isolates workspaces with a **bearer capability token**. Anyone who holds the cookie can act as that
workspace. There are no accounts, no proof of ownership and no recovery. Row-level security reduces the risk of
**accidental** cross-workspace access. It does **not** stop a party who can run arbitrary SQL as the application role,
because that role can set the workspace setting itself. Demo data is synthetic and not confidential.

We never claim absolute tenant isolation, authenticated ownership, or protection against SQL injection from RLS.
A test (`known limitation`) asserts that the limitation is real.

## Roles and ownership

- Owner operations run as the Supabase owner role through the SQL Editor (or the gated apply tool). **That is a
  privileged path and does not give least-privilege migrations.** The owner's attributes are unverified.
- `bb_app`: `NOLOGIN` until enabled, `NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`, no
  memberships, owns nothing. Created only by the bootstrap artifact, which never touches platform roles.
- `bb_app` privileges: `USAGE` on schema `bb`, `SELECT` on `events` and `guests`, `EXECUTE` on exactly five functions.
  No DML anywhere, no DDL, no access to `workspaces`, audit, config or the ledger.
- One owner for the schema, tables and functions. RLS is not `FORCE`d: definer functions rely on owner exemption (not the
  BYPASSRLS attribute).
- Platform roles (`anon`, `authenticated`, `service_role`, `authenticator`) are never created, altered or dropped.
  Their privileges on `bb` objects are revoked by the `harden` step in every migration and checked by the audit.

## Controls

| Threat                                    | Control                                                                                                                                                                                                                          | Residual risk                                                 |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Accidental cross-workspace access         | RLS on every table, `bb_app` has no write privileges                                                                                                                                                                             | A bug inside a definer function                               |
| SQL injection / arbitrary SQL as `bb_app` | Parameterised queries only, `.unsafe` banned in `lib`/`app`, least privilege, pinned `search_path`                                                                                                                               | **Not prevented by RLS**: injected SQL can read any workspace |
| Token theft                               | HttpOnly, SameSite=Lax, Secure in production, 256-bit random token, only the hash stored, server-side expiry                                                                                                                     | Bearer token, no revocation except expiry                     |
| Token guessing                            | 2^256 space, uniform "no workspace" answer                                                                                                                                                                                       | Negligible                                                    |
| Workspace spam / cap fill                 | Global cap and creation-rate limit inside the provisioning function (row lock on the config row), at the cap the caller gets read-only template mode, short initial lifetime, valid token never re-provisions, same-origin check | A distributed attacker can still occupy the cap               |
| Secret exposure                           | `server-only` modules, one reader of `DATABASE_URL`, sentinel scan of client bundles, service-role key and Data API banned by tests                                                                                              | Developer error outside the scans                             |
| Template tampering                        | No write privileges, write policies exclude the template, triggers block UPDATE/DELETE for every role, INSERT blocked unless seeding, versioned seed refuses drift                                                               | A superuser acting deliberately                               |
| PII in audit                              | `audit_log` has only structured columns (no free text, JSON or IP), actions and types are registry-governed                                                                                                                      | Ids are pseudonymous, not anonymous                           |
| Definer-function misuse                   | `search_path = pg_catalog, pg_temp`, qualified names, no dynamic SQL, `PUBLIC` revoked, exact EXECUTE list tested                                                                                                                | None known                                                    |
| Pooler context leakage                    | Transaction-local `set_config(..., true)` only, leak tripwire at each transaction start, serialised statements                                                                                                                   | Shown only for tested conditions                              |

## Guarantees that cannot be established in this managed environment

1. Least-privilege migrations: the executor is the platform owner role.
2. Absence of other access paths to `bb`: platform staff and internal roles, roles that bypass RLS, dashboard users,
   query logs and SQL Editor history are outside our control. Only **application** paths are restricted.
3. Resistance to future changes of platform default privileges: the audit shows the present state, so re-run it at each gate.
4. Worst-case default privileges cannot be simulated without altering platform behaviour.
5. Data API exposure is a dashboard toggle with no SQL-level proof. The audit (no privileges for platform roles) is defence in depth.
6. Server identity over TLS: `ssl: "require"` encrypts but does not authenticate the server.
7. Secrets in SQL Editor history: mitigated by setting the password through a SCRAM verifier, retention unverified.
8. Pooler isolation is probabilistic evidence, not proof.
9. Availability (free-tier pause after a week of inactivity, limits) and backup durability. Accepted, no keep-alive.

## Unverified Supabase assumptions

The owner role's attributes and abilities (CREATE on database, CREATE SCHEMA, GRANT/REVOKE, CREATEROLE) | role
administration on PostgreSQL 17 (`ALTER ROLE ... LOGIN PASSWORD` by the creator) | acceptance of a pre-hashed SCRAM secret
| custom-role login through the pooler as `bb_app.<project-ref>` | transaction-local settings and no leakage through the
transaction pooler | `postgres.js` behaviour with `prepare:false`, `max:1`, sequential queries, and pipelining | row-lock
provisioning through the pooler under a 15-connection pool | default privileges for a new schema and Supabase event triggers
on DDL | the attributes of platform roles (including BYPASSRLS on `service_role`) | how `proconfig` text is stored (the
assertions use a tolerant pattern) | SQL Editor message display, size and timeout limits | Free-plan limits (docs are undated).
