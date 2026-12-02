# Basil & Brass: inbound RSVP integration

For Prof. Mihir. This document is the complete contract for your automation. It contains no secrets: the two secrets mentioned below are sent to you separately, and the deployment URL will be supplied with them.

**Status:** the server side is built and tested with mocks. Nothing has been exercised against your automation or against real email yet. Items that need your confirmation are collected in section 11.

## 1. How it fits together

1. We email each guest from the Basil & Brass sending address. Every subject begins with the event id, for example `[EV-01] You are invited: Welcome Dinner`.
2. A guest replies by email. Your automation receives the reply.
3. Your automation sends **one HTTP request per received email** to our inbound endpoint (section 3).
4. We read the reply, apply the RSVP rules, and send the guest any follow-up (a thank-you, or one clarifying question). **We never need you to send email.**
5. Separately, your automation (or another scheduler) calls our tick endpoint about once a minute (section 9) so reminders, closing and retries happen on time.

## 2. What you need

| Item             | Value                                                                                     |
| ---------------- | ----------------------------------------------------------------------------------------- |
| Base URL         | `https://<deployment-url>` (supplied separately)                                          |
| Inbound secret   | supplied separately; sent only as a bearer credential; used for the inbound endpoint only |
| Scheduler secret | supplied separately; only if your automation will call the tick endpoint (section 9)      |

## 3. The request

`POST /api/v1/integrations/inbound-rsvp`

Required headers:

```
Authorization: Bearer <inbound secret>
Content-Type: application/json
```

Body: a JSON object. Fields not listed here are ignored.

| Field            | Required                    | Type and limits                                                                   | Meaning                                                                                                                        |
| ---------------- | --------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `message_id`     | yes                         | string, 1 to 255 characters                                                       | Unique per received email. Use the email's `Message-ID` header. Duplicate protection depends on it (section 7)                 |
| `event_id`       | yes                         | string, 1 to 64 characters                                                        | The event the reply belongs to (section 4)                                                                                     |
| `from`           | one of `from` or `guest_id` | string, 3 to 254 characters                                                       | The guest's email address (section 5). The raw `From` header value is fine too: `Name <a@b.c>` is matched on the address alone |
| `guest_id`       | one of `from` or `guest_id` | string, 1 to 64 characters                                                        | The guest's id from our workbook, for example `G001`. If both are sent they must agree                                         |
| `body`           | yes                         | string, 1 to 10,000 characters; **replies longer than 2,000 are refused**         | The reply text only. Please remove quoted earlier messages and signatures where you can, and send plain text                   |
| `subject`        | recommended                 | string, up to 500 characters                                                      | The email's subject. Used to recognise automatic replies                                                                       |
| `headers`        | recommended                 | object of string to string, at most 60 entries, each value up to 1,000 characters | The email headers listed in section 6                                                                                          |
| `received_at`    | no                          | ISO 8601 string                                                                   | When the email arrived. Informational                                                                                          |
| `treat_as_human` | no                          | boolean                                                                           | Only for resubmitting a held message (section 8)                                                                               |

### Minimal request

<!-- contract: request-minimal -->

```json
{
  "message_id": "<CAF1234abcd@mail.gmail.com>",
  "event_id": "EV-01",
  "from": "aarav.kulkarni@guest-domain.com",
  "body": "Yes, I'll be there! Bringing my wife, she is vegetarian."
}
```

### Recommended request

<!-- contract: request-full -->

```json
{
  "message_id": "<CAF1234abcd@mail.gmail.com>",
  "event_id": "EV-01",
  "from": "aarav.kulkarni@guest-domain.com",
  "subject": "Re: [EV-01] You are invited: Welcome Dinner",
  "body": "Yes, I'll be there! Bringing my wife, she is vegetarian.",
  "received_at": "2026-12-01T10:15:00Z",
  "headers": {
    "Auto-Submitted": "no",
    "Precedence": "normal",
    "Content-Type": "text/plain; charset=UTF-8",
    "Return-Path": "<aarav.kulkarni@guest-domain.com>"
  }
}
```

## 4. Event id

- `event_id` is the **event id in our workbook**, for example `EV-01`. It is matched **exactly** (case-sensitive, surrounding spaces ignored).
- Every email we send begins its subject with `[<event id>]`, and a reply normally keeps it: `Re: [EV-01] You are invited: Welcome Dinner`. The id is the text between `[` and `]` at the start of the subject after any `Re:` or `Fwd:`.
- If you cannot determine the event id, do not guess: an unknown id is answered `404 EVENT_NOT_FOUND`. (We do not extract the id from `subject` ourselves; see question 2.)

## 5. Identifying the guest

- `from` is compared to the guest's address in our workbook, ignoring case and surrounding spaces. If it does not match any guest, the reply is refused with `422 GUEST_NOT_FOUND` and **nothing is changed or sent**.
- A guest who replies from a different address than the one we wrote to will therefore not match. If your automation knows the **address our email was sent to** (the original recipient), send that as `from`.
- `guest_id` identifies the guest directly. If you send both, they must belong to the same guest (`422 GUEST_MISMATCH` otherwise).
- Whatever address you report, any reply we send goes to the guest's address in our workbook.

## 6. Email headers to send

Send these headers **as received**, and only these (header names are matched case-insensitively; a header value longer than 1,000 characters makes the whole request invalid, so please do not send long headers such as `Received`):

`Auto-Submitted`, `Precedence`, `X-Autoreply`, `X-Autorespond`, `X-Auto-Response-Suppress`, `X-Failed-Recipients`, `Content-Type`, `Return-Path`.

Omit any that the email does not have. They are used only to recognise automatic messages (section 8).

## 7. Responses, duplicates and retries

Every response is JSON. Success: `{"success": true, "data": {...}}`. Failure: `{"success": false, "error": {"code", "message", "details", "request_id"}}`; quote `request_id` when reporting a problem.

### A reply was applied (200)

<!-- contract: response-applied -->

```json
{
  "success": true,
  "data": {
    "event_id": "EV-01",
    "guest_id": "G001",
    "duplicate": false,
    "outcome": {
      "ok": true,
      "code": "reply_processed",
      "message": "Aarav Kulkarni confirmed (party of 2)."
    },
    "guest_status": "CONFIRMED",
    "emails": [
      {
        "kind": "acknowledgement",
        "to": "aarav.kulkarni@guest-domain.com",
        "subject": "[EV-01] Thank you: Welcome Dinner",
        "guest_id": "G001",
        "event_id": "EV-01",
        "state": "simulated",
        "provider_message_id": "sim:EV-01:7",
        "attempts": 1,
        "last_error": null
      }
    ],
    "email": { "mode": "simulated", "degraded": false, "reasons": [] }
  }
}
```

`outcome.code` is `reply_processed`, or another success code describing what happened (for example `opted_out`, or `duplicate_reply` when the guest sent the same text twice). `emails` lists what we sent as a result; it is empty when nothing was sent. `emails[].state` is `sent`, `queued` (we will retry), `failed`, `suppressed`, or `simulated`; in the example above `simulated` appears because the test deployment does not send real email.

### The same message again (200)

`message_id` plus `event_id` is the idempotency key. Sending the same pair again changes nothing, sends nothing, and answers:

<!-- contract: response-duplicate -->

```json
{
  "success": true,
  "data": {
    "event_id": "EV-01",
    "guest_id": "G001",
    "duplicate": true,
    "outcome": {
      "ok": true,
      "code": "reply_processed",
      "message": "Aarav Kulkarni confirmed (party of 2)."
    },
    "guest_status": null,
    "emails": [],
    "email": { "mode": "simulated", "degraded": false, "reasons": [] }
  }
}
```

If the **first** attempt was refused by the RSVP rules (for example the event had closed: `409 EVENT_CLOSED`), that refusal is recorded too, so a retry of the same `message_id` answers `200` with `duplicate: true` and `outcome.ok: false`. Treat `duplicate: true` as "already handled" whatever `outcome.ok` says.

### Errors

| Status | `error.code`                                        | Meaning                                                                                                                              | Retry?                                                  |
| ------ | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| 400    | `INVALID_JSON`, `INVALID_PAYLOAD`, `INVALID_LENGTH` | Not JSON, a field breaks the table in section 3 (`error.details.issues` names the fields, not the values), or a bad `Content-Length` | No: fix the request                                     |
| 401    | `UNAUTHORIZED`                                      | Missing or wrong secret                                                                                                              | No: fix the credential                                  |
| 404    | `EVENT_NOT_FOUND`                                   | No live event with that id                                                                                                           | No                                                      |
| 409    | `EVENT_CLOSED`                                      | The event has closed; the reply is not applied and nothing is sent                                                                   | No                                                      |
| 409    | `CONFLICT`                                          | The event was busy and the reply could not be committed                                                                              | **Yes**, immediately or after a second                  |
| 413    | `PAYLOAD_TOO_LARGE`                                 | Body over 64 KB                                                                                                                      | No: trim the request                                    |
| 422    | `GUEST_NOT_FOUND`, `GUEST_MISMATCH`                 | No guest matches (section 5)                                                                                                         | No, unless you can supply a better `from` or `guest_id` |
| 422    | `REPLY_TOO_LONG`, `EMPTY_REPLY`                     | The reply is over 2,000 characters, or only whitespace                                                                               | No: send only the new text                              |
| 429    | `RATE_LIMITED`                                      | Over 300 requests a minute                                                                                                           | **Yes**, after the `retry-after` header (30 seconds)    |
| 500    | `INTERNAL_ERROR`                                    | Unexpected failure                                                                                                                   | **Yes**, with backoff                                   |
| 503    | `NOT_CONFIGURED`                                    | The inbound secret is not set on the server                                                                                          | No: tell us                                             |
| 503    | `STORE_UNAVAILABLE`                                 | Our database is unavailable                                                                                                          | **Yes**, after the `retry-after` header (30 seconds)    |

### How to retry safely

- Resend the **identical** request (same `message_id`, same `event_id`) after any network error, timeout, `409 CONFLICT`, `429`, `500` or `503`. It is always safe: the reply is applied once however many times it arrives.
- Use exponential backoff (for example 5, 15, 45 seconds), and stop after a handful of attempts; then keep the email for a person to resend.
- Do not retry other 4xx responses without changing the request.
- Allow up to **30 seconds** for a response: we send the follow-up email before answering.
- Send a guest's replies **in the order received**. Concurrent requests are safe.

## 8. Automatic replies, delivery notices and held messages

Before any reply is read as an RSVP we check whether it is automatic, so an out-of-office message can never be answered (and never starts a loop).

| What we see                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Result                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| An RSVP-style reply from a person                                                                                                                                                                                                                                                                                                                                                                                                                                   | processed (section 7)                                                                                                        |
| **Strong** automatic signals: `Auto-Submitted` other than `no`; `Precedence: bulk` or `auto_reply`; `X-Autoreply`/`X-Autorespond`; a subject beginning "Automatic reply", "Out of office", "OOO", "Away from the office"; a no-reply sender; a delivery-status report (`Content-Type` containing `multipart/report`), `X-Failed-Recipients`, an empty `Return-Path`, a `mailer-daemon` or `postmaster` sender, an "Undeliverable" or "Mail delivery failed" subject | `200` with `ignored` set. Nothing is applied, nothing is sent, and the message id is recorded                                |
| **Wording only** (a short message that sounds automatic, for example "I am out of the office until Monday", with no RSVP words)                                                                                                                                                                                                                                                                                                                                     | `200` with `ignored.held: true`. Nothing is applied and nothing is sent. It is counted as "held for review" on our dashboard |

An automatic reply from a guest's address, sent to us like any other email:

<!-- contract: request-auto-reply -->

```json
{
  "message_id": "<ooo-77@mail.guest-domain.com>",
  "event_id": "EV-01",
  "from": "dev@guest-domain.com",
  "subject": "Automatic reply: [EV-01] A quick question about Welcome Dinner",
  "body": "Thank you for your email. I am out of the office until Monday.",
  "headers": { "Auto-Submitted": "auto-replied" }
}
```

is answered like this (nothing is applied or sent):

<!-- contract: response-ignored -->

```json
{
  "success": true,
  "data": {
    "event_id": "EV-01",
    "guest_id": "G004",
    "duplicate": false,
    "outcome": {
      "ok": true,
      "code": "ignored_auto_reply",
      "message": "The message is an automatic reply or a delivery notice, so it was ignored and nothing was sent."
    },
    "guest_status": null,
    "emails": [],
    "email": { "mode": "simulated", "degraded": false, "reasons": [] },
    "ignored": { "kind": "auto_reply", "held": false, "reasons": ["Auto-Submitted: auto-replied"] }
  }
}
```

`ignored.kind` is `auto_reply`, `bounce` (delivery notices; for these `guest_id` is `null` when the sender is a mail system) or `possible_auto_reply` (held). `outcome.code` is `ignored_auto_reply`, `ignored_delivery_notice` or `held_possible_auto_reply`. A message that sounds like an RSVP ("I'm out of the office that week, but yes, count me in") is never held.

Bounces and complaints about **our** emails reach us directly from the email provider; you do not need to forward them.

### Resubmitting a held message

A held message is not lost, and we do not store its text, so **your automation still has the original**. If a person decides it is a real reply, send it again with **a new `message_id`** (the original id is already recorded and would be answered as a duplicate) and `"treat_as_human": true`:

<!-- contract: request-resubmit -->

```json
{
  "message_id": "<CAF1234abcd@mail.gmail.com>#reviewed",
  "event_id": "EV-01",
  "from": "dev@guest-domain.com",
  "body": "Received, thanks.",
  "treat_as_human": true
}
```

It is then processed like any reply. Your automation must therefore surface `ignored.held: true` responses to a person; we only count them.

## 9. The scheduler endpoint

`POST /api/v1/integrations/tick`

```
Authorization: Bearer <scheduler secret>
```

No body. Call it **about once a minute** while any event is open. One call covers every event: it closes events whose RSVP window has ended, sends due reminders, and retries queued emails. It is safe to repeat or overlap, and a missed call only delays things (the next one catches up). Allow up to 30 seconds. Limit: 30 calls a minute.

<!-- contract: response-tick -->

```json
{
  "success": true,
  "data": {
    "events": [{ "event_id": "EV-01", "action": "reminders", "reminders_sent": 3, "attempted": 3 }],
    "totals": {
      "events": 1,
      "reminders_sent": 3,
      "closed": 0,
      "deliveries_attempted": 3,
      "truncated": false,
      "duration_ms": 412
    },
    "truncated": false
  }
}
```

`action` is `reminders`, `closed` or `none`. `truncated: true` means the call stopped early to stay within its time limit; the next call continues. Errors: `401 UNAUTHORIZED`, `429 RATE_LIMITED`, `503 NOT_CONFIGURED` or `STORE_UNAVAILABLE` (retry on the next minute).

**We do not yet know whether your automation can make this call every minute: see question 8.** The scheduler secret (`TICK_ONLY_SECRET`) is dedicated to this one call: it authorises nothing else (not the inbound endpoint, not event creation or closing), and no other secret authorises the tick. It must still be kept private. Calls with a missing or wrong secret get 401; if it is not configured on our server the call gets 503. If your automation cannot make a scheduled call, we will use another scheduler; nothing on your side is needed for that.

## 10. Quick test (once you have the URL and the inbound secret)

```
curl -s -X POST "$BASE/api/v1/integrations/inbound-rsvp" \
  -H "Authorization: Bearer $INBOUND_SECRET" -H "Content-Type: application/json" \
  -d '{"message_id":"<test-1@example>","event_id":"EV-01","from":"<a guest address from the test workbook>","body":"Yes, count me in"}'
```

Run it twice: the second answer must have `"duplicate": true`. We will give you a test event whose guests are our own addresses; please do not test with real guests.

## 11. Questions for you (technical only)

Please answer each in a line.

1. Can your automation send an HTTP `POST` with a JSON body and an `Authorization: Bearer ...` header for every guest reply?
2. How will it determine `event_id` for a reply (for example from the `[EV-..]` at the start of the thread's subject)? What will it do when it cannot?
3. Which address will it send as `from`: the reply's From address, or the address our email was sent to (the original recipient)? Do you have the original recipient?
4. Which header will supply `message_id` (the `Message-ID` header?), and is it identical if the same email is processed twice?
5. Can it pass the eight headers in section 6 as received, trim quoted history from `body`, and keep `body` under 2,000 characters?
6. Will it retry on network errors, `409`, `429`, `500` and `503` using the same `message_id`, with backoff and a timeout of at least 30 seconds?
7. How will a response with `ignored.held: true` reach a person, and can your automation resubmit that message with `treat_as_human: true` and a new `message_id` once they decide?
8. Can it call `POST /api/v1/integrations/tick` every minute with a bearer header? If it cannot, no problem; we will use another scheduler.
9. Which mailbox does your automation monitor for guests' replies? We will set that address as the `Reply-To` on guest emails once you confirm it (until then replies go to the sending address, which would have to be monitored).
