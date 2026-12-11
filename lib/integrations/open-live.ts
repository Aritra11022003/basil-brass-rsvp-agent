// "Open live uploads": the optional mode in which an uploaded workbook on the public Create event screen also sends REAL invitations (and then reads real
// replies), with no operator secret. It is off unless BOTH switches are set, so the default deployment stays a pure simulation:
//   LIVE_OPEN_UPLOADS=true   the owner has deliberately opened the public upload
//   EMAIL_SEND_MODE=live     real sending is on (and the rest of the live configuration is complete, see lib/email/service.ts)
// Anyone with the link can then make the configured mailbox email the addresses in a file they upload, so the limits below always apply.

export function openLiveEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LIVE_OPEN_UPLOADS === "true" && env.EMAIL_SEND_MODE === "live";
}

/** The most guests one public upload may email. A safety valve against an accident or a mail-quota burn, not an access control. Default 300, at most 2000. */
export function openLiveMaxGuests(env: NodeJS.ProcessEnv = process.env): number {
  const n = Math.floor(Number(env.LIVE_OPEN_MAX_GUESTS));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 2000) : 300;
}
