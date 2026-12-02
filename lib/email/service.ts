// Chooses the email provider from configuration. Simulated unless live sending is explicitly and completely configured; anything missing or
// invalid falls back to simulated AND says why, so a half-configured deployment can never send and never silently pretends to.

import { AllowlistProvider, SimulatedEmailProvider, SIMULATED_FROM } from "./providers";
import { ReservedRecipientGuard, bareAddress, isReservedAddress } from "./recipients";
import { ResendSdkProvider, type ResendLike } from "./resend-sdk";
import type { EmailProvider } from "./types";

export interface EmailServiceEnv {
  EMAIL_SEND_MODE?: string;
  RESEND_API_KEY?: string;
  /** Preferred sender variable. `EMAIL_FROM` is accepted as an older alias. */
  RESEND_FROM_EMAIL?: string;
  EMAIL_FROM?: string;
  /** Comma-separated recipients allowed to receive real email, or `*` to allow every non-placeholder recipient. Required for live sending. */
  EMAIL_ALLOWLIST?: string;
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

export function createEmailService(
  env: EmailServiceEnv,
  makeClient: ResendClientFactory,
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
