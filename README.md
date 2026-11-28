# Basil & Brass — AI RSVP & Headcount Agent

Examination prototype for Mesa School of Business (Term 2 mid-term build). The agent will ingest an
Excel guest roster, send RSVP invitations and reminders, interpret natural-language replies, manage
capacity and waitlists deterministically, and email the host a final headcount.

> **Status: Milestone M1 (UI shell + dashboard) — in review.** The interface runs entirely on
> clearly-labelled **synthetic demo data**. There is no database, email, Gemini integration, Excel
> ingestion or RSVP logic yet. See [docs/milestones.md](docs/milestones.md).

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
| `npm run eval`             | Evaluation harness (empty until M10)                    |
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
