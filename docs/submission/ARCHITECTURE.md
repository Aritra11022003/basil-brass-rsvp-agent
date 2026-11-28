# Architecture

Status labels: **IMPLEMENTED** (code exists and the stated check ran), **IMPLEMENTED, NOT VERIFIED AGAINST A DATABASE** (code and offline
tests exist, but nothing has run against PostgreSQL), **NOT IMPLEMENTED**.

## 1. What the repository contains

| Layer                                                                                                                                                            | State                                                                               | Where                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Application shell and dashboard (M1)                                                                                                                             | IMPLEMENTED, runs on a clearly labelled synthetic demo fixture                      | `app/(app)`, `components/*`, `lib/demo`                                                  |
| Environment validation (M0)                                                                                                                                      | IMPLEMENTED                                                                         | `lib/config/env.ts`                                                                      |
| Database schema, security model, migrations (M2)                                                                                                                 | IMPLEMENTED, NOT VERIFIED AGAINST A DATABASE                                        | `db/migrations`, `supabase/`                                                             |
| Server-side data layer and capability tokens (M2)                                                                                                                | IMPLEMENTED, NOT VERIFIED AGAINST A DATABASE                                        | `lib/database`, `lib/security`, `lib/errors`                                             |
| Proof-of-concept workspace route (M2)                                                                                                                            | IMPLEMENTED, disabled unless `POC_ROUTES_ENABLED=true`                              | `app/api/v1/poc/workspace/route.ts`                                                      |
| Offline SQL tooling (parser validation, apply tool, rehearsal)                                                                                                   | IMPLEMENTED, apply tool never executed                                              | `scripts/db`, `scripts/security`                                                         |
| RSVP evaluator: workbook parsing, engine, rules, allocation, report, interpretation (`lib/rsvp`), routes under `app/api/v1/{workbook,interpret}`, page `app/lab` | IMPLEMENTED and tested; browser-storage persistence; Gemini adapter unverified live |
| Real email, background scheduler, evaluator persistence in Supabase                                                                                              | **NOT IMPLEMENTED**                                                                 | `lib/excel`, `lib/ai`, `lib/engine`, `lib/email`, `lib/scheduler` are empty placeholders |

## 2. System context

```mermaid
flowchart LR
  Browser["Browser (public, no login)"] -->|HTTP| Next["Next.js 16 app (App Router)"]
  Next -->|server-only, parameterised SQL| Pooler["Supabase shared pooler (planned)"]
  Pooler --> PG[("PostgreSQL 17, schema bb")]
  Next -. "optional, unverified live" .-> Gemini["Gemini"]
  Next -. "not built yet" .-> Resend["Resend email"]
  Dev["Developer machine"] -->|"apply tool, gated, never run"| Pooler
```

Dashed arrows are planned and not implemented. The database box has never been reached from this repository.

## 3. Request path of the one server route (proof of concept)

```mermaid
sequenceDiagram
  participant B as Browser
  participant R as POST /api/v1/poc/workspace
  participant D as lib/database (server-only)
  participant S as bb schema (bb_app role)
  B->>R: POST (cookie bb_ws optional)
  R->>R: feature flag, same-origin check
  R->>D: resolveWorkspace(sha256(token))
  D->>S: bb.resolve_workspace(hash)
  alt valid token
    S-->>R: workspace id
  else no or expired token
    R->>D: provisionWorkspace(sha256(newToken))
    D->>S: bb.create_workspace_from_template(hash)
    S-->>R: CREATED / AT_CAPACITY / RATE_LIMITED / NO_TEMPLATE
    R-->>B: Set-Cookie bb_ws (HttpOnly, SameSite=Lax), envelope
  end
```

The route is a proof of concept for the security model only. It has no create, read, update or delete operations on events or guests.

## 4. Key decisions

- **No login, ever** (brief). Workspaces are isolated by a **capability token** (256-bit random, only its SHA-256 hash stored). This is a bearer model, not authenticated ownership.
- **Database access is server-side only**, as the restricted role `bb_app`, through the Supabase shared pooler in transaction mode (`prepare:false`, `max:1`). The service-role key and the Data API are never used.
- **Migrations are plain sources compiled to one atomic `DO` statement each** with a ledger insert last, plus a rehearsal twin that aborts on purpose. See `docs/database/migrations.md`.
- **Seed data is synthetic**, versioned and content-hashed. The template workspace is immutable by privilege, RLS and triggers.
- **Offline first**: nothing in this repository requires a database to build, test or demonstrate the interface.

## 5. Repository map

```
app/            routes (shell, dashboard, events, guests, PoC API route)
components/     UI (frozen M1)
lib/            demo fixture, config, database, security, errors
db/migrations/  the 5 reviewed SQL sources (outside supabase/migrations on purpose)
supabase/       generated apply/rehearsal artifacts, seed, probes, audits
scripts/        db tooling, bundle scan
tests/          unit, e2e, integration (skipped without a database)
docs/           milestones, decisions, database docs, submission package
```

Why `db/migrations` and not `supabase/migrations`: the Supabase CLI and Branching run every file in that folder without our guards (see ADR 0003).
