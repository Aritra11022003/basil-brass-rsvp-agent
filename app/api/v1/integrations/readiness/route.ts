import { type NextRequest } from "next/server";
import { fail, ok } from "@/lib/errors/envelope";
import { txtResolver } from "@/lib/integrations/dns";
import { json, newRequestId, requireSecret } from "@/lib/integrations/http";
import { assessReadiness, type ReadinessEnv } from "@/lib/integrations/readiness";
import { describeLiveStore } from "@/lib/integrations/runtime";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";

// GET /api/v1/integrations/readiness[?dns=1]: what is configured and what is missing before live sending is switched on. Operator only
// (LIVE_ADMIN_SECRET). It reports shapes and booleans, never a secret, and sends nothing. `dns=1` also looks up SPF, DKIM and DMARC in public DNS.

export async function GET(request: NextRequest) {
  const requestId = newRequestId();
  if (!rateLimit(`readiness:${clientKey(request.headers)}`, 30, 60_000))
    return json(fail("RATE_LIMITED", "Too many requests. Please wait a moment.", requestId), 429, {
      "retry-after": "30",
    });
  const denied = requireSecret(request.headers, process.env.LIVE_ADMIN_SECRET, requestId);
  if (denied) return denied;
  const withDns = new URL(request.url).searchParams.get("dns") === "1";
  const report = await assessReadiness(process.env as ReadinessEnv, {
    store: describeLiveStore(),
    ...(withDns ? { dns: txtResolver } : {}),
  });
  return json(ok(report), 200);
}
