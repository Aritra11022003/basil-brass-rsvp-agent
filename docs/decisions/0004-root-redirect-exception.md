# ADR 0004: authorised exceptions to the M0/M1 freeze (root redirect)

Date: 28 November 2026. Status: implemented, not committed.

## Decisions

The user explicitly authorised exactly two exceptions to the M0/M1 freeze, in two separate messages. Nothing else was authorised: no commit, push, public
repository, deployment, database operation, SQL execution or credential change.

### Exception 1: `next.config.ts` (M0)

Redirect destination only (the redirect stays temporary, so reverting is a one-word change):

```diff
-    return [{ source: "/", destination: "/dashboard", permanent: false }];
+    // Authorised exception to the M0 freeze: ...
+    return [{ source: "/", destination: "/lab", permanent: false }];
```

Reason: examiners open the public URL. Before the change `/` led to a read-only interface demo with no link to the working workflow at `/lab`.

### Exception 2: `tests/e2e/smoke.spec.ts` (M0, changed in M1)

The test asserted the old root behaviour and failed after exception 1 (the conflict was reported first, and the file was left untouched until authorised).
Only three lines changed, and no check was removed or weakened:

- Expected root destination: `/\/dashboard$/` became `/\/lab$/`.
- Heading assertion: `"Welcome Dinner"` became `"RSVP Evaluator"` (the evaluator's real `h1`).
- Test title: "opens the dashboard directly" became "opens the RSVP evaluator directly".

Kept as they were: the page loads with status 200, there is no password field, and there is no login or sign-up link.

## Consequences

- The older interface demo is unchanged and reachable at `/dashboard` (also `/events`, `/guests`, the section pages), and from the evaluator header.
- It has no link back to the evaluator, because that would need a further frozen-file edit that was not authorised.
- `tests/e2e/root.spec.ts` (new) additionally covers the root, `/lab`, and the old routes.
- Final E2E result: 42 passed, 0 failed.
- A diff against `b57151c` over every M0/M1 path shows only these two files changed.
