import "server-only";
// Wires the Gmail inbox reader to the environment. Returns null (and touches no network) unless EMAIL_INBOUND=gmail and both credentials are present.

import { createGmailInbox } from "./gmail-imap";
import { pollInbox, type InboxClient, type PollSummary } from "./gmail-inbox";
import type { LiveDeps } from "./live-service";

export function gmailInboundConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    env.EMAIL_INBOUND?.trim().toLowerCase() === "gmail" &&
    !!env.GMAIL_USER?.trim() &&
    /^[a-z]{16}$/i.test((env.GMAIL_APP_PASSWORD ?? "").replace(/\s+/g, ""))
  );
}

export type InboxFactory = (user: string, pass: string) => InboxClient;

/** Reads unread event replies once. Never throws: a mailbox problem is reported, so it cannot stop the scheduler beat that called it. */
export async function runGmailPoll(
  deps: LiveDeps,
  opts: { deadline?: number; env?: NodeJS.ProcessEnv; makeInbox?: InboxFactory } = {},
): Promise<({ ok: true } & PollSummary) | { ok: false; error: string } | null> {
  const env = opts.env ?? process.env;
  if (!gmailInboundConfigured(env)) return null;
  const days = Math.max(1, Math.min(Number(env.GMAIL_POLL_DAYS) || 7, 30));
  const inbox = (opts.makeInbox ?? createGmailInbox)(
    env.GMAIL_USER!.trim(),
    (env.GMAIL_APP_PASSWORD ?? "").replace(/\s+/g, ""),
  );
  try {
    const summary = await pollInbox(deps, inbox, {
      since: new Date(deps.now() - days * 86_400_000),
      deadline: opts.deadline,
    });
    return { ok: true, ...summary };
  } catch {
    // The error text can echo the account name, so only a fixed message is returned.
    return {
      ok: false,
      error: "The mailbox could not be read (check GMAIL_USER and the App Password).",
    };
  } finally {
    await inbox.close().catch(() => undefined);
  }
}
