# Evaluator guide: the working RSVP workflow

Entry point: **`/`**, which redirects to **`/lab`** (live: https://basil-brass-rsvp-agent.vercel.app/ ; locally `http://localhost:3000/`). No login, no API-key form, no preloaded data. The earlier interface demo (frozen M1, synthetic and read-only) remains at `/dashboard` and is linked from the evaluator header; it has no link back to `/lab`.

## What it does

1. **Upload a workbook** (`.xlsx`). Sheets `Guests` (guest_id, name, email, vip) and `Event` (event_id, event_name, venue_capacity,
   host_email, reminder_gap_minutes, rsvp_window_minutes). Any number of guests up to 5,000. The file is checked in memory on the server and never
   stored. Download-able synthetic samples (5, 50, 500 guests) are linked on the page.
   **Choosing the event:** if the `Event` sheet lists more than one usable event, a drop-down labelled "Which one should run?" appears after validation; pick
   one (every guest is invited to it). With a single event row there is nothing to choose.
2. **Activate the event.** One simulated invitation per guest is written to the communication history. Nothing is ever emailed.
3. **Type any guest reply** in the simulated inbox (choose the guest, or a sender that is not on the list). The reply is interpreted, the
   guest's status is updated by deterministic rules, and acknowledgements, clarification questions and host notifications appear in the history.
4. **Simulate time.** Send due reminders, advance the clock by one reminder gap, or jump past the RSVP window to test late replies.
5. **Close the event.** The final report shows event id and name, venue capacity, final allocated headcount, remaining capacity, waitlisted
   parties, dietary summary, every guest's status, party size, outcome and the reason, and the unresolved cases. Download it as CSV
   (guest-level and summary). Closing twice returns the same report.
6. **Reset** clears the event so another workbook can be uploaded.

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
- **Clarification:** at most one per guest, ever. A VIP whose answer is unclear is escalated to the host (one simulated notification).

## Seat allocation (deterministic, the AI never decides seats)

Confirmed VIP parties first (in the order they confirmed), then other confirmed parties in confirmation order. A party is the guest plus accepted
plus-ones and is never split. If the whole party does not fit it is waitlisted, and later smaller parties are still considered. Declined and opted-out
guests use no seats. Unanswered or unsure guests, VIPs included, are not confirmed attendees. The total never exceeds capacity. The plan is
recomputed from the guest states, so a later decline or opt-out promotes the next party that fits. Every row carries its reason.

## Demo persistence, and what is not verified

The event lives in **this browser's local storage only** (demo persistence). It is **not** stored in Supabase. The M2 database layer exists
and is untouched, but it has never been connected to or run, and the evaluator does not use it. No email is sent by any code path.

## Assumptions made where the brief was silent (all in `KNOWN-LIMITATIONS.md`)

At most 2 reminders per guest. Replies after the RSVP window are recorded and flagged but do not change the RSVP. A reply identical to the previous
one is ignored. A later clear reply from the same guest replaces the earlier status and moves them to the end of the confirmation order.
