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

    GEMINI_API_KEY: optionalString,
    GEMINI_MODEL: z.string().trim().min(1).default("gemini-2.5-flash"),

    RESEND_API_KEY: optionalString,
    RESEND_WEBHOOK_SECRET: optionalString,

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
