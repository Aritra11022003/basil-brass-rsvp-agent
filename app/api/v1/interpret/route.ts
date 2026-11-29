import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/config/env";
import { fail, newRequestId, ok } from "@/lib/errors/envelope";
import { interpretMessage } from "@/lib/rsvp/gemini";
import { MAX_MESSAGE_LENGTH } from "@/lib/rsvp/interpretation";
import { isSameOriginRequest } from "@/lib/security/origin-check";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";
import { readBoundedBody } from "@/lib/security/request-limits";

// Interprets one simulated guest reply. Uses Gemini server-side when GEMINI_API_KEY is configured, otherwise the deterministic
// fallback. The response always states which provider produced the reading. No guest identity is sent to any provider.

function json(body: unknown, status: number, headers?: Record<string, string>) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

export async function POST(request: NextRequest) {
  const requestId = newRequestId();
  if (!isSameOriginRequest(request.headers))
    return json(fail("FORBIDDEN_ORIGIN", "Cross-origin requests are not allowed.", requestId), 403);
  if (!rateLimit(`interpret:${clientKey(request.headers)}`, 60, 60_000))
    return json(
      fail("RATE_LIMITED", "Too many requests. Please wait a moment and try again.", requestId),
      429,
      { "retry-after": "30" },
    );

  const raw = await readBoundedBody(request, 16 * 1024);
  if (!raw.ok) return json(fail(raw.code, raw.message, requestId), raw.status);
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(raw.bytes));
  } catch {
    return json(fail("INVALID_JSON", "The request body must be JSON.", requestId), 400);
  }
  const message = (body as { message?: unknown })?.message;
  if (typeof message !== "string" || message.trim() === "")
    return json(fail("EMPTY_MESSAGE", "The message is empty.", requestId), 400);
  if (message.length > MAX_MESSAGE_LENGTH)
    return json(
      fail(
        "MESSAGE_TOO_LONG",
        `The message is longer than ${MAX_MESSAGE_LENGTH} characters.`,
        requestId,
      ),
      413,
    );

  let apiKey: string | undefined;
  let model = "gemini-2.5-flash";
  try {
    const env = getEnv();
    apiKey = env.GEMINI_API_KEY;
    model = env.GEMINI_MODEL;
  } catch {
    apiKey = undefined; // invalid configuration: fall back, never fail the evaluator
  }
  try {
    const result = await interpretMessage(message, { apiKey, model });
    return json(ok(result), 200);
  } catch {
    return json(
      fail("INTERNAL_ERROR", "The reply could not be interpreted. Nothing was changed.", requestId),
      500,
    );
  }
}

/** Reports which interpreter this deployment uses. Never reveals the key. */
export async function GET() {
  let configured = false;
  try {
    configured = Boolean(getEnv().GEMINI_API_KEY);
  } catch {
    configured = false;
  }
  return json(
    ok({
      provider: configured ? "gemini" : "deterministic-fallback",
      note: configured
        ? "Gemini is configured. If it fails or returns unusable output, the deterministic rule reader is used and labelled."
        : "Gemini is not configured on this deployment. The deterministic rule reader interprets replies and is labelled as such.",
    }),
    200,
  );
}
