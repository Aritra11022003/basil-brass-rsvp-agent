# Basil & Brass — AI RSVP & Headcount Agent

Examination prototype for Mesa School of Business (Term 2 mid-term build). The agent will ingest an
Excel guest roster, send RSVP invitations and reminders, interpret natural-language replies, manage
capacity and waitlists deterministically, and email the host a final headcount.

> **Status: a working RSVP evaluator exists at `/lab`.** Upload an event workbook, simulate invitations,
> type any guest reply, and close the event for a final headcount report (CSV download). No login, no real email,
> demo persistence in the browser only. The interface demo at `/dashboard` is the frozen M1 shell on synthetic data.
> The M2 database layer exists as reviewed SQL and a server-side data layer but has **never been applied to or tested
> against a database** and the evaluator does not use it. Gemini is optional and unverified live; without a key a
> labelled deterministic reader is used. See [docs/submission/EVALUATOR-GUIDE.md](docs/submission/EVALUATOR-GUIDE.md).

## Live demo and source

- Live: https://basil-brass-rsvp-agent.vercel.app (opens the evaluator; no login, no key)
- Source: https://github.com/Aritra11022003/basil-brass-rsvp-agent
- Verification of the live deployment: [docs/submission/LIVE-VERIFICATION.md](docs/submission/LIVE-VERIFICATION.md)

## Try it locally (no setup beyond Node)

```bash
npm install
npm run build && npm start      # then open http://localhost:3000/lab
```

Use the sample workbook links on the page, or your own `.xlsx` with `Guests` and `Event` sheets.

## What exists in M1

Routes: `/` → `/dashboard`, `/dashboard`, `/dashboard/{checklist,budget,guest-seating,timeline,bookings,settings}`
(honest "not available" placeholders), `/events`, `/guests`. No login, signup or keyed pages.
Demo data lives in one typed source ([`lib/demo`](lib/demo)); every dashboard figure is derived from it.
Screenshots of the running app: [docs/screenshots/m1](docs/screenshots/m1).

## Requirements

- Node.js ≥ 20.19 (developed on 24)
- npm ≥ 10

## Quick start

```bash
npm install
npm run dev        # http://localhost:3000
```

No environment variables are required: the app starts in Demo Mode. Copy `.env.example` to
`.env.local` only when later milestones need provider configuration. See
[docs/environment.md](docs/environment.md).

## Commands

| Command                    | Purpose                                                 |
| -------------------------- | ------------------------------------------------------- |
| `npm run lint`             | ESLint                                                  |
| `npm run typecheck`        | TypeScript (`tsc --noEmit`)                             |
| `npm run format:check`     | Prettier check (`npm run format` to fix)                |
| `npm run test:unit`        | Vitest unit tests                                       |
| `npm run test:integration` | Vitest integration tests (none yet in M0)               |
| `npm run test:e2e`         | Playwright (run `npx playwright install chromium` once) |
| `npm run eval`             | Independent evaluation suite (workbooks, replies, flow) |
| `npm run build`            | Production build                                        |

## Stack

Next.js (App Router) · TypeScript · Tailwind CSS 4 · shadcn/ui · Lucide · Zod · Vitest · Playwright ·
GitHub Actions. Planned: Supabase PostgreSQL, Gemini, Resend, Vercel.

## Hard constraints (from the brief)

- No login, signup, password, API-key or keyed pages — ever.
- Free tier only, ₹0 budget.
- Public deployment defaults to simulated email; real sending is allowlist-restricted.

## Documentation

- [Milestones](docs/milestones.md)
- [Environment variables](docs/environment.md)
- [Testing strategy](docs/testing/strategy.md)
- [Decision records](docs/decisions/)
