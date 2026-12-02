import { type NextRequest } from "next/server";
import { fail, ok } from "@/lib/errors/envelope";
import { inboundRsvpSchema } from "@/lib/integrations/inbound-schema";
import { failure, json, newRequestId, requireSecret } from "@/lib/integrations/http";
import { handleInboundRsvp } from "@/lib/integrations/live-service";
import { buildLiveDeps } from "@/lib/integrations/runtime";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";
import { readBoundedBody } from "@/lib/security/request-limits";

// POST /api/v1/integrations/inbound-rsvp: the one endpoint the guest-reply automation calls. Contract: docs/integrations/RESEND-AND-INBOUND-RSVP.md
// Order of checks: rate limit, authentication (before the body is read), bounded body, JSON, schema, then the live service.

const MAX_BYTES = 64 * 1024;

export async function POST(request: NextRequest) {
  const requestId = newRequestId();
  if (!rateLimit(`inbound-rsvp:${clientKey(request.headers)}`, 300, 60_000))
    return json(fail("RATE_LIMITED", "Too many requests. Please wait a moment.", requestId), 429, {
      "retry-after": "30",
    });
  const denied = requireSecret(request.headers, process.env.INBOUND_RSVP_SECRET, requestId);
  if (denied) return denied;

  const raw = await readBoundedBody(request, MAX_BYTES);
  if (!raw.ok) return json(fail(raw.code, raw.message, requestId), raw.status);
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(raw.bytes));
  } catch {
    return json(fail("INVALID_JSON", "The request body must be JSON.", requestId), 400);
  }
  const checked = inboundRsvpSchema.safeParse(parsed);
  if (!checked.success)
    return json(
      fail("INVALID_PAYLOAD", "The payload does not match the contract.", requestId, {
        issues: checked.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
      }),
      400,
    );

  try {
    const res = await handleInboundRsvp(buildLiveDeps(), checked.data);
    return res.ok
      ? json(ok(res.data), res.status)
      : json(fail(res.code, res.message, requestId, res.details ?? null), res.status);
  } catch (error) {
    return failure(error, "The reply could not be processed.", requestId);
  }
}
