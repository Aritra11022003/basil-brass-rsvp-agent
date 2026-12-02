import { type NextRequest } from "next/server";
import { fail, ok } from "@/lib/errors/envelope";
import { failure, json, newRequestId, requireAnySecret } from "@/lib/integrations/http";
import { summariseEvent } from "@/lib/integrations/live-summary";
import { buildLiveDeps } from "@/lib/integrations/runtime";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";

// GET /api/v1/integrations/live/events/{eventId}: counts and statuses for one live event (guests by RSVP status, headcount, deliveries by state, failed
// deliveries, reminders, closure). Read-only and privacy-minimised: no guest name, address, reply text or message body. Same authorisation as the list.

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const requestId = newRequestId();
  if (!rateLimit(`live-read:${clientKey(request.headers)}`, 240, 60_000))
    return json(fail("RATE_LIMITED", "Too many requests. Please wait a moment.", requestId), 429, {
      "retry-after": "15",
    });
  const denied = requireAnySecret(
    request.headers,
    [process.env.LIVE_VIEW_SECRET, process.env.LIVE_ADMIN_SECRET],
    requestId,
  );
  if (denied) return denied;
  const { eventId } = await params;
  try {
    const deps = buildLiveDeps();
    const rec = await deps.events.get(eventId.slice(0, 64));
    if (!rec) return json(fail("EVENT_NOT_FOUND", "No such live event.", requestId), 404);
    const deliveries = await deps.deliveries.list(rec.state.config.eventId);
    const suppressed = await deps.ops.checkSuppressed(
      [rec.state.config.hostEmail, ...rec.state.guests.map((g) => g.guest.email)],
      deps.now(),
    );
    return json(
      ok({
        summary: summariseEvent(rec.state, rec.version, deliveries, deps.now(), {
          suppressed,
          processed: rec.processed,
        }),
        email: { mode: deps.email.mode, degraded: deps.email.degraded },
        server_time: deps.now(),
      }),
      200,
    );
  } catch (error) {
    return failure(error, "The event could not be read.", requestId);
  }
}
