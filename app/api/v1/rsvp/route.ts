import { createHash } from "node:crypto";
import { type NextRequest } from "next/server";
import { fail, ok } from "@/lib/errors/envelope";
import { failure, json, newRequestId } from "@/lib/integrations/http";
import { handleInboundRsvp } from "@/lib/integrations/live-service";
import { RSVP_DIETS, composeRsvpBody, verifyRsvpToken } from "@/lib/integrations/rsvp-link";
import { buildLiveDeps } from "@/lib/integrations/runtime";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";

// POST /api/v1/rsvp: the guest's one-tap RSVP form. No login: the signed link IS the credential (it names one event and one address). The form is turned into
// the sentence a guest would have written and goes through the same reader as an emailed reply, so it gets the same acknowledgement, waitlist and capacity rules.

const MAX_BYTES = 4000;

export async function POST(request: NextRequest) {
  const requestId = newRequestId();
  if (!rateLimit(`rsvp:${clientKey(request.headers)}`, 20, 600_000))
    return json(fail("RATE_LIMITED", "Too many requests. Please wait a moment.", requestId), 429);
  const secret = process.env.INBOUND_RSVP_SECRET?.trim();
  if (!secret) return json(fail("NOT_FOUND", "RSVP links are not enabled.", requestId), 404);
  try {
    const text = await request.text();
    if (text.length > MAX_BYTES)
      return json(fail("PAYLOAD_TOO_LARGE", "That form is too large.", requestId), 413);
    let b: Record<string, unknown>;
    try {
      b = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return json(fail("BAD_JSON", "The form could not be read.", requestId), 400);
    }
    const claim = typeof b.token === "string" ? verifyRsvpToken(b.token, secret, Date.now()) : null;
    if (!claim)
      return json(
        fail(
          "INVALID_LINK",
          "This link is not valid or has expired. Please reply to the email instead.",
          requestId,
        ),
        403,
      );
    const answer = b.answer === "no" ? "no" : b.answer === "yes" ? "yes" : null;
    if (!answer) return json(fail("BAD_ANSWER", "Please choose yes or no.", requestId), 400);
    const extra = Math.floor(Number(b.extraGuests ?? 0));
    const diets = (Array.isArray(b.diets) ? b.diets : [])
      .filter(
        (d): d is string => typeof d === "string" && (RSVP_DIETS as readonly string[]).includes(d),
      )
      .slice(0, 8);
    const note = typeof b.note === "string" ? b.note.replace(/\s+/g, " ").trim().slice(0, 400) : "";
    const body = composeRsvpBody({
      answer,
      extraGuests: Number.isFinite(extra) ? Math.min(Math.max(extra, 0), 10) : 0,
      diets,
      note,
    });
    const result = await handleInboundRsvp(buildLiveDeps(), {
      message_id: `rsvp-form:${createHash("sha256").update(`${claim.eventId}|${claim.address}|${body}`).digest("hex").slice(0, 40)}`,
      event_id: claim.eventId,
      from: claim.address,
      subject: `RSVP form for ${claim.eventId}`,
      body,
    });
    if (!result.ok)
      return json(
        fail(
          result.code,
          "We could not record that just now. Please reply to the email instead.",
          requestId,
        ),
        result.status,
      );
    return json(
      ok({ recorded: true, duplicate: result.data.duplicate, status: result.data.guest_status }),
      200,
    );
  } catch (error) {
    return failure(error, "The RSVP could not be recorded.", requestId);
  }
}
