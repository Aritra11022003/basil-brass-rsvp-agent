// Small HTTP helpers shared by the integration routes: authentication by shared secret and the JSON envelope.

import { NextResponse } from "next/server";
import { DatabaseUnavailableError } from "@/lib/database/errors";
import { fail, newRequestId } from "@/lib/errors/envelope";
import { verifyWorkerSecret } from "@/lib/security/signatures";

export const json = (body: unknown, status: number, headers?: Record<string, string>) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

/**
 * Returns an error response when the caller is not authorised, or null when it is. The secret travels as `Authorization: Bearer <secret>`.
 * A secret that is not configured, or shorter than 24 characters, authorises nobody: the route then answers 503 rather than staying open.
 */
export function requireSecret(
  headers: Headers,
  expected: string | undefined,
  requestId: string,
): NextResponse | null {
  if (!expected || expected.length < 24)
    return json(
      fail("NOT_CONFIGURED", "This integration is not configured on the server.", requestId),
      503,
    );
  if (!verifyWorkerSecret(headers.get("authorization"), expected))
    return json(fail("UNAUTHORIZED", "Missing or invalid credentials.", requestId), 401, {
      "www-authenticate": "Bearer",
    });
  return null;
}

/**
 * Like requireSecret, but accepts ANY of several secrets (the read-only dashboard secret or the operator secret). At least one must be configured
 * (24+ characters); a secret that is not configured never authorises anybody.
 */
export function requireAnySecret(
  headers: Headers,
  expected: Array<string | undefined>,
  requestId: string,
): NextResponse | null {
  const usable = expected.filter((e): e is string => !!e && e.length >= 24);
  if (usable.length === 0)
    return json(
      fail("NOT_CONFIGURED", "This integration is not configured on the server.", requestId),
      503,
    );
  const provided = headers.get("authorization");
  if (!usable.some((e) => verifyWorkerSecret(provided, e)))
    return json(fail("UNAUTHORIZED", "Missing or invalid credentials.", requestId), 401, {
      "www-authenticate": "Bearer",
    });
  return null;
}

/** A storage outage is 503 (retry later); anything else is a generic 500. Neither response contains the error text, a connection string or a secret. */
export function failure(error: unknown, message: string, requestId: string): NextResponse {
  if (error instanceof DatabaseUnavailableError)
    return json(
      fail(
        "STORE_UNAVAILABLE",
        "The event store is not available. Please retry shortly.",
        requestId,
      ),
      503,
      { "retry-after": "30" },
    );
  return json(fail("INTERNAL_ERROR", message, requestId), 500);
}

export { newRequestId };
