// Delivery through a Gmail (or Google Workspace) mailbox over SMTP, authenticated with an App Password. It needs no sending domain: the message
// leaves as the mailbox's own address, so it works for any recipient the allowlist permits. The transport is injected, so tests use a mock and nothing
// here reads the environment. Each message is sent as plain text plus a branded HTML alternative.
//
// SMTP has no server-side idempotency key. Two protections stand in for it: the outbox claims each message before sending (one send per claim),
// and every message gets a Message-ID derived from the idempotency key, so a duplicate that does slip through (a crash between "accepted" and
// "recorded") is recognisable as the same message by the recipient's mail client and by us.

import { renderEmailHtml } from "./html";
import { createHash } from "node:crypto";
import type { EmailProvider, EmailRequest, SendResult } from "./types";

/** The slice of a nodemailer transport this module uses. */
export interface GmailTransportLike {
  sendMail(message: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html?: string;
    replyTo?: string;
    messageId: string;
    headers?: Record<string, string>;
  }): Promise<{ messageId?: string }>;
}

/** The Message-ID for a request: stable for the same idempotency key, unique per message. */
export function stableMessageId(idempotencyKey: string, senderAddress: string): string {
  const domain = senderAddress.slice(senderAddress.lastIndexOf("@") + 1) || "mail.invalid";
  const hash = createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 32);
  return `<bb-${hash}@${domain}>`;
}

/** Errors that will never succeed on retry: bad credentials, a refused recipient or message. Everything else (timeouts, dropped connections, 4xx) is transient. */
export function classifySmtpError(error: unknown): { retryable: boolean; code: string } {
  const e = (error ?? {}) as { code?: string; responseCode?: number };
  if (e.code === "EAUTH") return { retryable: false, code: "AUTH_FAILED" };
  if (e.code === "EENVELOPE") return { retryable: false, code: "BAD_ENVELOPE" };
  if (typeof e.responseCode === "number") {
    if (e.responseCode >= 500) return { retryable: false, code: `SMTP_${e.responseCode}` };
    return { retryable: true, code: `SMTP_${e.responseCode}` };
  }
  if (e.code === "ETIMEDOUT" || e.code === "ESOCKET" || e.code === "ECONNECTION")
    return { retryable: true, code: e.code };
  return { retryable: true, code: "NETWORK" };
}

export class GmailSmtpProvider implements EmailProvider {
  readonly name = "gmail" as const;
  readonly live = true;
  constructor(
    private readonly transport: GmailTransportLike,
    private readonly senderAddress: string,
    private readonly timeoutMs = 15000,
    /** Builds the signed one-tap RSVP links for a request (invitations and reminders), or null when links are not configured. */
    private readonly rsvpLinks?: (request: EmailRequest) => { yes: string; no: string } | null,
  ) {}

  async send(request: EmailRequest): Promise<SendResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), this.timeoutMs);
      });
      const messageId = stableMessageId(request.idempotencyKey, this.senderAddress);
      const links = this.rsvpLinks?.(request) ?? null;
      // Deliverability: a named sender, a text part that mirrors the HTML (including the RSVP link), and a List-Unsubscribe header, which Gmail reads as
      // the sign of a legitimate sender. The unsubscribe is a plain reply: the guest-facing "stop" rule already handles it.
      const bare = request.from.replace(/^.*<([^>]+)>.*$/, "$1").trim();
      const unsubscribeTo = request.replyTo ?? bare;
      const text = links
        ? `${request.body}\n\nReply online (one short page): ${links.yes}\nOr just reply to this email in your own words.\n\nBasil & Brass Events, Pune. Reply "stop" and we will not write again.`
        : `${request.body}\n\nBasil & Brass Events, Pune. Reply "stop" and we will not write again.`;
      const call = this.transport.sendMail({
        from: /</.test(request.from) ? request.from : `"Basil & Brass Events" <${request.from}>`,
        to: request.to,
        subject: request.subject,
        text,
        html: renderEmailHtml(request, links),
        messageId,
        ...(request.replyTo ? { replyTo: request.replyTo } : {}),
        headers: {
          "List-Unsubscribe": `<mailto:${unsubscribeTo}?subject=${encodeURIComponent("stop")}>`,
          ...(request.headers ?? {}),
        },
      });
      const res = await Promise.race([call, timeout]);
      if (res === "timeout")
        return {
          ok: false,
          retryable: true,
          code: "TIMEOUT",
          message: "The mail server timed out.",
        };
      return { ok: true, status: "sent", providerMessageId: res.messageId || messageId };
    } catch (error) {
      const c = classifySmtpError(error);
      // The message never includes the server's text: it can echo the account name.
      return {
        ok: false,
        retryable: c.retryable,
        code: c.code,
        message:
          c.code === "AUTH_FAILED"
            ? "Gmail refused the sign-in: check the address and the App Password."
            : c.retryable
              ? "The mail server could not be reached or asked to retry."
              : "The mail server refused the message.",
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
