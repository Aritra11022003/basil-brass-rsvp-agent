import { createHmac, timingSafeEqual } from "node:crypto";

// Signed links for the one-tap RSVP page. A link carries the event and the guest's address and an expiry, signed with INBOUND_RSVP_SECRET, so a guest
// can only answer for themselves and nobody can forge a link for another address. Pure functions: nothing here reads the environment or the network.

export interface RsvpClaim {
  eventId: string;
  address: string;
  expiresAt: number;
}

const b64 = (b: Buffer) => b.toString("base64url");
const sign = (payload: string, secret: string) =>
  b64(createHmac("sha256", secret).update(payload).digest());

export function signRsvpToken(claim: RsvpClaim, secret: string): string {
  const payload = b64(
    Buffer.from(JSON.stringify({ e: claim.eventId, a: claim.address, x: claim.expiresAt })),
  );
  return `${payload}.${sign(payload, secret)}`;
}

export function verifyRsvpToken(token: string, secret: string, now: number): RsvpClaim | null {
  const [payload, mac, extra] = token.split(".");
  if (!payload || !mac || extra !== undefined || token.length > 600) return null;
  const want = Buffer.from(sign(payload, secret));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const j = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    if (typeof j.e !== "string" || typeof j.a !== "string" || typeof j.x !== "number") return null;
    if (j.x < now) return null;
    return { eventId: j.e, address: j.a, expiresAt: j.x };
  } catch {
    return null;
  }
}

/** The public origin used in links: PUBLIC_BASE_URL, else Vercel's production host. Null when neither is set. */
export function rsvpBaseUrl(env: {
  PUBLIC_BASE_URL?: string;
  VERCEL_PROJECT_PRODUCTION_URL?: string;
}): string | null {
  const explicit = env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, "");
  if (explicit && /^https:\/\/[^\s/]+$/.test(explicit)) return explicit;
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return host && /^[a-z0-9.-]+$/i.test(host) ? `https://${host}` : null;
}

export const RSVP_DIETS = [
  "Vegetarian",
  "Vegan",
  "Jain",
  "Eggetarian",
  "Gluten-free",
  "Dairy-free",
  "Nut allergy",
  "Halal",
] as const;

export interface RsvpForm {
  answer: "yes" | "no";
  extraGuests: number;
  diets: string[];
  note: string;
}

/** The form as the sentence a guest would have written, so the same reader that understands email replies understands it. */
export function composeRsvpBody(f: RsvpForm): string {
  if (f.answer === "no") return `Sorry, I can't make it.${f.note ? ` ${f.note}` : ""}`.trim();
  const parts = ["Yes, I'll be there."];
  if (f.extraGuests > 0)
    parts.push(`I'm bringing ${f.extraGuests} additional guest${f.extraGuests === 1 ? "" : "s"}.`);
  else parts.push("I'm coming alone, no additional guests.");
  if (f.diets.length > 0) parts.push(`Dietary requirements: ${f.diets.join(", ")}.`);
  if (f.note) parts.push(f.note);
  return parts.join(" ");
}
