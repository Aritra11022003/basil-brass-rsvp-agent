#!/usr/bin/env node
// Single-recipient live test email. DRY RUN by default: it checks the configuration, prints what would be sent (recipient masked) and, with --dns, looks up
// the sender domain's SPF/DKIM/DMARC records. It sends ONE email only with --send AND LIVE_TEST_CONFIRM=SEND-ONE-TEST-EMAIL-TO:<your address>.
//   node --env-file=.env.local scripts/email/live-test-email.mjs [--dns]
//   LIVE_TEST_CONFIRM="SEND-ONE-TEST-EMAIL-TO:<address>" node --env-file=.env.local scripts/email/live-test-email.mjs --send
import { resolveTxt } from "node:dns/promises";
import nodemailer from "nodemailer";
import { Resend } from "resend";
import {
  buildTestMessage,
  evaluateGates,
  maskAddress,
  sendDecision,
  confirmationToken,
} from "./lib/live-test.mjs";

const argv = process.argv.slice(2);
const gates = evaluateGates(process.env);
console.log("Basil & Brass: live test email preflight (the API key is never printed)\n");
console.log(`  recipient : ${maskAddress(gates.recipient)}`);
console.log(`  provider  : ${gates.provider}`);
console.log(`  sender    : ${gates.from ?? "(missing)"}`);
console.log(`  reply-to  : ${gates.replyTo ? maskAddress(gates.replyTo) : "(none)"}`);
for (const n of gates.notes) console.log(`  note      : ${n}`);
for (const p of gates.problems) console.log(`  PROBLEM   : ${p}`);

if (argv.includes("--dns") && gates.fromDomain && gates.provider === "gmail")
  console.log("\n  --dns is skipped: Gmail signs and authenticates the message itself.");
else if (argv.includes("--dns") && gates.fromDomain) {
  const look = async (name) => (await resolveTxt(name).catch(() => [])).map((r) => r.join(""));
  const d = gates.fromDomain;
  const spf = [...(await look(d)), ...(await look(`send.${d}`))].some((t) => /^v=spf1/i.test(t));
  const dkim = (await look(`resend._domainkey.${d}`)).some((t) => /p=[A-Za-z0-9+/=]{20,}/.test(t));
  const dmarc = (await look(`_dmarc.${d}`)).some((t) => /^v=DMARC1/i.test(t));
  console.log(
    `\n  DNS for ${d}: SPF ${spf ? "found" : "NOT found"}, DKIM ${dkim ? "found" : "NOT found"}, DMARC ${dmarc ? "found" : "NOT found"}`,
  );
  console.log("  (also confirm the domain shows Verified in the Resend dashboard)");
}

const decision = sendDecision(argv, process.env, gates);
if (!decision.send) {
  console.log(`\nNOTHING WAS SENT: ${decision.reason}.`);
  if (gates.ok)
    console.log(
      `To send exactly one test email, run with --send and LIVE_TEST_CONFIRM=${confirmationToken(gates.recipient)}`,
    );
  process.exit(gates.ok || !argv.includes("--send") ? 0 : 1);
}
const message = buildTestMessage(gates);
if (gates.provider === "gmail") {
  try {
    const transport = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: {
        user: process.env.GMAIL_USER.trim(),
        pass: process.env.GMAIL_APP_PASSWORD.replace(/\s+/g, ""),
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
    const info = await transport.sendMail({
      from: message.from,
      to: message.to[0],
      subject: message.subject,
      text: message.text,
      headers: message.headers,
      ...(message.replyTo ? { replyTo: message.replyTo } : {}),
    });
    console.log(`\nSENT ONE test email through Gmail. Message-ID: ${info.messageId}`);
  } catch (e) {
    console.error(
      `\nGmail refused the message (${e?.code ?? "error"}). Check the address, that 2-Step Verification is on, and the App Password.`,
    );
    process.exit(1);
  }
  process.exit(0);
}
const { data, error } = await new Resend(process.env.RESEND_API_KEY.trim()).emails.send(
  {
    from: message.from,
    to: message.to,
    subject: message.subject,
    text: message.text,
    headers: message.headers,
    ...(message.replyTo ? { replyTo: message.replyTo } : {}),
  },
  { idempotencyKey: message.idempotencyKey },
);
if (error) {
  console.error(
    `\nResend refused the message: ${error.name}: ${String(error.message).slice(0, 200)}`,
  );
  process.exit(1);
}
console.log(`\nSENT ONE test email. Resend message id: ${data?.id}`);
