import { type NextRequest } from "next/server";
import { fail, ok } from "@/lib/errors/envelope";
import { failure, json, newRequestId, requireSecret } from "@/lib/integrations/http";
import { closeLiveEvent, runReminders, tickLiveEvent } from "@/lib/integrations/live-service";
import { buildLiveDeps } from "@/lib/integrations/runtime";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";

// POST /api/v1/integrations/events/{eventId}/{reminders|close|tick}: operator actions. `tick` is meant for a scheduler that calls it every
// minute or so: it closes the event when the window has ended, otherwise sends due reminders, and retries any queued deliveries.

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ eventId: string; action: string }> },
) {
  const requestId = newRequestId();
  if (!rateLimit(`live-actions:${clientKey(request.headers)}`, 120, 60_000))
    return json(fail("RATE_LIMITED", "Too many requests. Please wait a moment.", requestId), 429, {
      "retry-after": "30",
    });
  const denied = requireSecret(request.headers, process.env.LIVE_ADMIN_SECRET, requestId);
  if (denied) return denied;
  const { eventId, action } = await params;
  const run = { reminders: runReminders, close: closeLiveEvent, tick: tickLiveEvent }[
    action as "reminders" | "close" | "tick"
  ];
  if (!run) return json(fail("NOT_FOUND", "Unknown action.", requestId), 404);
  try {
    const res = await run(buildLiveDeps(), eventId.slice(0, 64));
    return res.ok
      ? json(ok(res.data), 200)
      : json(fail(res.code, res.message, requestId), res.status);
  } catch (error) {
    return failure(error, "The action could not be completed.", requestId);
  }
}
