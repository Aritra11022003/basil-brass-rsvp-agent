import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/config/env";
import { fail, newRequestId, ok } from "@/lib/errors/envelope";
import { activateEvent, closeEvent, processReply, sendReminders } from "@/lib/rsvp/engine";
import { fallbackResult } from "@/lib/rsvp/fallback";
import { MAX_RUN_GUESTS, parseReplies, runScenario } from "@/lib/rsvp/run-scenario";
import { runContract } from "@/lib/rsvp/run-contract";
import { interpretMessage } from "@/lib/rsvp/gemini";
import { MAX_UPLOAD_BYTES, parseWorkbookBuffer } from "@/lib/rsvp/workbook";
import { parseEventState } from "@/lib/rsvp/state-validate";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";
import { formDataFromBytes, readBoundedBody } from "@/lib/security/request-limits";

// STATELESS engine API for scripted use (an evaluation script can drive the whole workflow over HTTP):
//   POST /api/v1/engine/activate   multipart: file (.xlsx), event_index (optional)  -> { state }
//   POST /api/v1/engine/reply      json: { state, from, body, guest_id?, clock_offset_ms? } -> { state, outcome }
//   POST /api/v1/engine/reminders  json: { state, clock_offset_ms? }                -> { state, outcome, sent }
//   POST /api/v1/engine/close      json: { state, clock_offset_ms? }                -> { state, outcome, report }
// The server stores nothing: the caller carries the state between calls. No authentication is involved, so there are no cookies and
// no CSRF surface. Requests are size-limited and rate-limited. Emails are never sent; "messages" in the state are the simulated outbox.

const MAX_JSON_BYTES = 4 * 1024 * 1024;
const json = (body: unknown, status: number, headers?: Record<string, string>) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

function offset(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return Math.max(-30 * 86_400_000, Math.min(30 * 86_400_000, n));
}

// GET /api/v1/engine/run describes the scripted-run contract (read-only; no state, no rate-limit cost, nothing sent).
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ action: string }> },
) {
  const { action } = await params;
  if (action !== "run")
    return json(fail("METHOD_NOT_ALLOWED", "Use POST for this action.", newRequestId()), 405, {
      allow: "POST",
    });
  return json(ok(runContract(new URL(request.url).origin)), 200);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ action: string }> },
) {
  const requestId = newRequestId();
  const { action } = await params;
  if (!rateLimit(`engine:${clientKey(request.headers)}`, 120, 60_000))
    return json(fail("RATE_LIMITED", "Too many requests. Please wait a moment.", requestId), 429, {
      "retry-after": "30",
    });
  // A scripted run does a whole event's work in one request, so it has its own, stricter limit on top of the general one.
  if (action === "run" && !rateLimit(`engine-run:${clientKey(request.headers)}`, 20, 60_000))
    return json(
      fail("RATE_LIMITED", "Too many scripted runs. Please wait a moment.", requestId),
      429,
      {
        "retry-after": "30",
      },
    );
  const raw = await readBoundedBody(request, MAX_JSON_BYTES + 64 * 1024);
  if (!raw.ok) return json(fail(raw.code, raw.message, requestId), raw.status);

  try {
    if (action === "activate") {
      if (
        !(request.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")
      )
        return json(
          fail(
            "UNSUPPORTED_MEDIA_TYPE",
            "Send the workbook as multipart/form-data with a file field.",
            requestId,
          ),
          415,
        );
      let form: FormData;
      try {
        form = await formDataFromBytes(request.headers.get("content-type") ?? "", raw.bytes);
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
      const state = activateEvent(
        parsed.events[idx],
        parsed.guests,
        Date.now(),
        `Uploaded workbook: ${file.name.slice(0, 100)}`,
      );
      return json(
        ok({ state, events_available: parsed.events.length, issues: parsed.issues }),
        200,
      );
    }

    if (action === "run") {
      // One call for scripted testing: workbook + replies (+ close) in, the whole result out. Same engine and reader as the console.
      if (
        !(request.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")
      )
        return json(
          fail(
            "UNSUPPORTED_MEDIA_TYPE",
            "Send multipart/form-data with a file and a replies field.",
            requestId,
          ),
          415,
        );
      let form: FormData;
      try {
        form = await formDataFromBytes(request.headers.get("content-type") ?? "", raw.bytes);
      } catch {
        return json(fail("BAD_UPLOAD", "The upload could not be read.", requestId), 400);
      }
      const file = form.get("file");
      if (!(file instanceof File))
        return json(fail("MISSING_FILE", "No workbook file was uploaded.", requestId), 400);
      if (!/\.xlsx$/i.test(file.name) || file.size > MAX_UPLOAD_BYTES)
        return json(fail("WRONG_FILE", "Upload an .xlsx workbook under 4 MB.", requestId), 415);
      const parsedReplies = parseReplies(form.get("replies") ?? "[]");
      if (!parsedReplies.ok)
        return json(fail("INVALID_REPLIES", parsedReplies.error, requestId), 400);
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
      if (parsed.guests.length > MAX_RUN_GUESTS)
        return json(
          fail(
            "TOO_MANY_GUESTS_FOR_RUN",
            `A scripted run supports up to ${MAX_RUN_GUESTS} guests (this workbook has ${parsed.guests.length}). Use the step-by-step endpoints (activate, reply, close) for larger events.`,
            requestId,
          ),
          422,
        );
      const result = await runScenario({
        config: parsed.events[idx],
        guests: parsed.guests,
        source: `Scripted run: ${file.name.slice(0, 100)}`,
        replies: parsedReplies.replies,
        close: String(form.get("close") ?? "") === "true",
        includeState: String(form.get("include_state") ?? "") === "true",
        // Always the deterministic reader: no key is read and no external service is contacted, however many replies are sent.
        interpret: async (m) =>
          fallbackResult(m, "Scripted run: the deterministic rule reader is always used."),
      });
      return json(ok({ ...result, issues: parsed.issues }), 200);
    }

    if (action !== "reply" && action !== "reminders" && action !== "close")
      return json(fail("NOT_FOUND", "Unknown action.", requestId), 404);

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(new TextDecoder().decode(raw.bytes)) as Record<string, unknown>;
    } catch {
      return json(fail("INVALID_JSON", "The request body must be JSON.", requestId), 400);
    }
    const checked = parseEventState(body?.state);
    if (!checked.ok) return json(fail("INVALID_STATE", checked.error, requestId), 400);
    const at = Date.now() + offset(body.clock_offset_ms);
    const state = checked.state;

    if (action === "reply") {
      let apiKey: string | undefined;
      let model = "gemini-2.5-flash";
      try {
        const env = getEnv();
        apiKey = env.GEMINI_API_KEY;
        model = env.GEMINI_MODEL;
      } catch {
        apiKey = undefined;
      }
      const result = await processReply(
        state,
        {
          from: typeof body.from === "string" ? body.from : "",
          body: typeof body.body === "string" ? body.body : "",
          guestId: typeof body.guest_id === "string" ? body.guest_id : undefined,
        },
        (m) => interpretMessage(m, { apiKey, model }),
        at,
      );
      return json(
        ok({ state: result.state, outcome: result.outcome }),
        result.outcome.ok ? 200 : 422,
      );
    }
    if (action === "reminders") {
      const r = sendReminders(state, at);
      return json(ok({ state: r.state, outcome: r.outcome, sent: r.sent }), 200);
    }
    const r = closeEvent(state, at);
    return json(ok({ state: r.state, outcome: r.outcome, report: r.state.report }), 200);
  } catch {
    return json(
      fail("INTERNAL_ERROR", "The request could not be processed. Nothing was changed.", requestId),
      500,
    );
  }
}
