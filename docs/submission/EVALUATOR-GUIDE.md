# Evaluator guide: the working RSVP workflow

Entry point: **`/`**, which redirects to **`/lab`** (live: https://basil-brass-rsvp-agent.vercel.app/ ; locally `http://localhost:3000/`). No login, no API-key form, no preloaded data. The earlier interface demo routes (`/dashboard`, `/events`, `/guests`) now redirect to the Overview.

> **Layout.** The application is a console with a left navigation. The steps live on these pages: **Create event** under Events (upload, validate, choose event, activate), **RSVP Inbox** (type replies, needs-attention queue, messages and a **Demo script** panel for the synthetic demonstration), the **Event** workspace (reminders, clock, close, deadline), **Live Activity** (a trace of every operation), **Guests**, **Waitlist**, **Reports** (final report, host email, CSV) and **Settings** (reset, health).

## What it does

1. **Upload a workbook** (`.xlsx`). Sheets `Guests` (guest_id, name, email, vip) and `Event` (event_id, event_name, venue_capacity,
   host_email, reminder_gap_minutes, rsvp_window_minutes). Any number of guests up to 5,000. The file is checked in memory on the server and never
   stored. Download-able synthetic samples (5, 50, 500 guests) are linked on the page.
   **Choosing the event:** if the `Event` sheet lists more than one usable event, a drop-down labelled "Which one should run?" appears after validation; pick
   one (every guest is invited to it). With a single event row there is nothing to choose.
2. **Activate the event.** One simulated invitation per guest is written to the communication history. Nothing is ever emailed.
3. **Type any guest reply** in the simulated inbox (choose the guest, or a sender that is not on the list). The reply is interpreted, the
   guest's status is updated by deterministic rules. Only the emails the assignment calls for are produced: invitations, reminders, the one clarification, waitlist notices, the host's ESCALATION and Final headcount emails. Every subject starts with the event id, for example `[EV-01]`. A declined or opted-out guest is never emailed again.
4. **Simulate time.** Send due reminders (at most two per guest), advance the clock by one reminder gap, or jump past the RSVP window. **When the window passes, the event closes by itself** (in the browser, while the page is open): the host's `[EV-01] Final headcount` email is built and shown. You can also close early.
5. **Close the event.** The final report shows event id and name, venue capacity, final allocated headcount, remaining capacity, waitlisted
   parties, dietary summary, every guest's status, party size, outcome and the reason, and the unresolved cases. Download it as CSV
   (guest-level and summary). Closing twice returns the same report.
6. **Reset** clears the event so another workbook can be uploaded.

## Scripted testing (no browser needed)

Everything the page does can be driven over HTTP. The server stores nothing: the caller carries the event state.

**One call:** `POST /api/v1/engine/run` (multipart form): `file` (the .xlsx), `replies` (JSON array of `{"from": "<guest email>", "body": "<reply text>"}`, at most 500, processed in order), optional `close=true` (closes the event after the last reply), `event_index` (when the workbook lists several events) and `include_state=true` (adds the full final `state`; left out by default to keep the response small). The JSON answer contains `outcomes` (one per reply: ok, code, message) and, when closed, `report`, `final_email` (to, subject, body), `guests_csv` and `summary_csv`. Limits: at most 1000 guests per run (422 `TOO_MANY_GUESTS_FOR_RUN`; use the step-by-step endpoints for larger events) and 20 runs per client per minute (429). The run always uses the deterministic rule reader, sends no email and calls no external service, and nothing is stored: each call is independent. A bad workbook answers 422 with every problem under `error.details.issues` and `error.details.guests_contacted: 0`.

```bash
curl -s -X POST https://basil-brass-rsvp-agent.vercel.app/api/v1/engine/run \
  -F "file=@guests.xlsx" -F close=true \
  -F 'replies=[{"from":"aarav.kulkarni@example.com","body":"Yes, bringing my wife, she is vegetarian"}]'
```

**Step by step:** `POST /api/v1/engine/activate` (multipart `file`) returns `data.state`; send that state back to `reply` (`{state, from, body}`), `reminders` and `close` (`{state}`, optional `clock_offset_ms`). Refused input answers 4xx with a plain message and a request id; the limits are 4 MB per workbook and 20 uploads or 120 requests a minute per client.

**Same engine, same result:** the console and these endpoints call the same rules; `tests/evaluation/eval-demo-scenario.test.ts`, `tests/e2e/demo.spec.ts` and `tests/unit/run-scenario.test.ts` check the same scenario through the engine, the page and the API.

## Workbook validation

Required sheets and columns (case and spacing of headers are tolerated). Every problem is listed with its row, not only the first:
missing or wrong-type file, empty or corrupt file, missing sheet, missing column, missing guest id or name, invalid email, invalid vip value,
duplicate guest id, empty guest list, missing event row, invalid capacity, invalid reminder gap or RSVP window. Duplicate emails and blank vip values
are warnings (blank vip is treated as not VIP). Blank rows are ignored. VIP accepts TRUE/FALSE, Yes/No, Y/N, 1/0.
If the `Event` sheet lists several events (the official 500-guest workbook lists 500), you choose which one runs; every guest is invited to it.

## How replies are read

- **Interpreter:** if `GEMINI_API_KEY` is configured on the server, Gemini reads the reply (server-side; only the message text is sent). Otherwise,
  or if Gemini times out, fails or returns output that does not validate, a built-in **deterministic rule reader** is used. The page and the history
  always state which one read each reply. **No Gemini key exists in this repository and the Gemini adapter has never been run against the live
  service** (it is tested with a mocked transport only).
- **Thresholds applied in code, not by the AI:** attendance 0.85, plus-one count 0.90, dietary item 0.85, opt-out 0.80 with quoted evidence.
- **Untrusted output:** provider output must match a strict schema and every piece of evidence must be a verbatim quote of the guest's message,
  otherwise it is rejected.
- **Never invented:** an ambiguous reply ("we'll be there", "maybe bringing someone") keeps the party at the guest alone and triggers one
  clarification question. Low-confidence dietary items are kept as unverified notes, never as facts. A phone number is never read as a plus-one.
- **Opt-out wins:** an opt-out in a message overrides everything else in it, releases any seat, and nothing is ever sent to that guest again.
- **Clarification:** at most one per guest, ever. If the reply is still unclear after that, the guest is **counted as not attending** (reported `DECLINED`). A VIP who never replies is not counted and the host gets a separate `[EV-01] ESCALATION [G004]` email when the window closes.

## Seat allocation (deterministic, the AI never decides seats)

Confirmed VIP parties first (in the order they confirmed), then other confirmed parties in confirmation order. A party is the guest plus accepted
plus-ones and is never split. If the whole party does not fit it is waitlisted, and later smaller parties are still considered. Declined and opted-out
guests use no seats. Unanswered or unsure guests, VIPs included, are not confirmed attendees. The total never exceeds capacity. The plan is
recomputed from the guest states, so a later decline or opt-out promotes the next party that fits. Every row carries its reason.

## Final headcount email (as the assignment specifies)

Subject `[EV-01] Final headcount`, to the host only, one line per guest in roster order, then the total and a count of each dietary requirement:

```
G001 | ATTENDING | 2
G002 | DECLINED | 0
G003 | WAITLISTED | 0
G004 | NO_REPLY | 0

Total headcount (including plus-ones): 2

Dietary requirements:
vegetarian: 1
```

`DECLINED` also covers opted-out guests and replies that stayed unclear after the one clarification. The email is simulated: it is shown and stored, never sent. The system never addresses the caterer.

## HTTP API (stateless, for scripted use)

A script can drive the whole workflow without the page. The server stores nothing; each call returns the full state and the caller sends it back.

| Call                            | Body                                              | Returns                               |
| ------------------------------- | ------------------------------------------------- | ------------------------------------- |
| `POST /api/v1/engine/activate`  | multipart `file` (.xlsx), optional `event_index`  | `state`                               |
| `POST /api/v1/engine/reply`     | JSON `state`, `from`, `body`, optional `guest_id` | `state`, `outcome`                    |
| `POST /api/v1/engine/reminders` | JSON `state`, optional `clock_offset_ms`          | `state`, `sent`                       |
| `POST /api/v1/engine/close`     | JSON `state`, optional `clock_offset_ms`          | `state`, `report` (with `finalEmail`) |

Responses use the standard envelope `{success, data | error{code,message,details,request_id}}`. Replies are read by the deterministic reader unless a Gemini key is configured.

## Demo persistence, and what is not verified

The event lives in **this browser's local storage only** (demo persistence). It is **not** stored in Supabase. The M2 database layer exists
and is untouched, but it has never been connected to or run, and the evaluator does not use it. No email is sent by any code path.

## Assumptions made where the brief was silent (all in `KNOWN-LIMITATIONS.md`)

At most 2 reminders per guest. Replies after the RSVP window are recorded and flagged but do not change the RSVP. A reply identical to the previous
one is ignored. A later clear reply from the same guest replaces the earlier status and moves them to the end of the confirmation order.
