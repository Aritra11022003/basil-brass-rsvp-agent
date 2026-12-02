// Delivery through the official Resend Node.js SDK. The SDK client is injected, so tests use a mock and nothing here reads the environment.
// Plain text only: no HTML is generated, so there is nothing to inject into. The stable idempotency key makes every retry safe.

import type { EmailProvider, EmailRequest, SendResult } from "./types";

/** The slice of the SDK this module uses. The real `Resend` client satisfies it. */
export interface ResendLike {
  emails: {
    send(
      payload: {
        from: string;
        to: string[];
        subject: string;
        text: string;
        replyTo?: string;
        headers?: Record<string, string>;
      },
      options?: { idempotencyKey?: string },
    ): Promise<{
      data: { id: string } | null;
      error: { message: string; name: string; statusCode: number | null } | null;
    }>;
  };
}

/** Error names the provider documents as transient. Everything else (bad key, bad sender, validation, quota) will not succeed on retry. */
const TRANSIENT_NAMES = new Set([
  "rate_limit_exceeded",
  "concurrent_idempotent_requests",
  "application_error",
  "internal_server_error",
]);

export function classifyResendError(error: {
  name: string;
  statusCode: number | null;
}): "retry" | "permanent" {
  if (TRANSIENT_NAMES.has(error.name)) return "retry";
  const s = error.statusCode;
  if (s === null) return "retry"; // no HTTP status: the request never completed
  return s === 429 || s === 409 || s >= 500 ? "retry" : "permanent";
}

export class ResendSdkProvider implements EmailProvider {
  readonly name = "resend" as const;
  readonly live = true;
  constructor(
    private readonly client: ResendLike,
    private readonly timeoutMs = 8000,
  ) {}

  async send(request: EmailRequest): Promise<SendResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), this.timeoutMs);
      });
      const call = this.client.emails.send(
        {
          from: request.from,
          to: [request.to],
          subject: request.subject,
          text: request.body,
          ...(request.replyTo ? { replyTo: request.replyTo } : {}),
          ...(request.headers ? { headers: request.headers } : {}),
        },
        { idempotencyKey: request.idempotencyKey },
      );
      const res = await Promise.race([call, timeout]);
      if (res === "timeout")
        return {
          ok: false,
          retryable: true,
          code: "TIMEOUT",
          message: "The email provider timed out.",
        };
      if (res.error) {
        // The message is the provider's own description of the problem; it never contains the API key.
        return {
          ok: false,
          retryable: classifyResendError(res.error) === "retry",
          code: res.error.name || `HTTP_${res.error.statusCode ?? "UNKNOWN"}`,
          message: `The email provider refused the message: ${res.error.message}`.slice(0, 300),
        };
      }
      if (!res.data?.id)
        return {
          ok: false,
          retryable: true,
          code: "BAD_PROVIDER_RESPONSE",
          message: "The provider accepted the request but returned no message id.",
        };
      return { ok: true, status: "sent", providerMessageId: res.data.id };
    } catch {
      return {
        ok: false,
        retryable: true,
        code: "NETWORK",
        message: "The email provider could not be reached.",
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
