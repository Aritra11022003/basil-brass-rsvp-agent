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
