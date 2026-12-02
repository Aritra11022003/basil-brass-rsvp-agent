import type { EmailProvider, EmailRequest, SendResult } from "./types";

/** The default. Makes no network call and never claims a message was delivered. */
export class SimulatedEmailProvider implements EmailProvider {
  readonly name = "simulated" as const;
  readonly live = false;
  async send(request: EmailRequest): Promise<SendResult> {
    return { ok: true, status: "simulated", providerMessageId: `sim:${request.idempotencyKey}` };
  }
}

/** Resend's HTTP API. Constructed only by createEmailProvider, and only when every live-mode condition holds. */
export class ResendEmailProvider implements EmailProvider {
  readonly name = "resend" as const;
  readonly live = true;
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 8000,
  ) {}

  async send(request: EmailRequest): Promise<SendResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          "content-type": "application/json",
          "idempotency-key": request.idempotencyKey,
        },
        body: JSON.stringify({
          from: request.from,
          to: [request.to],
          subject: request.subject,
          text: request.body,
        }),
        signal: controller.signal,
      });
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as { id?: unknown } | null;
        if (typeof json?.id !== "string" || json.id === "")
          return {
            ok: false,
            retryable: true,
            code: "BAD_PROVIDER_RESPONSE",
            message: "The provider accepted the request but returned no message id.",
          };
        return { ok: true, status: "sent", providerMessageId: json.id };
      }
      // 429 and 5xx are transient; 409 means the same idempotency key is still in flight; other 4xx will never succeed.
      const retryable = res.status === 429 || res.status === 409 || res.status >= 500;
      return {
        ok: false,
        retryable,
        code: `HTTP_${res.status}`,
        message: `The email provider answered ${res.status}.`,
      };
    } catch (error) {
      const aborted = (error as { name?: string })?.name === "AbortError";
      return {
        ok: false,
        retryable: true,
        code: aborted ? "TIMEOUT" : "NETWORK",
        message: aborted
          ? "The email provider timed out."
          : "The email provider could not be reached.",
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Refuses any recipient outside an allowlist. Used for test sends so a mistake cannot reach a real guest. */
export class AllowlistProvider implements EmailProvider {
  readonly name: EmailProvider["name"];
  readonly live: boolean;
  private readonly allowed: Set<string>;
  constructor(
    private readonly inner: EmailProvider,
    allowlist: string[],
  ) {
    this.name = inner.name;
    this.live = inner.live;
    this.allowed = new Set(allowlist.map((a) => a.trim().toLowerCase()).filter(Boolean));
  }
  async send(request: EmailRequest): Promise<SendResult> {
    if (!this.allowed.has(request.to.trim().toLowerCase()))
      return {
        ok: false,
        retryable: false,
        code: "NOT_ALLOWLISTED",
        message: "This recipient is not on the sending allowlist.",
      };
    return this.inner.send(request);
  }
}

export interface EmailEnv {
  EMAIL_SEND_MODE?: string;
  RESEND_API_KEY?: string;
  EMAIL_ALLOWLIST?: string;
  EMAIL_FROM?: string;
}

export interface ProviderChoice {
  provider: EmailProvider;
  from: string;
  mode: "simulated" | "live";
  /** Why live was not chosen, when it was requested. Never contains a secret. */
  reasons: string[];
}

export const SIMULATED_FROM = "simulated@basil-brass.invalid";

/**
 * Simulated unless EVERY live condition holds: mode is exactly "live", a key is present, a non-empty allowlist is present, and a sender is present.
 * Any missing piece falls back to the simulated provider and says why, so a half-configured deployment can never send.
 */
export function createEmailProvider(env: EmailEnv, fetchImpl?: typeof fetch): ProviderChoice {
  const reasons: string[] = [];
  const wantsLive = env.EMAIL_SEND_MODE === "live";
  if (wantsLive) {
    if (!env.RESEND_API_KEY?.trim()) reasons.push("RESEND_API_KEY is missing");
    const list = (env.EMAIL_ALLOWLIST ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.length === 0) reasons.push("EMAIL_ALLOWLIST is empty");
    if (!env.EMAIL_FROM?.trim()) reasons.push("EMAIL_FROM is missing");
    if (reasons.length === 0)
      return {
        provider: new AllowlistProvider(
          new ResendEmailProvider(env.RESEND_API_KEY!.trim(), fetchImpl),
          list,
        ),
        from: env.EMAIL_FROM!.trim(),
        mode: "live",
        reasons,
      };
  }
  return {
    provider: new SimulatedEmailProvider(),
    from: SIMULATED_FROM,
    mode: "simulated",
    reasons,
  };
}
