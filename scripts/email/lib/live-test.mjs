// Gates and payload for the SINGLE-RECIPIENT live test email. Pure functions: no network, no environment access, no secrets in any output.
// The command (scripts/email/live-test-email.mjs) is a dry run unless it is given --send AND the confirmation token below. It never reads a guest
// list, never touches the database, and can address exactly one person: the one address in EMAIL_ALLOWLIST.

const RESERVED = new Set([
  "example.com",
  "example.net",
  "example.org",
  "example.edu",
  "localhost",
  "invalid",
  "test",
  "local",
  "localdomain",
  "domain.com",
  "email.com",
  "test.com",
  "mailinator.com",
]);
const RESERVED_SUFFIXES = [
  ".example",
  ".invalid",
  ".test",
  ".localhost",
  ".local",
  ".example.com",
  ".example.net",
  ".example.org",
];
const SIMPLE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

export function bareAddress(value) {
  const v = String(value ?? "").trim();
  const m = /<([^<>]+)>\s*$/.exec(v);
  const a = (m ? m[1] : v).trim();
  return SIMPLE.test(a) && a.length <= 254 ? a.toLowerCase() : null;
}
export function isReserved(address) {
  const a = bareAddress(address);
  if (!a) return true;
  const d = a.slice(a.lastIndexOf("@") + 1);
  return RESERVED.has(d) || RESERVED_SUFFIXES.some((s) => d.endsWith(s));
}
export const maskAddress = (a) => (a ? `${a[0]}***${a.slice(a.lastIndexOf("@"))}` : "(none)");
export const confirmationToken = (recipient) => `SEND-ONE-TEST-EMAIL-TO:${recipient}`;
export const TEST_EVENT_ID = "EV-TEST";

/** Returns { ok, recipient, from, replyTo, problems[], notes[] }. Never includes the API key. */
export function evaluateGates(env) {
  const problems = [];
  const notes = [];
  const gmail = (env.EMAIL_PROVIDER ?? "").trim().toLowerCase() === "gmail";
  let fromRaw;
  if (gmail) {
    if (!/^[a-z]{16}$/i.test((env.GMAIL_APP_PASSWORD ?? "").replace(/\s+/g, "")))
      problems.push("GMAIL_APP_PASSWORD is missing or is not a 16-letter Google App Password");
    fromRaw = (env.GMAIL_USER ?? "").trim();
  } else {
    if (!/^re_[A-Za-z0-9_-]{8,}$/.test((env.RESEND_API_KEY ?? "").trim()))
      problems.push("RESEND_API_KEY is missing or is not shaped like a Resend key (re_...)");
    fromRaw = (env.RESEND_FROM_EMAIL ?? env.EMAIL_FROM ?? "").trim();
  }
  const fromAddr = bareAddress(fromRaw);
  if (!fromAddr || isReserved(fromAddr))
    problems.push(
      `${gmail ? "GMAIL_USER" : "RESEND_FROM_EMAIL"} is missing, invalid, or a placeholder address`,
    );
  const list = (env.EMAIL_ALLOWLIST ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  let recipient = null;
  if (list.length !== 1)
    problems.push(
      `EMAIL_ALLOWLIST must contain exactly ONE address for the first test (it has ${list.length})`,
    );
  else if (list[0] === "*") problems.push("EMAIL_ALLOWLIST must not be * for the first test");
  else {
    recipient = bareAddress(list[0]);
    if (!recipient || isReserved(recipient))
      problems.push("the EMAIL_ALLOWLIST address is invalid or a placeholder");
  }
  if (env.LIVE_TEST_RECIPIENT && recipient && bareAddress(env.LIVE_TEST_RECIPIENT) !== recipient)
    problems.push("LIVE_TEST_RECIPIENT is not the single EMAIL_ALLOWLIST address");
  let replyTo = null;
  if (env.REPLY_TO_EMAIL?.trim()) {
    replyTo = bareAddress(env.REPLY_TO_EMAIL);
    if (!replyTo || isReserved(replyTo)) {
      problems.push("REPLY_TO_EMAIL is not a valid, real address");
      replyTo = null;
    }
  } else notes.push("REPLY_TO_EMAIL is not set: the test email carries no Reply-To");
  if (env.EMAIL_SEND_MODE !== "live")
    notes.push(
      "EMAIL_SEND_MODE is not 'live' (the app stays simulated; this test command does not depend on it)",
    );
  return {
    ok: problems.length === 0,
    recipient,
    from: fromRaw || null,
    provider: gmail ? "gmail" : "resend",
    fromDomain: fromAddr ? fromAddr.slice(fromAddr.lastIndexOf("@") + 1) : null,
    replyTo,
    problems,
    notes,
  };
}

/** The exact message that would be sent. The subject carries the event id like every real email; the body says it is a test. */
export function buildTestMessage(gates, now = new Date()) {
  const stamp = now.toISOString().slice(0, 10);
  return {
    from: gates.from,
    to: [gates.recipient],
    subject: `[${TEST_EVENT_ID}] Basil & Brass email test`,
    text: "This is a single test message from the Basil & Brass RSVP Agent, sent to check delivery, the sender domain and Reply-To. No action is needed. If you reply, the reply goes to the configured Reply-To address.",
    ...(gates.replyTo ? { replyTo: gates.replyTo } : {}),
    headers: {
      "Auto-Submitted": "auto-generated",
      "X-Auto-Response-Suppress": "OOF, AutoReply, RN, NRN",
    },
    // Same key for the same recipient on the same day: Resend then refuses to create a second email if the command is run twice by mistake.
    idempotencyKey: `live-test:${stamp}:${gates.recipient}`,
  };
}

/** Whether a real send may happen: --send plus the token that names the recipient. */
export function sendDecision(argv, env, gates) {
  if (!argv.includes("--send")) return { send: false, reason: "dry run (no --send)" };
  if (!gates.ok) return { send: false, reason: "gates failed" };
  if (env.LIVE_TEST_CONFIRM !== confirmationToken(gates.recipient))
    return {
      send: false,
      reason: `LIVE_TEST_CONFIRM must equal ${confirmationToken(gates.recipient)}`,
    };
  return { send: true, reason: "confirmed" };
}
