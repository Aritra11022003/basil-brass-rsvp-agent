import { NextResponse, type NextRequest } from "next/server";
import { fail, newRequestId, ok } from "@/lib/errors/envelope";
import { MAX_UPLOAD_BYTES, parseWorkbookBuffer } from "@/lib/rsvp/workbook";
import { isSameOriginRequest } from "@/lib/security/origin-check";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";

// Validates an uploaded .xlsx workbook in memory. The file is never stored and its contents are never logged.

function json(body: unknown, status: number, headers?: Record<string, string>) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

export async function POST(request: NextRequest) {
  const requestId = newRequestId();
  if (!isSameOriginRequest(request.headers))
    return json(fail("FORBIDDEN_ORIGIN", "Cross-origin requests are not allowed.", requestId), 403);
  if (!rateLimit(`parse:${clientKey(request.headers)}`, 20, 60_000))
    return json(
      fail("RATE_LIMITED", "Too many uploads. Please wait a moment and try again.", requestId),
      429,
      { "retry-after": "30" },
    );
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data"))
    return json(
      fail("UNSUPPORTED_MEDIA_TYPE", "Upload the workbook as a file in a form.", requestId),
      415,
    );
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES + 64 * 1024)
    return json(
      fail(
        "FILE_TOO_LARGE",
        `The file is larger than ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`,
        requestId,
      ),
      413,
    );

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json(
      fail("BAD_UPLOAD", "The upload could not be read. Choose the file again.", requestId),
      400,
    );
  }
  const file = form.get("file");
  if (!(file instanceof File))
    return json(
      fail("MISSING_FILE", "No workbook was uploaded. Choose an .xlsx file first.", requestId),
      400,
    );
  if (!/\.xlsx$/i.test(file.name))
    return json(
      fail(
        "WRONG_FILE_TYPE",
        `"${file.name.slice(0, 80)}" is not an .xlsx workbook. Upload an Excel file saved as .xlsx.`,
        requestId,
      ),
      415,
    );
  if (file.size > MAX_UPLOAD_BYTES)
    return json(
      fail(
        "FILE_TOO_LARGE",
        `The file is larger than ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`,
        requestId,
      ),
      413,
    );

  const result = await parseWorkbookBuffer(new Uint8Array(await file.arrayBuffer()));
  if (!result.ok) {
    const first = result.issues.find((i) => i.severity === "error");
    return json(
      fail("WORKBOOK_INVALID", first?.message ?? "The workbook is not valid.", requestId, {
        issues: result.issues,
      }),
      422,
    );
  }
  return json(
    ok({
      event: result.event,
      events: result.events,
      guests: result.guests,
      issues: result.issues,
    }),
    200,
  );
}
