# Testing strategy (M1 state)

- `tests/unit` — pure logic, Vitest: env validation, utils, demo-fixture invariants (invited = confirmed + pending + declined + waitlisted; seats ≤ capacity), countdown and formatting helpers.
- `tests/integration` — empty until M2+. `npm run test:integration` passes with no tests via
  `--passWithNoTests`; that is "no tests", not "tests passed".
- `tests/evaluation` — empty until M10; same caveat.
- `tests/e2e` — Playwright against the **production build**: public URL opens with no login UI; shell structure; every control (event selector, Edit, New Event, Review, View All, sidebar, theme, menus, mobile drawer); no console errors; no horizontal overflow at mobile/tablet/desktop; palette check.
- CI (`.github/workflows/ci.yml`) runs format, lint, typecheck, unit, integration, eval, build, then e2e.
