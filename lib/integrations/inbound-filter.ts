// Decides, BEFORE the RSVP engine sees anything, whether an inbound email is a person replying or an automatic message: an out-of-office reply, a delivery
// notification or bounce, a read receipt, a no-reply system. Automatic messages must never reach the engine, because the engine would read them as unclear
// replies and email the sender a clarification, which an auto-responder could answer again: a loop.
//
// Three outcomes:
//   human                a person's reply: processed normally
//   auto_reply / bounce  a strong signal (RFC 3834 Auto-Submitted, a delivery-status report, a mailer-daemon sender, an "Automatic reply" subject, ...):
//                        recorded and ignored; nothing is sent
//   possible_auto_reply  only wording looks automatic (for example "I am out of office ... will respond when I return"): HELD, not processed and not
//                        answered, and counted on the dashboard. The automation can resubmit it with treat_as_human=true after a person has looked.
// Wording alone never discards a message that also reads like an RSVP ("I'm out of office that week but yes, count me in" is a reply).

export type InboundClass = "human" | "auto_reply" | "bounce" | "possible_auto_reply";
export interface Classification {
  kind: InboundClass;
  reasons: string[];
}
export interface InboundMessage {
  from?: string;
  subject?: string;
  body: string;
  /** Header names are matched case-insensitively. */
  headers?: Record<string, string>;
}

const AUTO_SUBJECT =
  /^(?:(?:re|fw|fwd)\s*:\s*)*(?:automatic reply|auto(?:matic)?[-\s]?(?:reply|response|responder)|autoreply|out of (?:the )?office|out-of-office|ooo\b|away from (?:the )?office|(?:on|away on) (?:annual |paid |medical )?leave|vacation (?:reply|response|notice))/i;
const BOUNCE_SUBJECT =
  /^(?:(?:re|fw|fwd)\s*:\s*)*(?:undeliverable|undelivered mail|delivery (?:status )?notification|delivery has failed|mail delivery (?:failed|subsystem|system)|returned mail|failure notice|delivery failure|message not delivered|your message (?:could not be|couldn't be|wasn't|was not) delivered|read:|not read:)/i;
const SYSTEM_SENDER = /^(?:mailer-daemon|mail-daemon|mailerdaemon|postmaster)$/i;
const NOREPLY_SENDER =
  /^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|noreply)(?:[-_.+].*)?$/i;
const WEAK_BODY: RegExp[] = [
  /\b(?:i am|i'm|i will be|i shall be) (?:currently |now )?(?:out of (?:the )?office|away|on (?:annual |paid |medical )?leave|on vacation|travell?ing|unavailable)/i,
  /\bthis is an? (?:auto(?:matic(?:ally)?)?[-\s]?(?:generated|reply|response|message)|automated (?:reply|response|message))/i,
  /\b(?:automatic(?:ally)?[-\s]generated|auto-?generated) (?:reply|response|message|e-?mail)/i,
  /\bdo not reply to this (?:e-?mail|message)/i,
  /\byour message (?:could not be|couldn't be|was not|wasn't) delivered/i,
  /\bdelivery to the following recipients? (?:has )?failed/i,
  /\bi (?:will|shall) (?:respond|reply|get back to you|be back) (?:when|on|after|upon) (?:i return|my return|i(?:'m| am) back|returning)/i,
];
/** Wording that makes a short message an RSVP even if it also mentions being away. */
const RSVP_WORDS =
  /\b(?:yes|yeah|yep|count me in|(?:we|i)(?:'ll| will) (?:be there|come|attend|join)|can(?:'|no)?t make it|cannot (?:come|attend|make it)|not (?:able to )?(?:come|attend|make it|coming)|sorry,? (?:i|we) (?:can|won)|bringing|plus[-\s]?one|happy to (?:attend|come)|decline|no thanks|vegetarian|vegan|allerg)/i;
const LONG_BODY = 700;

const header = (h: Record<string, string> | undefined, name: string): string | undefined => {
  if (!h) return undefined;
  for (const [k, v] of Object.entries(h))
    if (k.trim().toLowerCase() === name) return String(v).trim();
  return undefined;
};

export function classifyInbound(m: InboundMessage): Classification {
  const reasons: string[] = [];
  let kind: InboundClass = "human";
  const mark = (k: Exclude<InboundClass, "human" | "possible_auto_reply">, why: string) => {
    reasons.push(why);
    if (kind === "human" || (kind === "auto_reply" && k === "bounce")) kind = k;
  };

  // ---- strong signals: headers
  const autoSubmitted = header(m.headers, "auto-submitted");
  if (autoSubmitted && autoSubmitted.toLowerCase() !== "no")
    mark("auto_reply", `Auto-Submitted: ${autoSubmitted.slice(0, 40)}`);
  const precedence = header(m.headers, "precedence")?.toLowerCase();
  if (precedence && ["bulk", "junk", "auto_reply", "auto-reply", "autoreply"].includes(precedence))
    mark("auto_reply", `Precedence: ${precedence}`);
  for (const h of ["x-autoreply", "x-autorespond", "x-autoresponse"])
    if (header(m.headers, h)) mark("auto_reply", `${h} header`);
  if (header(m.headers, "x-failed-recipients")) mark("bounce", "X-Failed-Recipients header");
  const ct = header(m.headers, "content-type")?.toLowerCase() ?? "";
  if (/multipart\/report|report-type\s*=\s*(?:delivery-status|disposition-notification)/.test(ct))
    mark("bounce", "delivery or disposition report");
  if (header(m.headers, "return-path")?.replace(/\s/g, "") === "<>")
    mark("bounce", "empty Return-Path");

  // ---- strong signals: sender and subject
  const local = (m.from ?? "")
    .trim()
    .toLowerCase()
    .replace(/^.*</, "")
    .split("@")[0]
    .replace(/[>"\s]/g, "");
  if (SYSTEM_SENDER.test(local)) mark("bounce", `system sender ${local}`);
  else if (NOREPLY_SENDER.test(local)) mark("auto_reply", "no-reply sender");
  const subject = (m.subject ?? "").trim();
  if (BOUNCE_SUBJECT.test(subject)) mark("bounce", "delivery-notice subject");
  else if (AUTO_SUBJECT.test(subject)) mark("auto_reply", "automatic-reply subject");

  if (kind !== "human") return { kind, reasons };

  // ---- weak signals: wording, only for short messages that do not also read like an RSVP
  const text = m.body.slice(0, 1500);
  const weakHeader = !!header(m.headers, "x-auto-response-suppress");
  const wording = WEAK_BODY.some((re) => re.test(text));
  if ((wording || weakHeader) && m.body.length < LONG_BODY && !RSVP_WORDS.test(text)) {
    return {
      kind: "possible_auto_reply",
      reasons: [wording ? "automatic-looking wording" : "X-Auto-Response-Suppress header"],
    };
  }
  return { kind: "human", reasons: [] };
}
