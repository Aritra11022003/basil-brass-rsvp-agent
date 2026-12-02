#!/usr/bin/env node
// LOCAL inbound-reply rehearsal. It talks to a server on localhost only and refuses any other host. Email must be SIMULATED on that server (the script checks
// each response says so), so nothing is sent. The only guest in every test event is the address in EMAIL_ALLOWLIST (your own).
//   EMAIL_SEND_MODE=simulated RESEND_API_KEY= npx next start -p 3217     (in another terminal; the secrets come from .env.local)
//   node --env-file=.env.local scripts/email/inbound-local-test.mjs http://localhost:3217
import ExcelJS from "exceljs";

const base = (process.argv[2] ?? "http://localhost:3217").replace(/\/$/, "");
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) {
  console.error("Refusing: this rehearsal only talks to a local server (http://localhost:PORT).");
  process.exit(2);
}
const guest = (process.env.EMAIL_ALLOWLIST ?? "").split(",")[0]?.trim().toLowerCase();
const admin = process.env.LIVE_ADMIN_SECRET;
const inboundSecret = process.env.INBOUND_RSVP_SECRET;
if (!guest || !admin || !inboundSecret) {
  console.error(
    "EMAIL_ALLOWLIST, LIVE_ADMIN_SECRET and INBOUND_RSVP_SECRET must be set (run with --env-file=.env.local).",
  );
  process.exit(2);
}
const mask = (a) => String(a).replace(/^(.).*(@.*)$/, "$1***$2");
let failed = 0;
const check = (name, cond, detail = "") => {
  if (!cond) failed += 1;
  console.log(`  ${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : detail ? `  (${detail})` : ""}`);
};
const stamp = Date.now().toString(36);

async function workbook(eventId, name) {
  const wb = new ExcelJS.Workbook();
  const g = wb.addWorksheet("Guests");
  g.addRow(["guest_id", "name", "email", "vip"]);
  g.addRow(["G001", "Test Guest", guest, "no"]);
  const e = wb.addWorksheet("Event");
  e.addRow([
    "event_id",
    "event_name",
    "venue_capacity",
    "host_email",
    "reminder_gap_minutes",
    "rsvp_window_minutes",
  ]);
  e.addRow([eventId, name, 5, guest, 30, 120]);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
async function createEvent(eventId, name) {
  const form = new FormData();
  form.append("file", new Blob([await workbook(eventId, name)]), "test-event.xlsx");
  const r = await fetch(`${base}/api/v1/integrations/events`, {
    method: "POST",
    headers: { authorization: `Bearer ${admin}` },
    body: form,
  });
  return { status: r.status, json: await r.json() };
}
const inbound = async (payload) => {
  const r = await fetch(`${base}/api/v1/integrations/inbound-rsvp`, {
    method: "POST",
    headers: { authorization: `Bearer ${inboundSecret}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { status: r.status, json: await r.json() };
};
const readEvent = async (eventId) =>
  (
    await (
      await fetch(`${base}/api/v1/integrations/events/${eventId}`, {
        headers: { authorization: `Bearer ${admin}` },
      })
    ).json()
  ).data;

// What a Gmail reply looks like to the automation: a display name in From, a quoted copy of our message under the new text, and Gmail's own headers.
const gmailReply = (eventId, messageId, text, extra = {}) => ({
  message_id: messageId,
  event_id: eventId,
  from: `Test Guest <${guest}>`,
  subject: `Re: [${eventId}] You are invited`,
  body: `${text}\n\nOn Tue, 1 Dec 2026 at 19:36 Basil & Brass <events@example-sender.dev> wrote:\n> You are invited to the dinner. Please reply to let us know whether you can come.\n> We hope to see you there.`,
  received_at: new Date().toISOString(),
  headers: {
    "Content-Type": 'text/plain; charset="UTF-8"',
    "Return-Path": `<${guest}>`,
    "Message-ID": messageId,
    Precedence: "",
  },
  ...extra,
});

console.log(`Local inbound rehearsal against ${base}; the only guest is ${mask(guest)}\n`);

// --- A: a clear yes ---------------------------------------------------------------------------------------------------------------------------------
const A = `EV-TEST-A-${stamp}`.toUpperCase();
console.log(`A. A clear "yes" (event ${A})`);
let r = await createEvent(A, "Inbound Test A");
check(
  "event created",
  r.status === 201 || r.status === 200,
  `HTTP ${r.status} ${r.json?.error?.code ?? ""}`,
);
check(
  "email is simulated on the server (nothing can be sent)",
  r.json?.data?.email?.mode === "simulated" || JSON.stringify(r.json).includes('"simulated"'),
  JSON.stringify(r.json?.data?.email),
);
const idA = `<CAyes${stamp}@mail.gmail.com>`;
r = await inbound(gmailReply(A, idA, "Yes, I'll be there! Looking forward to it."));
check(
  "the Gmail-shaped payload is accepted (200)",
  r.status === 200,
  `HTTP ${r.status} ${r.json?.error?.code ?? ""}`,
);
check("processed once, not a duplicate", r.json?.data?.duplicate === false);
check(
  "guest matched and CONFIRMED",
  r.json?.data?.guest_id === "G001" && r.json?.data?.guest_status === "CONFIRMED",
  JSON.stringify(r.json?.data?.outcome),
);
const ack = (r.json?.data?.emails ?? []).filter((e) => e.kind === "acknowledgement");
check(
  "exactly one acknowledgement, simulated, to the guest",
  ack.length === 1 && ack[0].state === "simulated" && ack[0].to === guest,
  JSON.stringify((r.json?.data?.emails ?? []).map((e) => [e.kind, e.state])),
);
check(
  "the acknowledgement subject carries the event id",
  /^\[EV-TEST-A/i.test(ack[0]?.subject ?? ""),
  ack[0]?.subject,
);
const again = await inbound(gmailReply(A, idA, "Yes, I'll be there! Looking forward to it."));
check(
  "the same message again is a duplicate (200) and sends nothing",
  again.status === 200 &&
    again.json?.data?.duplicate === true &&
    again.json.data.emails.length === 0,
);
const stateA = await readEvent(A);
const kindsA = (stateA?.deliveries ?? []).map((d) => d.kind);
check(
  "the delivery log holds exactly one invitation and one acknowledgement",
  kindsA.filter((k) => k === "invitation").length === 1 &&
    kindsA.filter((k) => k === "acknowledgement").length === 1,
  kindsA.join(","),
);

// --- B: an unclear answer ---------------------------------------------------------------------------------------------------------------------------
const B = `EV-TEST-B-${stamp}`.toUpperCase();
console.log(`\nB. An unclear answer (event ${B})`);
r = await createEvent(B, "Inbound Test B");
check("event created", r.status === 201 || r.status === 200, `HTTP ${r.status}`);
r = await inbound(gmailReply(B, `<CAmaybe${stamp}@mail.gmail.com>`, "Maybe, I am not sure yet."));
check("accepted (200)", r.status === 200, `HTTP ${r.status} ${r.json?.error?.code ?? ""}`);
const clar = (r.json?.data?.emails ?? []).filter((e) => e.kind === "clarification");
check(
  "exactly one clarification email (simulated) and no acknowledgement",
  clar.length === 1 &&
    clar[0].state === "simulated" &&
    !(r.json.data.emails ?? []).some((e) => e.kind === "acknowledgement"),
  JSON.stringify((r.json?.data?.emails ?? []).map((e) => [e.kind, e.state])),
);
r = await inbound(gmailReply(B, `<CAmaybe2${stamp}@mail.gmail.com>`, "Still not sure, sorry."));
check(
  "a second unclear answer does NOT trigger a second clarification",
  r.status === 200 && !(r.json?.data?.emails ?? []).some((e) => e.kind === "clarification"),
  JSON.stringify((r.json?.data?.emails ?? []).map((e) => e.kind)),
);

// --- C: an automatic reply --------------------------------------------------------------------------------------------------------------------------
const C = `EV-TEST-C-${stamp}`.toUpperCase();
console.log(`\nC. An out-of-office reply (event ${C})`);
r = await createEvent(C, "Inbound Test C");
r = await inbound(
  gmailReply(C, `<CAooo${stamp}@mail.gmail.com>`, "I am out of the office until Monday.", {
    subject: `Automatic reply: [${C}] You are invited`,
    headers: { "Auto-Submitted": "auto-replied" },
  }),
);
check(
  "ignored as an automatic reply, nothing sent",
  r.status === 200 &&
    r.json?.data?.ignored?.kind === "auto_reply" &&
    r.json.data.emails.length === 0,
  JSON.stringify(r.json?.data?.ignored),
);
const stateC = await readEvent(C);
check(
  "the guest's status is unchanged by the automatic reply",
  !(stateC?.deliveries ?? []).some(
    (d) => d.kind === "acknowledgement" || d.kind === "clarification",
  ),
);

// --- D: protection ----------------------------------------------------------------------------------------------------------------------------------
console.log("\nD. Protection");
const bad = await fetch(`${base}/api/v1/integrations/inbound-rsvp`, {
  method: "POST",
  headers: {
    authorization: "Bearer wrong-secret-wrong-secret-0000",
    "content-type": "application/json",
  },
  body: "{}",
});
check("a wrong secret is refused (401)", bad.status === 401);
r = await inbound(
  gmailReply(A, `<CAstranger${stamp}@mail.gmail.com>`, "Yes", {
    from: "stranger@elsewhere-domain.io",
  }),
);
check(
  "an address that is not a guest is refused (422 GUEST_NOT_FOUND)",
  r.status === 422 && r.json?.error?.code === "GUEST_NOT_FOUND",
  `HTTP ${r.status}`,
);

console.log(
  failed === 0
    ? "\nALL CHECKS PASSED. Nothing was sent: email was simulated."
    : `\n${failed} CHECK(S) FAILED.`,
);
process.exit(failed === 0 ? 0 : 1);
