# Architecture (current, and the target it grows toward)

## Current

```mermaid
flowchart LR
  B["Browser: React UI (/lab), localStorage state"] -->|"multipart"| P["POST /api/v1/workbook/parse"]
  B -->|"json message"| I["POST /api/v1/interpret"]
  Script["Scripted client"] -->|"stateless"| E["POST /api/v1/engine/{activate,reply,reminders,close}"]
  P --> W["lib/rsvp/workbook (exceljs, server only)"]
  I --> G["Gemini adapter, or deterministic fallback"]
  E --> Core
  B --> Core["lib/rsvp: engine, rules, allocation, report (pure)"]
  Core -.-> DB[("M2 schema: reviewed, never applied, unused")]
```

- **Single source of rules:** `lib/rsvp` is pure TypeScript with no I/O; the browser and the stateless API call the same functions.
- **State:** the whole event (guests, history, report) is one JSON document, held in browser storage by the UI or carried by the caller of the stateless API. The server stores nothing.
- **Interpretation boundary:** a provider returns structured output; it is schema-validated, evidence must quote the message, thresholds are applied in code, and only then do deterministic rules act. The AI never allocates seats.
- **Email:** every "message" is a record in the simulated outbox. The only addresses used are the guests and the host; the caterer is never an address.
- **Security properties in place:** no secrets in client bundles (scanned), upload size and type checks, rate limits, strict state-schema validation on the stateless API, CSV formula-injection escaping, no database access from the browser.

## Target (blocked, see BLOCKERS)

Server-side repository interface (in-memory adapter for tests, Postgres adapter behind the M2 least-privilege role), an email-provider adapter with a sandbox implementation,
a scheduler that closes windows and sends reminders, authentication and workspaces if the "no login" constraint is lifted. None of this exists yet.

Full production proposal (components, data flows, security model, migration plan, draft schema): `design/PRODUCTION-ARCHITECTURE.md`, `design/proposed-schema.sql`. Security review: `SECURITY-REVIEW.md`.

## Phase 2 additions (local)

```mermaid
flowchart LR
  UI["Console pages /lab/*"] --> Store["StoreProvider (client)"]
  Store --> Svc["EventService: engine + activity traces"]
  Svc --> Core["lib/rsvp (pure engine)"]
  Svc --> Repo["EventRepository interface"]
  Repo --> Res["ResilientEventRepository"]
  Res --> Br["BrowserEventRepository (localStorage, schema-validated)"]
  Res --> Mem["InMemoryEventRepository"]
  Repo -.-> Future["Future: Postgres adapter (blocked, B-2)"]
  Eval["lib/eval: scenarios, assertions, baselines"] --> Core
  Proxy["proxy.ts: CSP + security headers"] -.-> UI
  Health["GET /api/v1/health"] --> Core
```

- **Service layer:** `lib/service` owns no storage. `EventService` loads the event from a repository, applies the pure engine, saves, and records an `ActivityRecord` (message, interpretation with evidence, rule decision, seat result, communications, measured step timings, simulation label). The same service would run on a database adapter.
- **Console:** `components/console` (shell, store, design-system primitives, charts, waterfall) and `components/console/pages/*`. Styles are scoped under `.bb` in `app/lab/console.css`; no frozen file changed.
- **Honesty by construction:** charts read only recorded activity; with no data they show an empty state; no model-cost chart exists because nothing meters model usage.
- **Request handling:** `readBoundedBody` enforces size limits on bytes received; `proxy.ts` adds CSP and companion headers.
