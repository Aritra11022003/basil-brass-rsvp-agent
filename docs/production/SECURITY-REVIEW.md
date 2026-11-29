# Security review: evaluator routes and state handling

This is an engineering review by the builder with automated tests. It is **not** an independent audit or a certification, and nothing here should be presented as one.

Scope: `/api/v1/engine/{activate,reply,reminders,close}`, `/api/v1/workbook/parse`, `/api/v1/workbook/sample`, `/api/v1/interpret`, the state schema (`lib/rsvp/state-validate.ts`), the workbook parser, and CSV export. The M2 SQL and apply tool were reviewed in earlier phases (`docs/database/`).

## Findings

| #   | Risk                                                           | Result                                                                                                                                                                                                      | Status                    |
| --- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| 1   | Zip bomb in an uploaded .xlsx (small file, huge inflated size) | Confirmed exposure: ExcelJS inflated before any size check. Added `lib/rsvp/zip-guard.ts` reading only the central directory: entry count, per-entry and total uncompressed size, ratio, ZIP64, encryption. | **Fixed**, 17 probe tests |
| 2   | Body-size limit bypass via chunked or missing Content-Length   | Confirmed: size was checked after buffering. Added declared-length enforcement (411 when absent, 413 when over) on engine, parse and interpret routes.                                                      | **Fixed**, tests          |
| 3   | ReDoS in the deterministic reader and validators               | Adversarial inputs (long repeats, nested quantifier shapes) all complete in milliseconds.                                                                                                                   | No issue found, tested    |
| 4   | Forged or tampered state sent to the engine API                | Strict zod schema: unknown keys stripped, prototype keys ignored, duplicate guest ids rejected, closed state without report rejected, size caps (5,000 guests, 200,000 messages).                           | No issue found, 16 tests  |
| 5   | Sender spoofing within the simulation                          | Near-miss addresses (case tricks, display-name tricks, plus tags, lookalikes) are rejected and recorded as rejected replies.                                                                                | No issue found, tested    |
| 6   | Replay and idempotency                                         | Duplicate replies change nothing; closing twice is idempotent; reminders cap at 2 and stop after close.                                                                                                     | No issue found, tested    |
| 7   | Event and guest isolation                                      | The API is stateless; a call can only affect the state the caller supplied. No cross-event data exists server-side.                                                                                         | By design                 |
| 8   | CSV formula injection                                          | Cells starting with `= + - @` tab or CR are neutralised.                                                                                                                                                    | Tested                    |
| 9   | Error leakage                                                  | Errors return a code, message and request id; stack traces and internals are not returned.                                                                                                                  | Tested                    |
| 10  | Secrets in client bundles                                      | Scanner script run over the production build (see TEST-RESULTS).                                                                                                                                            | Re-run each release       |

## Limitations and unresolved risks

- **No authentication and no sender authentication.** In the simulation anyone can type a reply as any guest. That is the point of the demo; it is not acceptable for real mail. Real use needs provider signature verification and SPF/DKIM/DMARC results.
- **The stateless API trusts client-held state for that caller's own result.** A caller can fabricate state and get a report from it. This harms nobody else, because nothing is stored, and the report is labelled as computed from supplied state.
- **The rate limiter is per server instance** and relies on the platform's `x-forwarded-for` header. It reduces casual abuse; it is not a robust defence against a distributed attacker.
- **The zip guard trusts declared sizes** in the central directory. A lying archive is still bounded by the decompressor's own checks and the 5 MB upload cap, but not proven safe against every crafted archive.
- **No Content-Security-Policy header** has been added in this phase; adding one needs checking against the frozen M1 pages.
- **Dependency audit** is limited to `npm audit` output recorded with the release; no continuous monitoring.
- **Gemini prompt-injection behaviour is untested live.** The design (quoted data, schema validation, verbatim evidence, thresholds in code, no authority to allocate) limits the damage but has not been tried against a real model.
- **Accessibility:** axe-core scans of the redesigned `/lab` pass for WCAG 2.x A and AA rules in three states. Automated scanning finds only a subset of problems; no manual screen-reader or keyboard audit was done beyond the tests listed. The frozen `/dashboard` pages were not changed or fully scanned.
- Database, email, authentication, scheduler and audit controls in `design/PRODUCTION-ARCHITECTURE.md` are proposals, not implemented controls.

## Dependency advisories (`npm audit`, 29 November 2026)

Two moderate findings, one root cause: `uuid <11.1.1` (GHSA-w5hq-g745-h8pq, missing buffer bounds check in v3/v5/v6 when a caller supplies `buf`), reached only through `exceljs@4.4.0` (which pins `uuid@8.3.2`).

- **Exposure:** server-side workbook parsing only. `exceljs` calls `uuid` v4 without a `buf` argument (`lib/xlsx/xform/sheet/cf-ext/cf-rule-ext-xform.js`), so the vulnerable code path is not reached by this application. Not present in client bundles.
- **Remediation options:** `npm audit fix --force` proposes `exceljs@3.4.0`, a breaking downgrade; it is **not** recommended. Preferred: wait for an `exceljs` release that updates `uuid`, or pin a patched `uuid` via an npm `overrides` entry after testing the full workbook suite (uuid 8 to 11 is a major jump). Nothing was changed in this release.

## Request-size enforcement and client compatibility

The engine, parse and interpret routes now require a `Content-Length` header: **411** `LENGTH_REQUIRED` when absent, **413** `PAYLOAD_TOO_LARGE` when above the route limit (engine and parse: their maximum plus 64 KB; interpret: 16 KB).
Browsers, `curl` and Node `fetch`/`undici` with a string, Buffer or FormData body send `Content-Length`. Clients that stream with `Transfer-Encoding: chunked` (some HTTP libraries with stream bodies) will receive 411 and must buffer the body first. Verified against the deployment after release; see the release report.
