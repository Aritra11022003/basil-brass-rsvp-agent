import { type NextRequest } from "next/server";
import { fail, ok } from "@/lib/errors/envelope";
import { failure, json, newRequestId, requireAnySecret } from "@/lib/integrations/http";
import { buildLiveDeps } from "@/lib/integrations/runtime";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";

// GET /api/v1/integrations/live/events: the live events list for the dashboard. Read-only; columns only (no guest data). Authorised by the dashboard's
// read-only secret (LIVE_VIEW_SECRET) or the operator secret (LIVE_ADMIN_SECRET), sent as `Authorization: Bearer`.

export async function GET(request: NextRequest) {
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
  try {
    const deps = buildLiveDeps();
    const events = await deps.events.list(100);
    const beat = await deps.ops.lastHeartbeat();
    const now = deps.now();
    const ageSeconds = beat ? Math.max(0, Math.round((now - beat.at) / 1000)) : null;
    const hasActive = events.some((e) => e.status === "active");
    return json(
      ok({
        events: events.map((e) => ({
          event_id: e.eventId,
          name: e.name,
          status: e.status,
          activated_at: e.activatedAt,
          window_ends_at: e.windowEndsAt,
          closed_at: e.closedAt,
          guests: e.guests,
        })),
        email: { mode: deps.email.mode, degraded: deps.email.degraded },
        // The external scheduler should call /integrations/tick about every minute; no beat for 3 minutes while an event is active is a problem.
        scheduler: {
          last_tick_at: beat?.at ?? null,
          age_seconds: ageSeconds,
          stale: hasActive && (ageSeconds === null || ageSeconds > 180),
          last_summary: beat?.summary ?? null,
        },
        server_time: now,
      }),
      200,
    );
  } catch (error) {
    return failure(error, "The events could not be listed.", requestId);
  }
}
