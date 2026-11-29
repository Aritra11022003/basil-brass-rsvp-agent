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

### One call: `POST /api/v1/engine/run`

Email is **simulated**: no real message is sent to anyone, and the server stores nothing. The same description is served as JSON by `GET https://basil-brass-rsvp-agent.vercel.app/api/v1/engine/run`.

**Request:** HTTP `POST`, `Content-Type: multipart/form-data` (curl `-F` sets it with the boundary).

| Field           | Type                        | Required  | Meaning                                                                                                                                                                  |
| --------------- | --------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `file`          | file, `.xlsx`, at most 4 MB | yes       | The workbook: sheets `Guests` (`guest_id, name, email, vip`) and `Event` (`event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes`) |
| `replies`       | text: a JSON array          | no (`[]`) | Processed in the order given, at most 500. Each item: `{"from": "<guest email, as in the workbook>", "body": "<reply text>"}`                                            |
| `close`         | text `true`                 | no        | Closes the event after the last reply: allocation is final, the host gets the Final headcount email, silent VIPs are escalated. Anything else leaves the event open      |
| `event_index`   | integer                     | no (`0`)  | Which `Event` row to run when the workbook lists several (the official 500-guest workbook lists 500)                                                                     |
| `include_state` | text `true`                 | no        | Adds the full final event state as `data.state` (large; off by default)                                                                                                  |

**Limits:** 500 replies, 1000 guests, 4 MB workbook, 20 runs per client per minute (the 21st answers 429 with a `retry-after` header). The run always uses the built-in deterministic rule reader, so it never calls Gemini or any external service.

**Success (HTTP 200):** every original field is unchanged; `summary`, `emails` and `email_mode` were added.

```json
{
  "success": true,
  "data": {
    "outcomes": [
      {
        "index": 0,
        "from": "asha@example.com",
        "ok": true,
        "code": "reply_processed",
        "message": "Asha Rao confirmed (party of 1)."
      },
      {
        "index": 2,
        "from": "dev@example.com",
        "ok": true,
        "code": "reply_processed",
        "message": "Dev Patel's reply was not clear enough (the guest was not sure). One clarification question was sent."
      }
    ],
    "closed": true,
    "report": {
      "eventId": "EV-01",
      "allocatedHeadcount": 2,
      "remainingCapacity": 1,
      "guests": ["…"],
      "dietaryCounts": ["…"],
      "finalEmail": { "…": "…" },
      "…": "…"
    },
    "final_email": {
      "to": "host@example.com",
      "subject": "[EV-01] Final headcount",
      "body": "G001 | ATTENDING | 1\nG002 | ATTENDING | 1\nG003 | NO_REPLY | 0\nG004 | DECLINED | 0\n\nTotal headcount (including plus-ones): 2\n\nDietary requirements:\nnut allergy: 1"
    },
    "guests_csv": "…",
    "summary_csv": "…",
    "summary": {
      "event_id": "EV-01",
      "event_name": "Welcome Dinner",
      "venue_capacity": 3,
      "allocated_headcount": 2,
      "remaining_capacity": 1,
      "guest_lines": [
        { "guest_id": "G001", "status": "ATTENDING", "party_size": 1 },
        { "guest_id": "G003", "status": "NO_REPLY", "party_size": 0 },
        { "guest_id": "G004", "status": "DECLINED", "party_size": 0 }
      ],
      "dietary_counts": [{ "requirement": "allergy: nut", "count": 1 }],
      "waitlisted": [],
      "escalations": [{ "guest_id": "G003", "subject": "[EV-01] ESCALATION [G003]" }]
    },
    "emails": [
      {
        "index": 0,
        "kind": "invitation",
        "to": "asha@example.com",
        "subject": "[EV-01] You are invited: Welcome Dinner",
        "guest_id": "G001",
        "event_id": "EV-01",
        "simulated": true,
        "delivered": false
      },
      {
        "index": 5,
        "kind": "escalation",
        "to": "host@example.com",
        "subject": "[EV-01] ESCALATION [G003]",
        "guest_id": "G003",
        "event_id": "EV-01",
        "simulated": true,
        "delivered": false
      },
      {
        "index": 6,
        "kind": "final_headcount",
        "to": "host@example.com",
        "subject": "[EV-01] Final headcount",
        "guest_id": null,
        "event_id": "EV-01",
        "simulated": true,
        "delivered": false
      }
    ],
    "email_mode": "simulated",
    "issues": []
  }
}
```

(The example is shortened with "…"; it comes from a 4-guest, capacity-3 run, and the guest/email lists are cut. Without `close=true`: `closed` is `false`, and `report`, `final_email`, both CSVs and `summary` are `null`, because no final allocation exists yet.)

- **`summary`** is read from the engine's frozen report, never recomputed. `guest_lines` has one entry per guest, in the same order and with the same values as the lines of the Final headcount email (`status` is `ATTENDING`, `DECLINED`, `WAITLISTED` or `NO_REPLY`; `party_size` counts the guest plus plus-ones and is 0 unless attending). A guest still unclear after the one clarification is counted as not attending (`DECLINED`) at closure.
- **`emails`** is the engine's own outbox for the run (simulated, never delivered), in creation order, without message bodies. `kind` is one of `invitation`, `reminder`, `clarification`, `waitlist`, `escalation`, `final_headcount`. Subjects all start with the event ID. Only guests and the host appear as recipients; the caterer is never contacted. A scripted run replays replies one second apart, so no reminder falls due; the reminder rounds are exercised with the step-by-step endpoints below.

**Errors:** HTTP status plus a body of this shape (no stack traces or internal detail):

```json
{
  "success": false,
  "error": {
    "code": "WORKBOOK_INVALID",
    "message": "Row 2: host_email is missing.",
    "details": {
      "issues": [
        {
          "severity": "error",
          "sheet": "Event",
          "row": 2,
          "column": "host_email",
          "code": "missing_host_email",
          "message": "Row 2: host_email is missing."
        }
      ],
      "guests_contacted": 0
    },
    "request_id": "req_…"
  }
}
```

| Status | `error.code`                                                           | When                                                                                                                                                                 |
| ------ | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `MISSING_FILE`, `INVALID_REPLIES`, `INVALID_EVENT_INDEX`, `BAD_UPLOAD` | No `file`; `replies` not a JSON array of `{from, body}` text pairs, or more than 500; index out of range                                                             |
| 413    | (size limit)                                                           | The request body is larger than the limit                                                                                                                            |
| 415    | `UNSUPPORTED_MEDIA_TYPE`, `WRONG_FILE`                                 | Not multipart; the file is not `.xlsx` or is over 4 MB                                                                                                               |
| 422    | `WORKBOOK_INVALID`                                                     | Missing sheet, empty guest list, guest without email, event without host email and so on; `details.issues` lists every problem and `details.guests_contacted` is `0` |
| 422    | `TOO_MANY_GUESTS_FOR_RUN`                                              | More than 1000 guests: use the step-by-step endpoints                                                                                                                |
| 429    | `RATE_LIMITED`                                                         | More than 20 runs a minute from one client                                                                                                                           |

A reply from an address not in the workbook is not an HTTP error: it appears in `outcomes` with `ok: false` and `code: unknown_guest`. A repeated identical reply has `code: duplicate_reply` and changes nothing.

**Working example:**

```bash
curl -s -X POST https://basil-brass-rsvp-agent.vercel.app/api/v1/engine/run \
  -F "file=@guests.xlsx" -F close=true \
  -F 'replies=[{"from":"asha@example.com","body":"Yes, bringing 2 guests. I have a nut allergy."}]'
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
