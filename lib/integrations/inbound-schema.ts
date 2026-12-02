// The JSON contract for POST /api/v1/integrations/inbound-rsvp, validated with zod. Unknown fields are ignored, never trusted.

import { z } from "zod";

export const MAX_BODY_CHARS = 10_000;

export const inboundRsvpSchema = z
  .object({
    /** Unique per inbound email, for example its Message-ID header. Used for duplicate protection. */
    message_id: z.string().trim().min(1).max(255),
    /** The event the reply belongs to, for example "EV-01". */
    event_id: z.string().trim().min(1).max(64),
    /** The address the guest replied from, which must be the guest's address in the workbook. Optional when guest_id is given. */
    from: z.string().trim().min(3).max(254).optional(),
    /** The guest's id in the workbook. Optional when from is given. */
    guest_id: z.string().trim().min(1).max(64).optional(),
    /** The reply text, in the guest's own words. */
    body: z.string().trim().min(1).max(MAX_BODY_CHARS),
    subject: z.string().trim().max(500).optional(),
    /** When the email arrived (ISO 8601). Informational. */
    received_at: z.string().trim().max(64).optional(),
    /**
     * The email's headers, as name to value (at least Auto-Submitted, Precedence, Content-Type and Return-Path when present). Used to recognise automatic
     * replies and delivery notifications, which are ignored instead of being read as RSVPs.
     */
    headers: z
      .record(z.string().min(1).max(100), z.string().max(1000))
      .refine((h) => Object.keys(h).length <= 60, { message: "At most 60 headers." })
      .optional(),
    /** Set by the automation after a person has checked a held message: process it as a reply even though it looked automatic. */
    treat_as_human: z.boolean().optional(),
  })
  .refine((v) => v.from !== undefined || v.guest_id !== undefined, {
    message: "Give the guest's address in `from`, or their `guest_id`, or both.",
    path: ["from"],
  });

export type InboundRsvp = z.infer<typeof inboundRsvpSchema>;
