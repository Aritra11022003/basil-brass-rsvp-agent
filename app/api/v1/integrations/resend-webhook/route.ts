import { type NextRequest } from "next/server";
import { fail, ok } from "@/lib/errors/envelope";
import { failure, json, newRequestId } from "@/lib/integrations/http";
import { DEFAULT_SOFT_POLICY } from "@/lib/integrations/ops-store";
import { parseResendEvent } from "@/lib/integrations/provider-webhook";
import { buildLiveDeps } from "@/lib/integrations/runtime";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";
import { readBoundedBody } from "@/lib/security/request-limits";
import { verifyWebhook } from "@/lib/security/signatures";

// POST /api/v1/integrations/resend-webhook: Resend's bounce, complaint and suppression events. Authenticated by Resend's Svix signature
// (RESEND_WEBHOOK_SECRET, "whsec_..."), computed over the RAW body with a five-minute timestamp window. A retried event (same svix-id) is applied once.
// Hard bounces, complaints and provider suppressions suppress the address permanently; soft bounces are strikes (see lib/integrations/provider-webhook.ts).

const MAX_BYTES = 256 * 1024;

export async function POST(request: NextRequest) {
  const requestId = newRequestId();
  if (!rateLimit(`resend-webhook:${clientKey(request.headers)}`, 600, 60_000))
    return json(fail("RATE_LIMITED", "Too many requests.", requestId), 429, {
      "retry-after": "30",
    });
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret || !secret.startsWith("whsec_") || secret.length < 12)
    return json(
      fail("NOT_CONFIGURED", "This integration is not configured on the server.", requestId),
      503,
    );

  const raw = await readBoundedBody(request, MAX_BYTES);
  if (!raw.ok) return json(fail(raw.code, raw.message, requestId), raw.status);
  const rawBody = new TextDecoder().decode(raw.bytes);
  const check = verifyWebhook({
    secret,
    id: request.headers.get("svix-id"),
    timestamp: request.headers.get("svix-timestamp"),
    signature: request.headers.get("svix-signature"),
    rawBody,
    nowMs: Date.now(),
  });
  if (!check.ok)
    return json(fail("UNAUTHORIZED", "The webhook signature is not valid.", requestId), 401);

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json(fail("INVALID_JSON", "The request body must be JSON.", requestId), 400);
  }
  const parsed = parseResendEvent(request.headers.get("svix-id") ?? "", body, Date.now());
  if (!parsed.ok)
    // Event types we do not act on are acknowledged, so the provider does not keep retrying them.
    return json(
      ok({ applied: false, reason: parsed.reason }),
      parsed.reason === "ignored" ? 200 : 400,
    );
  try {
    const result = await buildLiveDeps().ops.applyProviderEvent(parsed.event, DEFAULT_SOFT_POLICY);
    const count = (a: string) => result.results.filter((r) => r.action === a).length;
    return json(
      ok({
        applied: !result.duplicate,
        duplicate: result.duplicate,
        type: parsed.event.type,
        suppressed_permanent: count("suppressed_permanent"),
        suppressed_temporary: count("suppressed_temporary"),
        soft_strikes: count("soft_strike"),
      }),
      200,
    );
  } catch (error) {
    return failure(error, "The event could not be applied.", requestId);
  }
}
