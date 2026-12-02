# Testing and rollback strategy

## 1. Layers

| Layer                  | Now                                                                                                                                   | Added by Phase 3 stages                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Unit (pure)            | Engine, interpretation, zip guard, repositories, service, scheduler core, email outbox, signatures, Gemini resilience                 | Adapter row-mapping and patch generation, migration builders                                                                    |
| Evaluation             | 252 cases through the real engine, official workbooks                                                                                 | Live-model comparison corpus and prompt-injection set (after B-4)                                                               |
| Contract               | One repository contract suite run against both adapters                                                                               | The same suite against the Postgres adapter                                                                                     |
| Integration (database) | 33 skipped, written for the M2 model, need a database                                                                                 | RLS isolation, concurrency, replay, closure crash safety, privilege audit, restore drill, all on a throwaway or branch database |
| E2E                    | 36 active, axe-core on every page, responsive overflow, CSP, no console errors                                                        | Multi-device flow, host-key flow, delivery status, scheduler lag display                                                        |
| Security               | ZIP adversarial suite, streaming limits, header and health tests, signature tests, dependency evidence, sentinel scan, boundary check | Webhook route tests, rate-limit tests across instances, log redaction test, CSP Report-Only violation review                    |
| Non-functional         | none                                                                                                                                  | Load test: 5,000-guest import, burst of replies, tick under load; accessibility manual pass                                     |

## 2. Rules that keep Phase 2 safe

- Every stage runs the full existing battery (format, lint, typecheck, unit, official workbooks, evaluation, E2E, build, `db:check`, SQL grammar, sentinel scan, boundary check) before it is reported done.
- New behaviour ships behind switches whose default is today's behaviour: browser adapter, simulated email, deterministic reader, no scheduler trigger.
- No test may send real email, call a real model or touch a real database unless it is explicitly the approved, labelled integration run. Test environments never receive production secrets.
- A release milestone needs your explicit approval to commit, push and deploy; production verification follows each deployment.

## 3. Release and rollback

| Change             | Rollout                                                                                                | Rollback                                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Application code   | Push to the default branch triggers Vercel; verify routes, health (`commit` field) and the live checks | Redeploy the previous commit (Vercel keeps previous deployments) or revert with a new commit; no history rewriting                                     |
| Database migration | Backup, rehearse, apply, run the privilege audit, then enable the adapter switch                       | Disable the switch (browser adapter takes over); fix forward; restore only for data damage                                                             |
| Live email         | Allowlist-only sandbox first, widen gradually                                                          | Set `EMAIL_SEND_MODE` back to `simulated` (takes effect on the next deployment or variable change); queued messages stay queued, none are lost or sent |
| Live Gemini        | Shadow mode first                                                                                      | Remove the key or open the breaker: the deterministic reader answers immediately                                                                       |
| Scheduler          | Lazy catch-up only, then the external trigger                                                          | Disable the trigger; jobs stay pending and resume when it returns; closure by a host action remains available                                          |
| CSP nonce          | Report-Only, then enforce                                                                              | Revert to the current policy header (one file)                                                                                                         |

## 4. Go-live checklist (S7)

Backups verified by restoring one; privilege audit clean; live variables present only in the production environment; allowlist reviewed; monitoring and alerts firing in a drill; load test passed; rollback rehearsed; privacy notice and retention periods approved; your written go-ahead.
