# Testing strategy (M0 state)

- `tests/unit` — pure logic, Vitest (env validation, utils).
- `tests/integration` — empty until M2+. `npm run test:integration` passes with no tests via
  `--passWithNoTests`; that is "no tests", not "tests passed".
- `tests/evaluation` — empty until M10; same caveat.
- `tests/e2e` — Playwright smoke: the public URL loads and shows no login UI.
- CI (`.github/workflows/ci.yml`) runs format, lint, typecheck, unit, integration, eval, build, then e2e.
