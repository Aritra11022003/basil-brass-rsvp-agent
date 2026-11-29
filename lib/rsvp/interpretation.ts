// Provider-independent interpretation contract: strict validation of any provider's output, and the deterministic decision that
// applies the assignment's confidence thresholds. AI output is never trusted: it must validate, and evidence must be quoted
// from the original message. AI never decides seats.

import { z } from "zod";
import type { DietaryItem, Interpretation, InterpretationResult, ReplyDecision } from "./types";

export const THRESHOLDS = {
  attendance: 0.85,
  plusOne: 0.9,
  dietary: 0.85,
  optOut: 0.8,
} as const;

export const MAX_PLUS_ONES = 10;
export const MAX_MESSAGE_LENGTH = 2000;

const confidence = z.number().min(0).max(1);

const interpretationSchema = z
  .object({
    attendance: z
      .object({
        value: z.enum(["yes", "no", "maybe", "conditional", "unclear"]),
        confidence,
        evidence: z.string().max(400),
      })
      .strict(),
    plusOnes: z
      .object({
        count: z.number().int().min(0).max(MAX_PLUS_ONES).nullable(),
        confidence,
        evidence: z.string().max(400),
        ambiguous: z.boolean(),
      })
      .strict(),
    dietary: z
      .array(
        z
          .object({
            requirement: z.string().trim().min(1).max(120),
            kind: z.enum(["allergy", "preference", "medical"]),
            confidence,
            evidence: z.string().max(400),
          })
          .strict(),
      )
      .max(20),
    optOut: z
      .object({ requested: z.boolean(), confidence, evidence: z.string().max(400) })
      .strict(),
    contradictory: z.boolean(),
  })
  .strict();

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** True when `evidence` is a verbatim quote (ignoring case and whitespace) of the original message. */
export function evidenceInMessage(evidence: string, message: string): boolean {
  const e = squash(evidence);
  return e.length > 0 && squash(message).includes(e);
}

/**
 * Removes what an email client adds to a reply: quoted lines ("> ..."), the "On <date>, <name> wrote:" line and everything after it, forwarded-message
 * headers, and our own invitation sentences if they were pasted back. Without this, a plain "Yes" that quotes the invitation would be read as an
 * opt-out (the invitation says "To stop receiving emails, reply and ask to opt out") or as dietary or plus-one text. The original reply is still stored
 * and shown unchanged; only the reading is done on what the guest actually wrote.
 */
export function stripQuotedReply(message: string): string {
  const lines = message.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];
  for (const line of lines) {
    if (
      /^\s*(?:on\s.{3,200}\swrote:?|-{2,}\s*(?:original message|forwarded message)\s*-{2,}|_{5,}|from:\s.+)\s*$/i.test(
        line,
      )
    )
      break;
    if (/^\s*>/.test(line)) continue;
    kept.push(line);
  }
  return kept
    .join("\n")
    .replace(
      /please reply to this email to say whether you can attend[^\n]*?(?:allergies|\.)/gi,
      " ",
    )
    .replace(/to stop receiving emails, reply and ask to opt out\.?/gi, " ")
    .trim();
}

export type ParseOutcome = { ok: true; value: Interpretation } | { ok: false; errors: string[] };

/**
 * Validates untrusted provider output against the schema and the evidence rules. Any violation rejects the whole output
 * (a partly invented interpretation is worse than none), and the caller falls back to the deterministic interpreter.
 */
export function parseInterpretation(raw: unknown, message: string): ParseOutcome {
  const parsed = interpretationSchema.safeParse(raw);
  if (!parsed.success)
    return {
      ok: false,
      errors: parsed.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    };
  const v = parsed.data;
  const errors: string[] = [];
  if (v.attendance.value !== "unclear" && !evidenceInMessage(v.attendance.evidence, message))
    errors.push("attendance.evidence is not a quote from the message");
  if (
    v.plusOnes.count !== null &&
    v.plusOnes.count > 0 &&
    !evidenceInMessage(v.plusOnes.evidence, message)
  )
    errors.push("plusOnes.evidence is not a quote from the message");
  if (
    v.plusOnes.ambiguous &&
    v.plusOnes.evidence &&
    !evidenceInMessage(v.plusOnes.evidence, message)
  )
    errors.push("plusOnes.evidence (ambiguous) is not a quote from the message");
  v.dietary.forEach((d, i) => {
    if (!evidenceInMessage(d.evidence, message))
      errors.push(`dietary[${i}].evidence is not a quote from the message`);
  });
  if (v.optOut.requested && !evidenceInMessage(v.optOut.evidence, message))
    errors.push("optOut.evidence is not a quote from the message");
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: v };
}

/** Applies the confidence thresholds. Pure and deterministic. */
export function decide(interp: Interpretation): ReplyDecision {
  const base: ReplyDecision = {
    optOut: false,
    optOutEvidence: "",
    attendance: "unclear",
    attendanceReasons: [],
    plusOnesAccepted: null,
    plusOneAmbiguous: false,
    dietaryAccepted: [],
    dietaryUnverified: [],
    needsClarification: false,
    clarificationTopics: [],
  };

  // Opt-out overrides everything else.
  if (
    interp.optOut.requested &&
    interp.optOut.confidence >= THRESHOLDS.optOut &&
    interp.optOut.evidence.trim().length > 0
  ) {
    return { ...base, optOut: true, optOutEvidence: interp.optOut.evidence };
  }

  const reasons: string[] = [];
  const a = interp.attendance;
  let attendance: ReplyDecision["attendance"] = "unclear";
  if (interp.optOut.requested)
    reasons.push("possible opt-out below the confidence threshold, not applied");
  if (interp.contradictory) {
    reasons.push("the reply contradicts itself");
  } else if (a.value === "maybe") {
    attendance = "maybe";
    reasons.push("the guest was not sure");
  } else if (a.value === "conditional") {
    attendance = "conditional";
    reasons.push("attendance depends on a condition");
  } else if (a.value === "yes" || a.value === "no") {
    if (a.confidence >= THRESHOLDS.attendance)
      attendance = a.value === "yes" ? "confirmed" : "declined";
    else
      reasons.push(
        `attendance confidence ${a.confidence.toFixed(2)} is below ${THRESHOLDS.attendance}`,
      );
  } else {
    reasons.push("the reply does not say whether the guest will attend");
  }

  // Dietary: only high-confidence, quoted items are facts. The rest are notes for a human.
  const accepted: DietaryItem[] = [];
  const unverified: DietaryItem[] = [];
  for (const d of interp.dietary)
    (d.confidence >= THRESHOLDS.dietary ? accepted : unverified).push(d);

  let plusOnesAccepted: number | null = null;
  let plusOneAmbiguous = false;
  if (attendance === "confirmed") {
    const p = interp.plusOnes;
    if (p.count !== null && p.confidence >= THRESHOLDS.plusOne && !p.ambiguous)
      plusOnesAccepted = p.count;
    else if (p.count !== null || p.ambiguous) plusOneAmbiguous = true;
  }

  const topics: Array<"attendance" | "plus_ones"> = [];
  if (attendance === "maybe" || attendance === "conditional" || attendance === "unclear")
    topics.push("attendance");
  if (plusOneAmbiguous) topics.push("plus_ones");

  return {
    ...base,
    attendance,
    attendanceReasons: attendance === "confirmed" || attendance === "declined" ? [] : reasons,
    plusOnesAccepted,
    plusOneAmbiguous,
    dietaryAccepted: accepted,
    dietaryUnverified: unverified,
    needsClarification: topics.length > 0,
    clarificationTopics: topics,
  };
}

export interface Interpreter {
  readonly name: string;
  interpret(message: string): Promise<InterpretationResult>;
}
