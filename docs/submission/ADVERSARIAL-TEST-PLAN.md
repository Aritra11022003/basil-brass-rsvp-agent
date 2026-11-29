# Adversarial test plan

Sources read for this plan: the 2-page brief `MESA_T2_Mid-term_Build_BasilBrassEvents.pdf`, the template workbooks (`BasilBrass_Input_Template.xlsx`, `BasilBrass_Input_Template_500_Guests_Events.xlsx`), `ASSIGNMENT-COVERAGE-MATRIX.md`, `KNOWN-LIMITATIONS.md`, `FINAL-DEMO-SCRIPT.md`, and the engine, interpretation, workbook and API code (`lib/rsvp/*`, `app/api/v1/*`).

The brief states no rubric, no test cases and no sample replies. Everything below is split into **E**xplicit requirements (the brief says it), **I**nput assumptions (what the template shows), and **R**easonable interpretations (what an evaluator could fairly test given the brief's wording; labelled so we never present them as requirements).

## 1. Explicit requirements (E)

| ID  | Requirement (brief wording, condensed)                                                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | Input: one Excel file for one event. Sheet 1 lists guests: ID, name, email, VIP flag. Sheet 2 has one row: event ID, event name, venue capacity, host email, minutes before a reminder, minutes after the first email when the RSVP window closes |
| E2  | Guests are reachable by email only                                                                                                                                                                                                                |
| E3  | Every guest is emailed once at the start and asked: coming? bringing anyone? dietary requirements?                                                                                                                                                |
| E4  | Non-repliers get a reminder after the event's gap; never more than two reminders in all                                                                                                                                                           |
| E5  | A guest who declined is never emailed again; neither is anyone who asks to be left alone                                                                                                                                                          |
| E6  | Guests answer in their own words                                                                                                                                                                                                                  |
| E7  | "Maybe" or otherwise unclear: one clarifying email; still unclear afterwards: counted as not attending                                                                                                                                            |
| E8  | Anyone a guest brings takes a seat; capacity applies to guests and plus-ones together; capacity is never exceeded                                                                                                                                 |
| E9  | More want to come than seats: VIPs first, then others in the order they replied; everyone who does not fit is told clearly they are on the waitlist                                                                                               |
| E10 | A VIP who has not replied when the window closes is not counted; the host hears straight away                                                                                                                                                     |
| E11 | The system talks to guests and host only; never the caterer                                                                                                                                                                                       |
| E12 | Window closes within two hours of upload; the host gets one email, subject "Final headcount", one line per guest `G001 \| ATTENDING \| 2` with statuses ATTENDING, DECLINED, WAITLISTED, NO_REPLY                                                 |
| E13 | Below the guest lines: total headcount including plus-ones, and a count of each dietary requirement                                                                                                                                               |
| E14 | A non-replying VIP is flagged to the host in a separate email, subject `ESCALATION [G004]`                                                                                                                                                        |
| E15 | Every email subject starts with the event ID, e.g. `[EV-01]`                                                                                                                                                                                      |
| E16 | Incomplete or nonsensical file (missing sheet, empty guest list, guest with no email, event with no host email): the host is told clearly what is wrong; nothing goes out to guests                                                               |

## 2. Input assumptions (I), from the templates

| ID  | Observation                                                                                                                                                                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I1  | Sheets are named `Guests` and `Event`; headers `guest_id, name, email, vip` and `event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes`; data starts on row 2 |
| I2  | The VIP column holds `Yes` / `No` text                                                                                                                                                              |
| I3  | The official 500-guest template has 500 Event rows although the brief says one                                                                                                                      |
| I4  | Template example: capacity 60, reminder gap 15, window 45 minutes                                                                                                                                   |
| I5  | Guest ids look like `G001` (three digits)                                                                                                                                                           |

## 3. Expected outputs (what a tester would look at)

1. The invitation list (one per guest, subject with event ID).
2. Guest statuses and party sizes after replies.
3. The reminders (count per guest, only to non-repliers).
4. The clarification emails (one per unclear guest).
5. Waitlist notices.
6. The `[EV-xx] ESCALATION [Gxxx]` email.
7. The `[EV-xx] Final headcount` email: one line per guest, total, dietary counts.
8. Any CSV export.
9. The validation message for a bad file.

## 4. Reasonable interpretations (R)

| ID  | Interpretation                                                                                                                                                       | Why it is an interpretation                                                                       |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| R1  | An unclear reply that is never answered after the clarification is counted as not attending **at closure**                                                           | "still unclear after that" needs a moment to decide; closure is the natural one                   |
| R2  | A party that does not fit is waitlisted whole; a smaller party behind it may take a remaining seat                                                                   | The brief says order of replying and "everyone who does not fit" but does not say whether to skip |
| R3  | An opt-out is reported as DECLINED in the final email                                                                                                                | Only four statuses exist                                                                          |
| R4  | A guest may change a decline into a yes; later replies are processed unless the event is closed                                                                      | The brief says never _email_ a decliner again, not that their later reply is ignored              |
| R5  | Order of replying means order of **confirmation** (the reply that settles attendance)                                                                                | A clarification answer that confirms is the reply that counts                                     |
| R6  | Dietary counts cover the guests in the headcount                                                                                                                     | The email is about the headcount                                                                  |
| R7  | A reply that states no attendance ("I'll bring two friends", "Thanks", "👍") is unclear and gets the clarification; the system never infers attendance or party size | "Never invent" principle; safer than guessing                                                     |
| R8  | A plus-one is any additional person; "family", "a few friends" without a number cannot be counted                                                                    | A seat count must be a number                                                                     |
| R9  | For a workbook with several Event rows the operator picks one                                                                                                        | The brief says one row                                                                            |
| R10 | The window closes by time or by explicit closure; in this build the timer runs in the browser                                                                        | No server scheduler exists                                                                        |

## 5. Test categories and what each must prove

Every scenario runs through the real pipeline: workbook (where relevant), activation, invitation simulation, reply ingestion, the interpretation entry point used in production (`interpretMessage` with no key, i.e. the labelled deterministic reader), deterministic allocation, closure, final report and CSV. A scenario passes only when its **business outcome** matches the expectation derived from section 1 or 4, never because nothing crashed.

| Cat | Scope                                                                                                                                                                                                                                                 | Source of expectation      |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| A   | RSVP interpretation: clear yes/no, short replies, variants, case and punctuation, digits and words, conditional, unclear, contradictory, dietary, opt-out, unrelated                                                                                  | E6, E7, E5, E3             |
| B   | Plus-one handling, including phrases with no stated attendance                                                                                                                                                                                        | E8, R7, R8                 |
| C   | Capacity and allocation: exact fill, last seat, party too big, late VIP, several VIPs, equal priority, indivisible parties, waitlist order, declines and opt-outs, unanswered VIP, plus-ones in headcount                                             | E8, E9, E10, R2, R5        |
| D   | Workbook validation: missing file, wrong type, corrupt and hostile archives, missing sheets and columns, duplicate ids, blanks, invalid email, bad capacity, zero and negative values, large files, multiple events, extra columns, duplicate uploads | E1, E16, I1 to I5          |
| E   | Lifecycle and idempotency: duplicate replies, repeated clarification, repeated closure, repeated reminders, no mail to decliners or opt-outs, replies after closure, refresh and navigation                                                           | E4, E5, E7, E12            |
| F   | Reporting and exports: exact headcount, dietary counts, waitlist, status and party size, event ID prefix, CSV content and escaping, no invented data, escalation summary                                                                              | E12 to E15                 |
| G   | UI and API exceptions: invalid requests, missing fields, malformed JSON, oversized bodies, repeated clicks, network failure, no login, mobile and desktop                                                                                             | E16 and general robustness |

## 6. Method

1. A scenario table per category (`tests/evaluation/adversarial/*.test.ts`), each row with an id, a description, an expected outcome and the requirement it traces to.
2. Expected outcomes are written from this plan **before** running against the engine. A failing row is investigated: either the engine is wrong (fix, with a permanent regression test) or the expectation misread the brief (correct the plan, and say so in the results).
3. Results (expected and actual for every scenario) are recorded in `ADVERSARIAL-TEST-RESULTS.md`.
4. Representative scenarios are repeated through the browser (Playwright): valid event, invalid workbook, ambiguous reply, plus-one, VIP priority, capacity overflow, opt-out, waitlist, closure, report, CSV; with console-error, failed-request, accessibility and responsive checks.
5. Out of scope, by instruction: real email, paid Gemini, authentication, a database. The undisclosed rubric and the instructor's own tests remain unknown.
