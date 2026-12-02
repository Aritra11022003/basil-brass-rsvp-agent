// Turns a Resend webhook payload into the one thing the suppression policy needs. Pure. The mapping follows Resend's documented event types
// (email.bounced with a bounce type, email.complained, email.suppressed, email.delivery_delayed); anything else is ignored.
//
// Policy (see docs/integrations/RESEND-AND-INBOUND-RSVP.md):
//   bounce, Permanent            hard bounce        -> suppressed permanently
//   complaint                    complaint          -> suppressed permanently, never lifted
//   email.suppressed             provider refused   -> suppressed permanently
//   bounce, Transient/Undetermined/unknown   soft bounce -> a strike; three in seven days suppress the address for 72 hours
//   email.delivery_delayed       noted only, no strike

import type { ProviderEvent } from "./ops-store";

export type ParsedWebhook =
  { ok: true; event: ProviderEvent } | { ok: false; reason: "ignored" | "malformed" };

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

export function parseResendEvent(eventId: string, body: unknown, now: number): ParsedWebhook {
  if (!isObject(body) || typeof body.type !== "string" || !isObject(body.data))
    return { ok: false, reason: "malformed" };
  const data = body.data;
  const to = Array.isArray(data.to) ? data.to : typeof data.to === "string" ? [data.to] : [];
  const addresses = to.filter((a): a is string => typeof a === "string").slice(0, 20);
  const parsedAt = typeof body.created_at === "string" ? Date.parse(body.created_at) : NaN;
  const at = Number.isFinite(parsedAt) ? parsedAt : now;
  const providerMessageId = typeof data.email_id === "string" ? data.email_id.slice(0, 200) : null;
  const base = { id: eventId.slice(0, 200), addresses, providerMessageId, at };

  switch (body.type) {
    case "email.complained":
      return { ok: true, event: { ...base, type: "complaint", detail: "complaint" } };
    case "email.suppressed":
      return {
        ok: true,
        event: { ...base, type: "suppressed", detail: "suppressed by the provider" },
      };
    case "email.bounced": {
      const bounce = isObject(data.bounce) ? data.bounce : {};
      const kind = typeof bounce.type === "string" ? bounce.type.trim().toLowerCase() : "";
      const sub = typeof bounce.subType === "string" ? bounce.subType.slice(0, 60) : "";
      if (kind === "permanent")
        return {
          ok: true,
          event: {
            ...base,
            type: "hard_bounce",
            detail: `permanent bounce${sub ? `: ${sub}` : ""}`,
          },
        };
      // Transient, Undetermined, or missing: not proof the mailbox is gone, so it is a strike, not a permanent suppression.
      return {
        ok: true,
        event: {
          ...base,
          type: "soft_bounce",
          detail: `${kind || "unclassified"} bounce${sub ? `: ${sub}` : ""}`,
        },
      };
    }
    case "email.delivery_delayed":
      return { ok: true, event: { ...base, type: "note", detail: "delivery delayed" } };
    default:
      return { ok: false, reason: "ignored" };
  }
}
