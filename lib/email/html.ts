import type { EmailRequest } from "./types";

// The branded HTML twin of a plain-text message. The text is ALWAYS sent too (multipart/alternative), and every character that came from data is escaped,
// so nothing a guest or a workbook contains can become markup. Inline styles and tables only: mail clients strip <style> and ignore modern layout.

const NAVY = "#14264a";
const GOLD = "#b08a3c";
const BG = "#eef0fa";
const INK = "#1a2233";
const MUTED = "#5b6577";
const PANEL = "#e8eefc";
const BLUE = "#2f6fd6";
const SERIF = "Georgia, 'Times New Roman', serif";
const SANS = "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const LABEL: Record<string, string> = {
  invitation: "Invitation",
  reminder: "A gentle reminder",
  clarification: "A quick question",
  acknowledgement: "Your reply is noted",
  waitlist: "Waitlist",
  final_headcount: "Final headcount",
  host_notification: "Host update",
  reply: "Reply",
  rejected_reply: "About your reply",
};

const DIETARY = [
  "Vegetarian",
  "Vegan",
  "Jain",
  "Eggetarian",
  "Gluten-free",
  "Dairy-free",
  "Nut allergy",
  "Halal",
];

function mailto(address: string, subject: string, body: string): string {
  return `mailto:${address}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function paragraphs(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(
      (p) =>
        `<p style="margin:0 0 16px;font:16px/1.65 ${SANS};color:${INK};">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`,
    )
    .join("");
}

function button(href: string, label: string, primary: boolean): string {
  const style = primary
    ? `background:${NAVY};color:#ffffff;border:2px solid ${NAVY};`
    : `background:#ffffff;color:${NAVY};border:2px solid #d5dbea;`;
  return `<a href="${escapeHtml(href)}" style="display:inline-block;margin:0 10px 10px 0;padding:14px 22px;border-radius:999px;text-decoration:none;font:700 15px ${SANS};${style}">${escapeHtml(label)}</a>`;
}

/** Returns the full HTML document for a request. */
export function renderEmailHtml(
  request: EmailRequest,
  links?: { yes: string; no: string } | null,
): string {
  const subject = request.subject;
  const reference = /^\[([A-Za-z0-9_-]{1,40})\]/.exec(subject)?.[1] ?? "";
  const title = subject.replace(/^\[[^\]]*\]\s*/, "");
  const label = LABEL[request.kind] ?? "Message";
  const replyAddress = request.replyTo ?? request.from.replace(/^.*<([^>]+)>.*$/, "$1");
  const replySubject = /^re:/i.test(subject) ? subject : `Re: ${subject}`;
  const asksToRespond = request.kind === "invitation" || request.kind === "reminder";

  const buttons = asksToRespond
    ? `<p style="margin:22px 0 6px;font:700 17px ${SANS};color:${INK};">Will you be joining us?</p>
       <div>${button(links?.yes ?? mailto(replyAddress, replySubject, "Yes, I'll be there."), "Yes, I’ll be there", true)}${button(links?.no ?? mailto(replyAddress, replySubject, "Sorry, I can't make it."), "Sorry, I can’t make it", false)}</div>
       <p style="margin:6px 0 0;font:14px/1.6 ${SANS};color:${MUTED};">${links ? "Tap an answer and we will ask the rest on one short page." : "Tap an answer and your mail app opens a reply for you to send."} Or simply reply to this email in your own words.</p>`
    : "";

  const dietary =
    request.kind === "invitation"
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:26px 0 0;"><tr><td style="background:${PANEL};border-radius:16px;padding:22px;">
           <p style="margin:0 0 10px;font:700 12px ${SANS};letter-spacing:.12em;color:${BLUE};">COMING? ALSO TELL US</p>
           <p style="margin:0 0 10px;font:15px/1.6 ${SANS};color:${INK};"><b>Is anyone coming with you?</b> If so, how many? We already have you down, so count only the extra guests.</p>
           <p style="margin:0 0 10px;font:15px/1.6 ${SANS};color:${INK};"><b>Any dietary requirements</b> for anyone in your party?</p>
           <p style="margin:0;line-height:2.3;">${DIETARY.map((d) => (links ? `<a href="${escapeHtml(links.yes)}" style="display:inline-block;margin:0 6px 0 0;padding:4px 14px;border:1px solid #c9d5ef;border-radius:999px;background:#ffffff;font:15px ${SANS};color:${INK};text-decoration:none;">${d}</a>` : `<span style="display:inline-block;margin:0 6px 0 0;padding:4px 14px;border:1px solid #c9d5ef;border-radius:999px;background:#ffffff;font:15px ${SANS};color:${INK};">${d}</span>`)).join("")}</p>
           ${links ? `<p style="margin:12px 0 0;"><a href="${escapeHtml(links.yes)}" style="font:700 15px ${SANS};color:${BLUE};text-decoration:none;">Choose these on your RSVP page &rarr;</a></p>` : ""}
         </td></tr></table>`
      : "";

  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:${BG};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BG};"><tr><td align="center" style="padding:28px 14px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">
    <tr><td style="padding:0 6px 14px;font:700 15px ${SERIF};letter-spacing:.28em;color:${NAVY};">BASIL &amp; BRASS</td></tr>
    <tr><td style="background:#ffffff;border-radius:22px;border-top:6px solid ${GOLD};padding:34px 30px;">
      <p style="margin:0 0 10px;font:700 12px ${SANS};letter-spacing:.14em;text-transform:uppercase;color:${GOLD};">Basil &amp; Brass Events · ${escapeHtml(label)}</p>
      <h1 style="margin:0 0 20px;font:400 32px/1.2 ${SERIF};color:${NAVY};">${escapeHtml(title)}</h1>
      ${reference ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;border-top:1px solid #e3e7f0;border-bottom:1px solid #e3e7f0;"><tr><td style="padding:12px 0;font:700 12px ${SANS};letter-spacing:.1em;color:${MUTED};">REFERENCE</td><td style="padding:12px 0;font:14px ui-monospace,Menlo,Consolas,monospace;color:${INK};">${escapeHtml(reference)}</td></tr></table>` : ""}
      ${paragraphs(request.body)}
      ${buttons}
      ${dietary}
      <p style="margin:28px 0 4px;font:17px/1.6 ${SANS};color:${MUTED};">A single line in reply is more than enough.</p>
      <p style="margin:14px 0 0;font:italic 22px ${SERIF};color:${NAVY};">With warm regards,<br><b style="font-style:normal;">Basil &amp; Brass Events</b></p>
    </td></tr>
    <tr><td align="center" style="padding:18px 10px 0;font:13px/1.7 ${SANS};color:${MUTED};">Basil &amp; Brass Events · Pune<br>Reply to this email in your own words. Say “stop” and we will not write again.</td></tr>
  </table>
</td></tr></table>
</body></html>`;
}
