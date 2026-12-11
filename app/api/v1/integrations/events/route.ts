import { type NextRequest } from "next/server";
import { fail } from "@/lib/errors/envelope";
import { json, newRequestId, requireSecret } from "@/lib/integrations/http";
import { handleLiveUpload } from "@/lib/integrations/upload-activate";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";

// POST /api/v1/integrations/events: operator action. Upload the workbook; the event is created on the server and every guest is invited.
// Protected by LIVE_ADMIN_SECRET (Authorization: Bearer). With EMAIL_SEND_MODE unset or simulated, nothing is sent.

export async function POST(request: NextRequest) {
  const requestId = newRequestId();
  if (!rateLimit(`live-events:${clientKey(request.headers)}`, 20, 60_000))
    return json(fail("RATE_LIMITED", "Too many requests. Please wait a moment.", requestId), 429, {
      "retry-after": "30",
    });
  const denied = requireSecret(request.headers, process.env.LIVE_ADMIN_SECRET, requestId);
  if (denied) return denied;
  return handleLiveUpload(request, requestId);
}
