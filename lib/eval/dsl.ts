import type { Step } from "./types";

export const MAX_STEPS = 60;
export const MAX_EVAL_GUESTS = 200;

/**
 * Scenario steps, one per line:
 *   reply 3: Yes, party of 4
 *   stranger someone@example.net: Yes
 *   remind +30        (advance the simulated clock 30 minutes, then send due reminders)
 *   close
 */
export function parseSteps(
  text: string,
  guests: number,
): { ok: true; steps: Step[] } | { ok: false; error: string } {
  const steps: Step[] = [];
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  if (lines.length === 0) return { ok: false, error: "Add at least one step." };
  if (lines.length > MAX_STEPS) return { ok: false, error: `Use at most ${MAX_STEPS} steps.` };
  for (const [i, line] of lines.entries()) {
    const at = `Line ${i + 1}`;
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^reply\s+(\d{1,4})\s*:\s*(.+)$/i))) {
      const guest = Number(m[1]);
      if (guest < 1 || guest > guests)
        return { ok: false, error: `${at}: guest ${guest} does not exist (1 to ${guests}).` };
      if (m[2].length > 2000)
        return { ok: false, error: `${at}: the message is longer than 2000 characters.` };
      steps.push({ type: "reply", guest, text: m[2] });
    } else if ((m = line.match(/^stranger\s+(\S+@\S+)\s*:\s*(.+)$/i))) {
      steps.push({ type: "stranger", from: m[1].slice(0, 200), text: m[2].slice(0, 2000) });
    } else if ((m = line.match(/^remind\s*\+?\s*(\d{1,5})$/i))) {
      steps.push({ type: "remind", afterMinutes: Number(m[1]) });
    } else if (/^close$/i.test(line)) {
      steps.push({ type: "close" });
    } else {
      return {
        ok: false,
        error: `${at}: not understood. Use "reply N: text", "stranger a@b.c: text", "remind +30" or "close".`,
      };
    }
  }
  return { ok: true, steps };
}

export function stepsToText(steps: Step[]): string {
  return steps
    .map((s) =>
      s.type === "reply"
        ? `reply ${s.guest}: ${s.text}`
        : s.type === "stranger"
          ? `stranger ${s.from}: ${s.text}`
          : s.type === "remind"
            ? `remind +${s.afterMinutes}`
            : "close",
    )
    .join("\n");
}
