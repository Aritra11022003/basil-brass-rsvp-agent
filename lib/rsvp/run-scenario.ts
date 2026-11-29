// One-call scripted run for graders and scripts: activate an event from a parsed workbook, process a list of guest replies in order through the same
// engine the console uses (always with the deterministic reader: a scripted run never contacts an external service), optionally close the event, and return everything an evaluator would inspect (outcome of
// each reply, final state, report, the Final headcount email and both CSV exports). Pure orchestration: it adds no business rule of its own.

import { activateEvent, closeEvent, processReply } from "./engine";
import { guestsCsv, summaryCsv } from "./report";
import type {
  ActionOutcome,
  EventConfig,
  EventState,
  FinalReport,
  GuestRecord,
  InterpretationResult,
} from "./types";

export const MAX_RUN_REPLIES = 500;
/** A scripted run returns the whole result in one response, and the hosting platform caps a response at about 4.5 MB: larger events use the step-by-step endpoints. */
export const MAX_RUN_GUESTS = 1000;

export interface RunReply {
  from: string;
  body: string;
}

export interface RunResult {
  /** Only present when requested (include_state=true): it is the largest part of the response. */
  state?: EventState;
  outcomes: Array<{ index: number; from: string; ok: boolean; code: string; message: string }>;
  closed: boolean;
  report: FinalReport | null;
  final_email: { to: string; subject: string; body: string } | null;
  guests_csv: string | null;
  summary_csv: string | null;
}

export function parseReplies(
  raw: unknown,
): { ok: true; replies: RunReply[] } | { ok: false; error: string } {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return { ok: false, error: "replies must be a JSON array of {from, body} objects." };
    }
  }
  if (!Array.isArray(value))
    return { ok: false, error: "replies must be a JSON array of {from, body} objects." };
  if (value.length > MAX_RUN_REPLIES)
    return { ok: false, error: `At most ${MAX_RUN_REPLIES} replies per run.` };
  const replies: RunReply[] = [];
  for (const [i, r] of value.entries()) {
    const from = (r as { from?: unknown })?.from;
    const body = (r as { body?: unknown })?.body;
    if (typeof from !== "string" || typeof body !== "string")
      return { ok: false, error: `Reply ${i + 1} needs a text "from" address and a text "body".` };
    replies.push({ from, body });
  }
  return { ok: true, replies };
}

export async function runScenario(args: {
  config: EventConfig;
  guests: GuestRecord[];
  source: string;
  replies: RunReply[];
  close: boolean;
  includeState?: boolean;
  interpret: (message: string) => Promise<InterpretationResult>;
  startAt?: number;
}): Promise<RunResult> {
  const start = args.startAt ?? Date.now();
  let state = activateEvent(args.config, args.guests, start, args.source);
  const outcomes: RunResult["outcomes"] = [];
  let at = start;
  for (const [index, r] of args.replies.entries()) {
    at += 1000;
    const res = await processReply(state, { from: r.from, body: r.body }, args.interpret, at);
    state = res.state;
    outcomes.push({
      index,
      from: r.from.slice(0, 200),
      ok: res.outcome.ok,
      code: res.outcome.code,
      message: res.outcome.message,
    });
  }
  let closed = false;
  if (args.close) {
    // The RSVP window ends: close at that moment (or just after the last reply, whichever is later).
    state = closeEvent(state, Math.max(at + 1000, state.windowEndsAt + 1000)).state;
    closed = state.closed;
  }
  const report = state.report;
  return {
    ...(args.includeState ? { state } : {}),
    outcomes,
    closed,
    report,
    final_email: report?.finalEmail ?? null,
    guests_csv: report ? guestsCsv(report) : null,
    summary_csv: report ? summaryCsv(report) : null,
  };
}

export type { ActionOutcome };
