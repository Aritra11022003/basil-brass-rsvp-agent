// Chooses the email provider from configuration. Simulated unless live sending is explicitly and completely configured; anything missing or
// invalid falls back to simulated AND says why, so a half-configured deployment can never send and never silently pretends to.

import { AllowlistProvider, SimulatedEmailProvider, SIMULATED_FROM } from "./providers";
import { ReservedRecipientGuard, bareAddress, isReservedAddress } from "./recipients";
import { ResendSdkProvider, type ResendLike } from "./resend-sdk";
import { GmailSmtpProvider, type GmailTransportLike } from "./gmail-smtp";
import type { EmailProvider, EmailRequest } from "./types";
import { rsvpBaseUrl, signRsvpToken } from "../integrations/rsvp-link";

export interface EmailServiceEnv {
  EMAIL_SEND_MODE?: string;
  RESEND_API_KEY?: string;
  /** Preferred sender variable. `EMAIL_FROM` is accepted as an older alias. */
  RESEND_FROM_EMAIL?: string;
  EMAIL_FROM?: string;
  /** Comma-separated recipients allowed to receive real email, or `*` to allow every non-placeholder recipient. Required for live sending. */
  EMAIL_ALLOWLIST?: string;
  /** `gmail` sends through a Gmail mailbox over SMTP; anything else (or unset) uses Resend. */
  EMAIL_PROVIDER?: string;
  /** The Gmail address that sends (and, for the inbox reader, receives). */
  GMAIL_USER?: string;
  /** A 16-character Google App Password. Never the account password. */
  GMAIL_APP_PASSWORD?: string;
  /** Signs the one-tap RSVP links in invitations (the same secret as the inbound webhook). Without it the buttons fall back to mail replies. */
  INBOUND_RSVP_SECRET?: string;
  PUBLIC_BASE_URL?: string;
  VERCEL_PROJECT_PRODUCTION_URL?: string;
}

export interface EmailService {
  provider: EmailProvider;
  from: string;
  mode: "simulated" | "live";
  /** True when live sending was asked for but not achieved. */
  degraded: boolean;
  /** Why live was not chosen. Never contains a secret. */
  reasons: string[];
}

export type ResendClientFactory = (apiKey: string) => ResendLike;
export type GmailTransportFactory = (user: string, appPassword: string) => GmailTransportLike;

export function createEmailService(
  env: EmailServiceEnv,
  makeClient: ResendClientFactory,
  makeGmailTransport?: GmailTransportFactory,
): EmailService {
  const simulated = (reasons: string[], degraded: boolean): EmailService => ({
    provider: new SimulatedEmailProvider(),
    from: SIMULATED_FROM,
    mode: "simulated",
    degraded,
    reasons,
  });
  if (env.EMAIL_SEND_MODE !== "live") return simulated([], false);

  const reasons: string[] = [];
  const allowList = (env.EMAIL_ALLOWLIST ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (env.EMAIL_PROVIDER?.trim().toLowerCase() === "gmail") {
    const user = (env.GMAIL_USER ?? "").trim();
    const addr = user ? bareAddress(user) : null;
    if (!user) reasons.push("GMAIL_USER is missing");
    else if (!addr) reasons.push("GMAIL_USER is not a valid address");
    else if (isReservedAddress(addr))
      reasons.push("GMAIL_USER is a placeholder or reserved address");
    const pass = (env.GMAIL_APP_PASSWORD ?? "").replace(/\s+/g, "");
    if (!pass) reasons.push("GMAIL_APP_PASSWORD is missing");
    else if (!/^[a-z]{16}$/i.test(pass))
      reasons.push(
        "GMAIL_APP_PASSWORD should be a 16-letter Google App Password (spaces are ignored)",
      );
    if (allowList.length === 0)
      reasons.push("EMAIL_ALLOWLIST is empty (use a list of addresses, or * for all recipients)");
    if (!makeGmailTransport) reasons.push("no Gmail transport is available");
    if (reasons.length > 0 || !addr || !makeGmailTransport) return simulated(reasons, true);
    const base = rsvpBaseUrl(env);
    const secret = env.INBOUND_RSVP_SECRET?.trim();
    const rsvpLinks =
      base && secret && secret.length >= 24
        ? (r: EmailRequest) => {
            const eventId = /^\[([A-Za-z0-9_-]{1,40})\]/.exec(r.subject)?.[1];
            if (!eventId || (r.kind !== "invitation" && r.kind !== "reminder")) return null;
            const token = signRsvpToken(
              {
                eventId,
                address: bareAddress(r.to) ?? r.to,
                expiresAt: Date.now() + 30 * 86_400_000,
              },
              secret,
            );
            return { yes: `${base}/rsvp/${token}?a=yes`, no: `${base}/rsvp/${token}?a=no` };
          }
        : undefined;
    let gmail: EmailProvider = new GmailSmtpProvider(
      makeGmailTransport(addr, pass),
      addr,
      15000,
      rsvpLinks,
    );
    gmail = new ReservedRecipientGuard(gmail);
    if (!allowList.includes("*")) gmail = new AllowlistProvider(gmail, allowList);
    return { provider: gmail, from: addr, mode: "live", degraded: false, reasons: [] };
  }

  const key = env.RESEND_API_KEY?.trim() ?? "";
  if (!key) reasons.push("RESEND_API_KEY is missing");
  else if (!/^re_[A-Za-z0-9_\-]{8,}$/.test(key))
    reasons.push("RESEND_API_KEY does not look like a Resend key (it should start with re_)");

  const fromRaw = (env.RESEND_FROM_EMAIL ?? env.EMAIL_FROM ?? "").trim();
  if (!fromRaw) reasons.push("RESEND_FROM_EMAIL is missing");
  else {
    const addr = bareAddress(fromRaw);
    if (!addr) reasons.push("RESEND_FROM_EMAIL is not a valid sender address");
    else if (isReservedAddress(addr))
      reasons.push("RESEND_FROM_EMAIL is a placeholder or reserved address");
  }

  const allow = (env.EMAIL_ALLOWLIST ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (allow.length === 0)
    reasons.push("EMAIL_ALLOWLIST is empty (use a list of addresses, or * for all recipients)");

  if (reasons.length > 0) return simulated(reasons, true);

  let provider: EmailProvider = new ResendSdkProvider(makeClient(key));
  provider = new ReservedRecipientGuard(provider);
  if (!allow.includes("*")) provider = new AllowlistProvider(provider, allow);
  return { provider, from: fromRaw, mode: "live", degraded: false, reasons: [] };
}
