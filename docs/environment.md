# Environment variables

Defined and validated in [`lib/config/env.ts`](../lib/config/env.ts) with Zod. Every variable is
optional; with none set the app runs in Demo Mode (simulated email). All are server-only.

| Variable                    | Default            | Notes                                                  |
| --------------------------- | ------------------ | ------------------------------------------------------ |
| `EMAIL_SEND_MODE`           | `simulated`        | `live` requires `RESEND_API_KEY` and `EMAIL_ALLOWLIST` |
| `EMAIL_ALLOWLIST`           | —                  | Comma-separated recipients permitted in live mode      |
| `EMAIL_FROM`                | —                  | Sender address                                         |
| `GEMINI_API_KEY`            | —                  | Used from M5                                           |
| `GEMINI_MODEL`              | `gemini-2.5-flash` |                                                        |
| `RESEND_API_KEY`            | —                  | Used from M7                                           |
| `RESEND_WEBHOOK_SECRET`     | —                  | Webhook signature verification (M7)                    |
| `SUPABASE_URL`              | —                  | Used from M2                                           |
| `SUPABASE_SERVICE_ROLE_KEY` | —                  | Server-side only                                       |
| `WORKER_SECRET`             | —                  | Protected worker endpoint (M8); not a user login       |
| `DEMO_CLOCK_ENABLED`        | `false`            | Accelerated demo clock (M8)                            |

Invalid configuration throws `EnvValidationError`; messages list variable names only, never values.
