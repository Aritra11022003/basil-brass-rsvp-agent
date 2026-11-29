# UI redesign plan (Phase 2)

## Inspection summary

- **Existing evaluator (`/lab`)**: one 1,300-line client component, light theme, long vertical stack of cards. All behaviour (upload, validate, event choice, activate, replies, reminders, clock, close, report, CSV, roster, history, reset) worked and is covered by tests. It had no navigation, no separation of concerns and no way to inspect how one reply was processed.
- **Frozen M1 interface demo** (`/dashboard`, `/events`, `/guests`, `components/{dashboard,events,guests,layout,ui}`, `app/globals.css`, `app/layout.tsx`): untouched. The new console is a separate route group under `/lab/*` with its own scoped stylesheet, so no frozen file changes.
- **Reusable**: the pure engine (`lib/rsvp`), state schema, report builder, CSV, fallback reader, the evaluation test fixtures, `lucide-react` icons, the `Button` primitive (used sparingly).
- **References studied** (four screenshots): dark charcoal surfaces with hairline borders; icon rail plus a secondary contextual list with counts; compact KPI tiles; stacked-bar chart with a hover tooltip and legend; dense run table with status dots, selection and inline actions; a trace "waterfall" with a step detail panel and a call-to-action bar; a right-hand drawer form (case, assertion, baseline, tags, environment). Adapted, not copied: Basil & Brass uses its own naming, a warm brass accent on near-black, and RSVP-specific content.

## Information architecture

Left navigation (collapsible; drawer on mobile): **Workspace** Overview, Events, Guests; **Operate** RSVP Inbox, Live Activity, Waitlist; **Analyse** Reports, Evaluations; **System** Settings.
Top bar: current event and its state, a persistent "Simulation" badge, notifications (real attention count), no account area (authentication is not approved).

## Pages

| Route              | Purpose                                                                                                            | Data (all real)                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| `/lab`             | Overview: KPI tiles, RSVP progress chart (cumulative by reply), capacity bar, recent activity, needs attention     | Event state and activity records             |
| `/lab/events`      | Import workbook (validate, choose event, activate), event list                                                     | Upload API and event state                   |
| `/lab/event`       | Event workspace: header, deadline and closure, progress, dietary and VIP overview, workflow, reminders/clock/close | Event state                                  |
| `/lab/guests`      | Searchable, filterable, sortable, paginated roster with a detail panel                                             | Event state                                  |
| `/lab/inbox`       | Compose a simulated reply, thread list, needs-attention queue                                                      | Event state                                  |
| `/lab/activity`    | Activity list plus trace investigation (waterfall, interpretation, rule decision, seats, communication)            | Activity records captured at processing time |
| `/lab/waitlist`    | Seat allocation table, waitlist order, capacity bar                                                                | Allocation                                   |
| `/lab/reports`     | Final report, host email, CSV exports                                                                              | Final report                                 |
| `/lab/evaluations` | Test cases, assertions, baseline, tags, sandbox runs, pass/fail and regression comparison                          | Runs of the evaluator engine in the browser  |
| `/lab/settings`    | Simulation status, reply reader, clock, storage, health, reset                                                     | Health endpoint, local state                 |

## Honesty rules applied everywhere

No invented counts, costs or trends; charts render only data that exists and show an empty state otherwise; no LLM cost chart (no metering exists); evaluation runs are labelled "Sandbox: in-browser engine, deterministic reader" and never "production"; unavailable controls say so.

## Engineering

`lib/service`: `EventRepository` interface, in-memory and browser-storage adapters, and an `EventService` that wraps the pure engine and records activity traces. The console uses the service; a future database adapter implements the same interface. Content Security Policy via `proxy.ts`; `GET /api/v1/health`.
