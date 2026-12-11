import { type NextRequest } from "next/server";
import { fail, ok } from "@/lib/errors/envelope";
import { failure, json } from "@/lib/integrations/http";
import { activateLiveEvent } from "@/lib/integrations/live-service";
import { buildLiveDeps } from "@/lib/integrations/runtime";
import { MAX_UPLOAD_BYTES, parseWorkbookBuffer } from "@/lib/rsvp/workbook";
import { formDataFromBytes, readBoundedBody } from "@/lib/security/request-limits";

/**
 * Reads an uploaded workbook and creates the live event (inviting every guest). Authentication and rate limiting are the caller's job: the operator
 * route checks LIVE_ADMIN_SECRET, the public route checks the open-uploads switch and its own limits. `maxGuests` refuses a larger file before anything is sent.
 */
export async function handleLiveUpload(
  request: NextRequest,
  requestId: string,
  opts: { maxGuests?: number; reuseIds?: boolean } = {},
): Promise<Response> {
  // The multipart boundary is case-sensitive: parse with the header exactly as sent, and lowercase only a copy for the media-type check.
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("multipart/form-data"))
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
  const config = parsed.events[idx];
  const guests = parsed.guests;
  if (opts.maxGuests !== undefined && guests.length > opts.maxGuests)
    return json(
      fail(
        "TOO_MANY_GUESTS",
        `This workbook has ${guests.length} guests; live sending is limited to ${opts.maxGuests} per upload. Nothing was sent.`,
        requestId,
        { guests_contacted: 0 },
      ),
      422,
    );
  try {
    const deps = buildLiveDeps();
    // Open mode: a file that reuses an event id (the same demo file uploaded again) starts a NEW event named DEMO-01-2, DEMO-01-3 and so on, instead of
    // being refused. The earlier event keeps running untouched; replies are routed by the id in each subject line, so the two never mix.
    let renamedFrom: string | undefined;
    if (opts.reuseIds && (await deps.events.get(config.eventId))) {
      const base = config.eventId.slice(0, 34);
      for (let n = 2; n <= 99; n += 1) {
        const candidate = `${base}-${n}`;
        if (!(await deps.events.get(candidate))) {
          renamedFrom = config.eventId;
          config.eventId = candidate;
          break;
        }
      }
    }
    const res = await activateLiveEvent(deps, {
      config,
      guests,
      source: `Live workbook: ${file.name.slice(0, 100)}`,
    });
    return res.ok
      ? json(ok(renamedFrom ? { ...res.data, renamed_from: renamedFrom } : res.data), res.status)
      : json(
          fail(res.code, res.message, requestId, res.details ?? { guests_contacted: 0 }),
          res.status,
        );
  } catch (error) {
    return failure(error, "The event could not be created.", requestId);
  }
}
