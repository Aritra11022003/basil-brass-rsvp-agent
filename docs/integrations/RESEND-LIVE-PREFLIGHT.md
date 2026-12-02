# Resend live preflight: first single-recipient test

Nothing in this document sends to a guest. The first real email goes to ONE address you choose, through a command that is a dry run unless you confirm it twice.

## 1. Variables to set in `.env.local` (you edit the file; nothing here touches it)

| Variable                                                                           | Value                                         | Where it comes from                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `RESEND_API_KEY`                                                                   | `re_...`                                      | Resend dashboard > API Keys > Create API Key. Permission "Sending access", restricted to your sending domain. Shown once: copy it straight into `.env.local`                                                                                                                                     |
| `RESEND_FROM_EMAIL`                                                                | `Basil & Brass <events@your-domain>`          | An address on a domain that shows **Verified** under Resend > Domains. Add the domain, then publish the DNS records Resend lists (SPF, DKIM, and the return-path record), wait for Verified                                                                                                      |
| `EMAIL_ALLOWLIST`                                                                  | your ONE test address                         | Your own mailbox. Exactly one address, never `*`, for the first test                                                                                                                                                                                                                             |
| `EMAIL_SEND_MODE`                                                                  | `live`                                        | Leave `simulated` until you want the app itself to send; the test command does not need it                                                                                                                                                                                                       |
| `REPLY_TO_EMAIL`                                                                   | the monitored reply address                   | The mailbox Mihir's automation reads (confirm with him). Optional for the test; the test email carries it when set                                                                                                                                                                               |
| `RESEND_WEBHOOK_SECRET`                                                            | `whsec_...`                                   | Resend > Webhooks > Add endpoint: URL `https://<your-deployment>/api/v1/integrations/resend-webhook`, events `email.bounced`, `email.complained`, `email.suppressed`, `email.delivery_delayed`. Open the endpoint and copy its Signing Secret. Needed for the live app, not for the test command |
| `INBOUND_RSVP_SECRET`, `LIVE_ADMIN_SECRET`, `LIVE_VIEW_SECRET`, `TICK_ONLY_SECRET` | four different random strings, 24+ characters | You generate them, for example `openssl rand -base64 32` four times. Not needed for the test command                                                                                                                                                                                             |

Never paste a secret into chat.

## 2. What is already verified in code (tests, no network)

- **Allowlist:** with one allowlisted address, a guest address is refused before the Resend client is called (`tests/unit/live-test-email.test.ts`). Placeholder domains (example.com and similar) are always refused. Live mode without an allowlist falls back to simulated.
- **Sender:** a missing, malformed or placeholder sender keeps the app simulated and says why. Whether the domain is truly verified can only be seen in the Resend dashboard (or via the DNS look-up below).
- **Webhook signatures:** the endpoint verifies the Svix signature and timestamp; unsigned, stale or tampered requests are refused (`tests/unit/resend-webhook.test.ts`).
- **Reply-To:** set only on guest mail, validated as a real address, ignored if it is a placeholder (`tests/unit/live-email-integration.test.ts`, `tests/unit/readiness.test.ts`).
- **Inbound replies and duplicates:** `tests/unit/inbound-rsvp-route.test.ts`, `tests/unit/mihir-handoff-contract.test.ts`.

## 3. Dry run (sends nothing)

```bash
node --env-file=.env.local scripts/email/live-test-email.mjs --dns
```

It lists every problem, prints the masked recipient, sender and Reply-To, and (with `--dns`) looks up SPF, DKIM and DMARC for the sender domain. Fix every `PROBLEM` line first.

## 4. The single test send (do not run until you approve)

One command sends one email, to the one allowlisted address. It needs `--send` AND an environment value that names your address:

```bash
LIVE_TEST_CONFIRM="SEND-ONE-TEST-EMAIL-TO:<your allowlisted address>" node --env-file=.env.local scripts/email/live-test-email.mjs --send
```

The message: subject `[EV-TEST] Basil & Brass email test`, plain text, automatic-message headers, your Reply-To. The idempotency key is per address per day, so running it twice does not send twice. Check in your inbox: it arrived (not in spam), the sender and Reply-To are right, and in Resend > Emails it shows Delivered.

## 5. After the test succeeds

Reply to the test email and confirm the reply reaches the Reply-To mailbox. Only then consider enabling `EMAIL_SEND_MODE=live` in the app against a disposable event whose guests are all your own addresses.
