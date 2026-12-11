import "server-only";
// The real mailbox client: Gmail over IMAP with an App Password. Used only by the poll, only when EMAIL_INBOUND=gmail is configured.

import { ImapFlow } from "imapflow";
import type { InboxClient, RawInboxMessage } from "./gmail-inbox";

export function createGmailInbox(user: string, appPassword: string): InboxClient {
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user, pass: appPassword },
    logger: false,
    socketTimeout: 20_000,
    greetingTimeout: 10_000,
    connectionTimeout: 10_000,
  });
  let connected = false;
  const connect = async () => {
    if (!connected) {
      await client.connect();
      connected = true;
    }
  };
  return {
    async fetchUnseen({ since, limit }) {
      await connect();
      const lock = await client.getMailboxLock("INBOX");
      try {
        const found = await client.search({ seen: false, since }, { uid: true });
        const uids = (found || []).sort((a, b) => a - b).slice(-limit);
        const out: RawInboxMessage[] = [];
        for (const uid of uids) {
          const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
          if (msg && msg.source) out.push({ uid, source: msg.source });
        }
        return out;
      } finally {
        lock.release();
      }
    },
    async markSeen(uid) {
      await connect();
      const lock = await client.getMailboxLock("INBOX");
      try {
        await client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
      } finally {
        lock.release();
      }
    },
    async close() {
      if (connected) {
        connected = false;
        await client.logout().catch(() => undefined);
      }
    },
  };
}
