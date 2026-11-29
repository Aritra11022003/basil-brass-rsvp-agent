# Demonstration script (3 to 4 minutes)

Live site: https://basil-brass-rsvp-agent.vercel.app (no setup). Source: https://github.com/Aritra11022003/basil-brass-rsvp-agent

**Say first (15 s):** "This is a working RSVP evaluator: upload an event workbook, simulate invitations, type any guest reply, close the event for a final headcount.
Email is simulated, the event is stored in this browser only, and the database layer I built has not been run."

Prepare: open the live site in a fresh window; have the "5 guests" sample link ready. If the live site misbehaves, use `npm run build && npm start` locally.

| Time | Do                                                                                                                                                                                         | Say                                                                                                                                                     | Shows                                        |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| 0:15 | Point at the three badges at the top                                                                                                                                                       | "No login, no key. The reader badge says deterministic fallback because no Gemini key is configured; it never claims to be Gemini."                     | Public access, honest labelling              |
| 0:35 | Upload a `.txt` file; read the message. Download and upload the **5-guest sample**; show the validation summary; click **Activate**                                                        | "Wrong files are explained. A valid workbook of any size activates and writes one simulated invitation per guest."                                      | Ingestion, validation, simulated invitations |
| 1:10 | From guest 1: "Yes! Count me in, bringing my wife, she is vegetarian."                                                                                                                     | "Party of 2, vegetarian recorded with quoted evidence."                                                                                                 | Interpretation, plus-ones, dietary           |
| 1:35 | Guest 2: "Sorry, I won't be able to make it." Guest 3: "not sure yet, maybe"                                                                                                               | "Decline uses no seats. Maybe is not confirmed and gets exactly one clarification question."                                                            | Rules, one clarification                     |
| 2:00 | Guest 4: "Please stop emailing me." Then write a brand-new reply for guest 5, e.g. "Can't wait! I'm gluten free and my partner has a nut allergy, we are 2."                               | "Opt-out wins and nothing more is ever sent to them. Any new message is read, not just presets."                                                        | Opt-out, arbitrary replies                   |
| 2:35 | Send from an address not on the list; show the clear rejection. Click **Jump past the RSVP window**                                                                                        | "Unknown senders are rejected. When the window passes, the event closes by itself, like the brief says, and the host's Final headcount email is built." | Exception handling, automatic window close   |
| 3:00 | In the report show the **Final headcount email** (lines like `G0001 \| ATTENDING \| 2`, total, dietary counts), waitlist, unresolved cases and per-guest reasons. Click both CSV downloads | "Subject starts with the event id, one line per guest, total including plus-ones. Parties are never split, VIPs first, never above capacity."           | Allocation, final report, CSV                |
| 3:40 | Reload the page, then Reset                                                                                                                                                                | "Closed state survives a reload; closing twice returns the same report."                                                                                | Idempotence, reset                           |

**Close (15 s):** "It runs end to end on demo persistence. Not done: real email, Supabase persistence for this workflow, a live Gemini test, a background scheduler. Everything is in the repository's
submission folder."

## If asked

- **Gemini?** Optional and server-side, never run live (no key). Without it a labelled rule reader is used; any provider's output is schema-checked and must quote the message.
- **Accuracy?** The rule reader is heuristic and English-only and fails safe (unclear, one clarification). The test corpus guided its fixes, so its 100% is not an unbiased estimate.
- **Database?** Reviewed SQL exists and was grammar-checked offline but never run; this workflow does not use it.
- **Old dashboard?** At `/dashboard`; the root opens the evaluator by an authorised one-line change (ADR 0004).

Never say email was sent or data was stored on a server.
