# Demonstration script (5 minutes)

**Say first (15 seconds):** "This is a working RSVP evaluator. You upload an event workbook, I simulate the invitations, type any guest reply, and close the
event for a final headcount. Email is simulated, the event is stored in this browser only, and the database layer I built has not been run. I will
point out each of those as we go."

## Before you start

Live version: https://basil-brass-rsvp-agent.vercel.app (no setup needed). Local version below.

```bash
npm ci
npm run build
npm start          # open http://localhost:3000/lab
```

No database, key or `.env.local` needed. Have the sample workbook links on the page ready (5 and 50 guests). Fallback: `docs/submission/screenshots/10` to `14`.

## Sequence

| Time | Action                                                                                                                                          | What to say                                                                                                                                | What it proves                                 |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| 0:00 | Open `/lab`. Point at the three badges (simulated email, browser storage, reply reader)                                                         | "No login, no key form. The reader badge says deterministic fallback because no Gemini key is configured; it never pretends to be Gemini." | Public access, honest labelling                |
| 0:30 | Upload a `.txt` file, then a renamed junk file                                                                                                  | "Wrong file type and corrupt files give a plain explanation and the page stays usable."                                                    | Exception handling                             |
| 0:50 | Download the 5-guest sample, upload it, show the validation summary, click **Activate**                                                         | "Format-validated, any guest count. Activation writes one simulated invitation per guest."                                                 | Workbook ingestion, simulated invitations      |
| 1:20 | Inbox: guest 1 "Yes! Count me in, bringing my wife, she is vegetarian."                                                                         | "Party of 2 and a vegetarian requirement with the quoted evidence. Seats allocated now go from 0 to 2."                                    | Interpretation, plus-ones, dietary, allocation |
| 1:50 | Guest 2 "Sorry, I won't be able to make it." Guest 3 "not sure yet, maybe"                                                                      | "Declined uses no seats. Maybe is not confirmed and gets exactly one clarification question."                                              | Rules, one clarification                       |
| 2:20 | Guest 4 "Yes we'll be there"                                                                                                                    | "I never invent a party size: it stays 1 and the host is told the plus-one count is unclear."                                              | Safety, no invented counts                     |
| 2:40 | Guest 5 "Please stop emailing me." Then open the history for that guest                                                                         | "Opt-out wins and nothing is ever sent to them again."                                                                                     | Opt-out suppression                            |
| 3:00 | Type something new, for example "Can't wait! I'm gluten free and my partner has a nut allergy, we are 2."                                       | "Not a preset. Any message is read."                                                                                                       | Arbitrary replies                              |
| 3:20 | Send from an address not on the list; send an empty reply                                                                                       | "Unknown sender and empty reply are rejected clearly; nothing changes."                                                                    | Exception handling                             |
| 3:40 | **Jump past the RSVP window**, reply again                                                                                                      | "Late replies are recorded and flagged, never silently applied."                                                                           | Late response                                  |
| 4:00 | **Close event** (confirm). Show headcount, remaining capacity, waitlist, dietary summary, unresolved cases, per-guest reasons. Download the CSV | "Parties are indivisible, VIPs first, never above capacity. Every row says why."                                                           | Capacity, final report                         |
| 4:30 | Reload the page, then Reset                                                                                                                     | "Closed state survives a reload; closing twice returns the same report."                                                                   | Idempotence, reset                             |

## Closing (20 seconds)

"The workflow runs end to end on in-browser demo persistence. What is not done: real email, Supabase persistence for this workflow, a live Gemini test,
and deployment. 372 unit tests, 241 evaluation tests and 42 browser tests pass, and everything is documented in the submission folder."

## If asked

- **Gemini?** Optional, server-side, never run live (no key). Without it a labelled rule reader is used. Output from any provider is schema-validated and must quote the message.
- **Accuracy?** The rule reader is heuristic and English-only and fails safe. The test corpus informed its fixes, so its 100% is not an unbiased estimate.
- **Database?** Reviewed SQL exists and was grammar-checked offline, but was never run, and the evaluator does not use it.
- **Where is the old dashboard?** At `/dashboard` (link in the evaluator header). The root now opens the evaluator by an explicitly authorised one-line change to `next.config.ts` (ADR 0004).

## Recovery

Port busy: `npm start -- --port 3100`. Browser misbehaving: reset the event or clear site data. Never claim email was sent or data stored on a server.
