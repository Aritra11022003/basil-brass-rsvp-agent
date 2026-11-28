# Setup and running

Everything below works with **no database, no credentials and no `.env.local`**. The application starts in Demo Mode and serves a
synthetic fixture. No command here touches Supabase.

## Requirements

- Node.js 20.19 or newer (developed on 24), npm 10 or newer.
- For the browser tests, Chromium for Playwright: `npx playwright install chromium` (one time).

## Run the demonstration locally

```bash
npm ci
npm run build
npm start
```

Open http://localhost:3000/ (it redirects to `/lab`, the working RSVP evaluator; see `EVALUATOR-GUIDE.md`). The older interface demo is at `/dashboard`. `npm run dev` also works for development.

What a reviewer will see: the dashboard for three synthetic events, the guest list, the events list, a "Demo Mode" badge, light and dark
themes, and "not available" placeholders for Checklist, Budget, Guest seating, Timeline, Bookings and Settings. Edits to an event are
session-only and are lost on reload. In that interface demo no RSVP is sent or received and nothing is stored; the working workflow is the evaluator at `/lab`, which also sends no email and stores its event in the browser only. See `FEATURES-AND-WORKFLOWS.md`.

## Run the checks (all offline)

```bash
npm run format:check
npm run lint
npm run typecheck
npm run db:check            # generated SQL matches its sources, no drift
npm run db:validate-sql     # PostgreSQL 17 grammar check of every SQL unit (no database)
npm run test:unit
npm run build
npm run security:scan-bundle   # needs BB_SCAN_SENTINEL, see below
npm run test:e2e            # builds, starts the production server and drives Chromium
```

The bundle scan fails if a chosen secret-like value appears in the client bundle. Example with a harmless sentinel:

```bash
BB_SCAN_SENTINEL="some-unique-value-of-12-chars-or-more" npm run security:scan-bundle
```

`npm run test:integration` runs 33 database tests that are **skipped** without a database (they are not passed tests).
`npm run eval` has no tests yet.

## What is deliberately not runnable here

- The database. Nothing has been applied to Supabase. The apply tool (`scripts/db/apply.mjs`) is a dry run unless given
  `--execute --confirm=<token>` and an owner connection, none of which exist in this repository.
- The proof-of-concept route `/api/v1/poc/workspace` returns 404 unless `POC_ROUTES_ENABLED=true` and a valid `DATABASE_URL` for the
  restricted role exist.

## Environment variables

All optional (see `docs/environment.md`). The submission needs none. Do not create `.env.local` for the demonstration.
