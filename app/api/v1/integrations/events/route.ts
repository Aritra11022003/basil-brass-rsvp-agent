import { type NextRequest } from "next/server";
import { fail, ok } from "@/lib/errors/envelope";
import { failure, json, newRequestId, requireSecret } from "@/lib/integrations/http";
import { activateLiveEvent } from "@/lib/integrations/live-service";
import { buildLiveDeps } from "@/lib/integrations/runtime";
import { MAX_UPLOAD_BYTES, parseWorkbookBuffer } from "@/lib/rsvp/workbook";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";
import { formDataFromBytes, readBoundedBody } from "@/lib/security/request-limits";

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
  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("multipart/form-data"))
    return json(
      fail(
        "UNSUPPORTED_MEDIA_TYPE",
        "Send the workbook as multipart/form-data (field: file).",
        requestId,
      ),
      415,
    );
  const raw = await readBoundedBody(request, MAX_UPLOAD_BYTES + 64 * 1024);
  if (!raw.ok) return json(fail(raw.code, raw.message, requestId), raw.status);
  let form: FormData;
  try {
    form = await formDataFromBytes(type, raw.bytes);
  } catch {
    return json(fail("BAD_UPLOAD", "The upload could not be read.", requestId), 400);
  }
  const file = form.get("file");
  if (!(file instanceof File))
    return json(fail("MISSING_FILE", "No workbook file was uploaded.", requestId), 400);
  if (!/\.xlsx$/i.test(file.name) || file.size > MAX_UPLOAD_BYTES)
    return json(fail("WRONG_FILE", "Upload an .xlsx workbook under 4 MB.", requestId), 415);
  const parsed = await parseWorkbookBuffer(new Uint8Array(await file.arrayBuffer()));
  if (!parsed.ok || parsed.events.length === 0) {
    const first = parsed.issues.find((i) => i.severity === "error");
    return json(
      fail("WORKBOOK_INVALID", first?.message ?? "The workbook is not valid.", requestId, {
        issues: parsed.issues,
        guests_contacted: 0,
      }),
      422,
    );
  }
  const idx = Number(form.get("event_index") ?? 0);
  if (!Number.isInteger(idx) || idx < 0 || idx >= parsed.events.length)
    return json(
      fail(
        "INVALID_EVENT_INDEX",
        `event_index must be between 0 and ${parsed.events.length - 1}.`,
        requestId,
      ),
      400,
    );
  try {
    const res = await activateLiveEvent(buildLiveDeps(), {
      config: parsed.events[idx],
      guests: parsed.guests,
      source: `Live workbook: ${file.name.slice(0, 100)}`,
    });
    return res.ok
      ? json(ok(res.data), res.status)
      : json(
          fail(res.code, res.message, requestId, res.details ?? { guests_contacted: 0 }),
          res.status,
        );
  } catch (error) {
    return failure(error, "The event could not be created.", requestId);
  }
}
