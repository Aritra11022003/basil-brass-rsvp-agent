# Gmail as the mail channel

Resend can only deliver to addresses outside your own once you own and verify a sending domain. A Gmail (or Google Workspace) mailbox needs no domain, so it is the quickest way to email the real addresses in a workbook **and** to read their replies from the same place. This page covers both halves. Nothing here sends mail until you switch it on, and the single-recipient test comes first.

## What it does

| Half          | How                                                                                                                                                                         | Code                                                                               |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Sending**   | SMTP (`smtp.gmail.com:465`) with an App Password. Same outbox, allowlist, suppression list and retries as Resend.                                                           | `lib/email/gmail-smtp.ts`, `lib/email/service.ts`                                  |
| **Receiving** | Each scheduler beat (`POST /api/v1/integrations/tick`) first reads unread replies over IMAP (`imap.gmail.com:993`) and feeds each into the same pipeline as `inbound-rsvp`. | `lib/integrations/gmail-inbox.ts`, `gmail-imap.ts`, `gmail-runtime.ts`, tick route |

No automation by anyone else is needed: the mailbox that sends is the mailbox that is read. Replies need no Reply-To (leave `REPLY_TO_EMAIL` empty so they come back to the sending address).

## Set up (you do this; never paste the password into chat)

1. Use a dedicated Google account for the project, not a personal one.
2. Turn on **2-Step Verification**, then create an **App Password** (Google Account > Security > App passwords). It is 16 letters.
3. In Gmail settings, make sure **IMAP is enabled** (Settings > Forwarding and POP/IMAP).
4. Put these in `.env.local` yourself (and later in Vercel, server-side only):

```bash
EMAIL_PROVIDER=gmail
EMAIL_INBOUND=gmail
GMAIL_USER=the.project.account@gmail.com
GMAIL_APP_PASSWORD=abcdefghijklmnop
EMAIL_ALLOWLIST=your.own.address@example.org   # exactly one address for the first test
EMAIL_SEND_MODE=live                            # leave unset until the test below has passed
# Only if a scripted sender marks its replies "Auto-Submitted: auto-generated":
# INBOUND_ACCEPT_AUTO_GENERATED=true
```

## First test: one email to yourself

```bash
node --env-file=.env.local scripts/email/live-test-email.mjs            # dry run, sends nothing
LIVE_TEST_CONFIRM="SEND-ONE-TEST-EMAIL-TO:<your address>" node --env-file=.env.local scripts/email/live-test-email.mjs --send
```

The command refuses unless the allowlist holds exactly one non-`*` address, the Gmail settings are valid and the confirmation names that address. Then reply to the message from your own mail client.

## Rules the reader follows

- It only considers mail whose subject carries the event tag, such as `Re: [EV-01] You are invited`. Everything else in the mailbox is left unread and untouched.
- Our own outgoing mail is skipped (its Message-ID starts with `<bb-`), so a test sent to the mailbox that is being read is not read back as a guest reply.
- A message is marked read only once the service has dealt with it: applied, a duplicate, ignored as automatic, held, or rejected for good (unknown event or guest). A temporary failure leaves it unread and the next beat retries; the Message-ID makes a retry safe, so a reply is never applied twice.
- Out-of-office replies and delivery notices are ignored exactly as for the HTTP endpoint. A reply that is only _wording_-automatic is held for a person to confirm.
- It reads at most 25 messages per beat, within a third of the beat's time budget, and looks back `GMAIL_POLL_DAYS` days (default 7).
- The poll never stops the scheduler: a mailbox error is reported as `inbox: { ok: false }` in the tick result, with a fixed message that never contains the account name.

## `Auto-Submitted: auto-generated`

By default a reply carrying `Auto-Submitted: auto-generated` is ignored (real auto-responders use `auto-replied`, which stays ignored). If replies are produced by a script or test harness that sets this header, those replies would be dropped silently. Set `INBOUND_ACCEPT_AUTO_GENERATED=true` to read them as normal replies. Out-of-office, delivery-notice and no-reply senders are still ignored either way.

## Limits to know about

- **No idempotency key at SMTP.** The outbox claims each message before sending and every message gets a Message-ID derived from its key, but a crash between "Gmail accepted it" and "recorded as sent" can send that one message twice. Resend avoids this server-side; Gmail cannot.
- **Daily limits.** A consumer Gmail account sends roughly 500 messages a day (Workspace about 2,000). The outbox retries later sends when Gmail refuses with a 4xx.
- **Bounces are not suppressed automatically.** There is no webhook; a bounce arrives as mail in the mailbox and is ignored by the reply filter. Check the mailbox for bounce notices before widening the allowlist.
- **App Passwords stop working** if 2-Step Verification is turned off or the password is revoked. The tick then reports `inbox: { ok: false }` and sends fail with `AUTH_FAILED` (not retried).
- **Serverless.** The IMAP connection is opened and closed within one beat. It needs outbound TCP, which Vercel's Node.js runtime allows.

## Rollback

Unset `EMAIL_PROVIDER` and `EMAIL_INBOUND` (sending returns to Resend or simulated) and revoke the App Password in Google Account > Security.
