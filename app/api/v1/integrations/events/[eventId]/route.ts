import { type NextRequest } from "next/server";
import { fail, ok } from "@/lib/errors/envelope";
import { failure, json, newRequestId, requireSecret } from "@/lib/integrations/http";
import { getLiveEvent } from "@/lib/integrations/live-service";
import { buildLiveDeps } from "@/lib/integrations/runtime";

// GET /api/v1/integrations/events/{eventId}: the live event's state and its delivery log (with provider message ids). Operator only.

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const requestId = newRequestId();
  const denied = requireSecret(request.headers, process.env.LIVE_ADMIN_SECRET, requestId);
  if (denied) return denied;
  const { eventId } = await params;
  try {
    const res = await getLiveEvent(buildLiveDeps(), eventId.slice(0, 64));
    return res.ok
      ? json(ok(res.data), 200)
      : json(fail(res.code, res.message, requestId), res.status);
  } catch (error) {
    return failure(error, "The event could not be read.", requestId);
  }
}
