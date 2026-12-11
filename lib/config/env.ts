import { z } from "zod";

/**
 * Environment validation (M0).
 *
 * All provider secrets are OPTIONAL: the app must always start in Demo Mode
 * with simulated email and no external services. Secrets are server-only and
 * must never be read from NEXT_PUBLIC_* variables.
 */

const optionalString = z
  .string()
  .trim()
  .transform((v) => (v === "" ? undefined : v))
  .optional();

const boolFlag = z
  .enum(["true", "false"])
  .optional()
  .transform((v) => v === "true");

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

    /** Public demo defaults to simulated sending. Real sending is opt-in. */
    EMAIL_SEND_MODE: z.enum(["simulated", "live"]).default("simulated"),
    /** Comma-separated recipient allowlist; required for live sending. */
    EMAIL_ALLOWLIST: optionalString,
    EMAIL_FROM: optionalString,
    /** Preferred sender address for live sending (EMAIL_FROM is an older alias). */
    RESEND_FROM_EMAIL: optionalString,
    /** Shared secret for POST /api/v1/integrations/inbound-rsvp (at least 24 characters). */
    INBOUND_RSVP_SECRET: optionalString,
    /** Shared secret for the operator endpoints under /api/v1/integrations/events (at least 24 characters). */
    LIVE_ADMIN_SECRET: optionalString,
    /** Read-only secret for the dashboard's live-events screen (at least 24 characters). It cannot send, close or change anything. */
    LIVE_VIEW_SECRET: optionalString,
    /** The dedicated, monitored address guests' replies are directed to (Reply-To on guest mail). Optional; must be a real address. */
    REPLY_TO_EMAIL: optionalString,
    /** Scheduler-only secret for POST /api/v1/integrations/tick (at least 24 characters). It authenticates nothing else, and no other secret authenticates the tick. */
    TICK_ONLY_SECRET: optionalString,
    /** `gmail` sends through a Gmail mailbox (SMTP, App Password) instead of Resend. */
    EMAIL_PROVIDER: optionalString,
    /** `gmail` makes the scheduler beat also read guests' replies from the Gmail mailbox (IMAP). */
    EMAIL_INBOUND: optionalString,
    /** The Gmail address used for sending and reading. */
    GMAIL_USER: optionalString,
    /** A 16-letter Google App Password for GMAIL_USER (needs 2-Step Verification). Never the account password. */
    GMAIL_APP_PASSWORD: optionalString,
    PUBLIC_BASE_URL: optionalString,
    VERCEL_PROJECT_PRODUCTION_URL: optionalString,
    /** How many days back the inbox reader looks for unread replies (1 to 30, default 7). */
    GMAIL_POLL_DAYS: optionalString,
    /** `true` reads `Auto-Submitted: auto-generated` as a normal reply (for a scripted sender). Auto-responders stay ignored. */
    INBOUND_ACCEPT_AUTO_GENERATED: optionalString,
    /** How long one scheduler beat may keep starting sends, in milliseconds (1000 to 50000, default 8000). */
    TICK_BUDGET_MS: optionalString,

    GEMINI_API_KEY: optionalString,
    GEMINI_MODEL: z.string().trim().min(1).default("gemini-2.5-flash"),

    RESEND_API_KEY: optionalString,
    RESEND_WEBHOOK_SECRET: optionalString,

    /** `supabase` keeps live events in Supabase; anything else keeps them in memory (not durable). */
    LIVE_STORE: optionalString,
    SUPABASE_URL: optionalString,
    SUPABASE_SERVICE_ROLE_KEY: optionalString,

    /** Shared secret for the protected worker endpoint (server-to-server only). */
    WORKER_SECRET: optionalString,

    DEMO_CLOCK_ENABLED: boolFlag,
  })
  .superRefine((env, ctx) => {
    if (env.EMAIL_SEND_MODE === "live") {
      if (!env.RESEND_API_KEY) {
        ctx.addIssue({
          code: "custom",
          path: ["RESEND_API_KEY"],
          message: "RESEND_API_KEY is required when EMAIL_SEND_MODE=live",
        });
      }
      if (!env.EMAIL_ALLOWLIST) {
        ctx.addIssue({
          code: "custom",
          path: ["EMAIL_ALLOWLIST"],
          message: "EMAIL_ALLOWLIST is required when EMAIL_SEND_MODE=live",
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Invalid environment configuration:\n- ${issues.join("\n- ")}`);
    this.name = "EnvValidationError";
    this.issues = issues;
  }
}

/** Pure parser: testable without touching process.env. Never echoes values. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    );
  }
  return result.data;
}

let cached: Env | undefined;

/** Lazy, memoised access to validated server environment. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Test helper. */
export function resetEnvCache(): void {
  cached = undefined;
}

/** True when no live provider is configured: the app runs in Demo Mode. */
export function isDemoMode(env: Env = getEnv()): boolean {
  return env.EMAIL_SEND_MODE === "simulated";
}
