import { type NextRequest } from "next/server";
import { fail } from "@/lib/errors/envelope";
import { json, newRequestId } from "@/lib/integrations/http";
import { openLiveEnabled, openLiveMaxGuests } from "@/lib/integrations/open-live";
import { handleLiveUpload } from "@/lib/integrations/upload-activate";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";

// POST /api/v1/live/upload: the public "send real invitations" step of the Create event screen. It does NOT need a secret, so it exists only when the
// owner has deliberately set LIVE_OPEN_UPLOADS=true and EMAIL_SEND_MODE=live; otherwise it answers 404 and nothing can be sent. Even then:
//  - the file is parsed and validated server-side exactly as for the operator route (reserved addresses such as example.com are refused),
//  - at most LIVE_OPEN_MAX_GUESTS (default 300) guests per upload,
//  - per-visitor limit of 5 uploads an hour and an instance-wide limit of 40 an hour,
//  - the mail provider's own allowlist still applies (EMAIL_ALLOWLIST).

export async function POST(request: NextRequest) {
  const requestId = newRequestId();
  if (!openLiveEnabled())
    return json(fail("NOT_FOUND", "Live uploads are not enabled.", requestId), 404);
  if (
    !rateLimit(`live-upload:${clientKey(request.headers)}`, 5, 3_600_000) ||
    !rateLimit("live-upload:all", 40, 3_600_000)
  )
    return json(
      fail(
        "RATE_LIMITED",
        "Too many live uploads. Please wait before sending real invitations again.",
        requestId,
      ),
      429,
      { "retry-after": "600" },
    );
  return handleLiveUpload(request, requestId, { maxGuests: openLiveMaxGuests(), reuseIds: true });
}
