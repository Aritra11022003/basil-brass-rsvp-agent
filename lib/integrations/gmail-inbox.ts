// Reads guests' replies from a Gmail mailbox and feeds each one into the same pipeline as POST /api/v1/integrations/inbound-rsvp. The mailbox client is
// injected (lib/integrations/gmail-imap.ts is the real one), so this module has no network code and is tested with raw messages.
//
// Rules:
//  - Only a message whose subject carries an event tag, [EV-01] style (a reply keeps it: "Re: [EV-01] ..."), is considered. Anything else is left
//    untouched and unread, so personal mail in the same mailbox is never touched.
//  - Our own outgoing mail is skipped (its Message-ID starts with "<bb-"). This matters when a test sends to the very mailbox that is being read.
//  - A message is marked read only when the service has dealt with it (applied, duplicate, ignored as automatic, held, or rejected for good). A
//    transient failure leaves it unread, so the next poll retries it; the message id makes a retry safe.
//  - Nothing here sends mail. Acknowledgements and clarifications are queued by the live service exactly as for the HTTP endpoint.

import { simpleParser } from "mailparser";
import { handleInboundRsvp, type LiveDeps } from "./live-service";
import { inboundRsvpSchema, MAX_BODY_CHARS } from "./inbound-schema";

export interface RawInboxMessage {
  uid: number;
  source: Buffer;
}

export interface InboxClient {
  /** Unread messages received since the given date, newest last, at most `limit`. */
  fetchUnseen(opts: { since: Date; limit: number }): Promise<RawInboxMessage[]>;
  markSeen(uid: number): Promise<void>;
  close(): Promise<void>;
}

export interface PollSummary {
  fetched: number;
  applied: number;
  duplicates: number;
  ignored: number;
  held: number;
  rejected: number;
  skipped: number;
  errors: number;
  truncated: boolean;
}

const EVENT_TAG = /\[([^\]\s]{1,64})\]/;
/** Headers the automatic-reply filter looks at. */
const KEEP_HEADERS = new Set([
  "auto-submitted",
  "precedence",
  "x-autoreply",
  "x-autorespond",
  "x-autoresponse",
  "x-auto-response-suppress",
  "x-failed-recipients",
  "content-type",
  "return-path",
]);
const MAX_SOURCE_BYTES = 1_000_000;

export function eventIdFromSubject(subject: string | undefined): string | null {
  return subject?.match(EVENT_TAG)?.[1] ?? null;
}

export interface PollOptions {
  since: Date;
  /** At most this many messages per poll. Default 25. */
  limit?: number;
  /** Stop starting new messages after this time (epoch ms). */
  deadline?: number;
}

export async function pollInbox(
  deps: LiveDeps,
  inbox: InboxClient,
  opts: PollOptions,
): Promise<PollSummary> {
  const limit = Math.max(1, Math.min(opts.limit ?? 25, 100));
  const summary: PollSummary = {
    fetched: 0,
    applied: 0,
    duplicates: 0,
    ignored: 0,
    held: 0,
    rejected: 0,
    skipped: 0,
    errors: 0,
    truncated: false,
  };
  const messages = await inbox.fetchUnseen({ since: opts.since, limit });
  summary.fetched = messages.length;
  for (const m of messages) {
    if (opts.deadline !== undefined && deps.now() >= opts.deadline) {
      summary.truncated = true;
      break;
    }
    if (m.source.length > MAX_SOURCE_BYTES) {
      summary.skipped += 1;
      continue;
    }
    try {
      const parsed = await simpleParser(m.source);
      const eventId = eventIdFromSubject(parsed.subject);
      const messageId = parsed.messageId?.trim();
      if (!eventId || !messageId || messageId.toLowerCase().startsWith("<bb-")) {
        summary.skipped += 1;
        continue;
      }
      const headers: Record<string, string> = {};
      for (const line of parsed.headerLines) {
        const key = line.key.toLowerCase();
        if (!KEEP_HEADERS.has(key)) continue;
        headers[key] = line.line
          .slice(line.line.indexOf(":") + 1)
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 1000);
      }
      const from = parsed.from?.value?.[0]?.address?.trim().toLowerCase();
      const body = (parsed.text ?? "").trim().slice(0, MAX_BODY_CHARS);
      if (!from || !body) {
        summary.skipped += 1;
        continue;
      }
      const payload = inboundRsvpSchema.safeParse({
        message_id: messageId.slice(0, 255),
        event_id: eventId,
        from,
        subject: parsed.subject?.slice(0, 500),
        received_at: parsed.date?.toISOString(),
        headers,
        body,
      });
      if (!payload.success) {
        summary.rejected += 1;
        await inbox.markSeen(m.uid);
        continue;
      }
      const res = await handleInboundRsvp(deps, payload.data);
      if (!res.ok && res.status >= 500) {
        summary.errors += 1;
        continue; // unread: the next poll retries it
      }
      if (!res.ok) summary.rejected += 1;
      else if (res.data.duplicate) summary.duplicates += 1;
      else if (res.data.ignored?.held) summary.held += 1;
      else if (res.data.ignored) summary.ignored += 1;
      else summary.applied += 1;
      await inbox.markSeen(m.uid);
    } catch {
      summary.errors += 1;
    }
  }
  return summary;
}
