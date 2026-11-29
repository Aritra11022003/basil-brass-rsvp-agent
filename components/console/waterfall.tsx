"use client";

import type { ActivityStep } from "@/lib/service/types";

const TONE: Record<ActivityStep["status"], string> = {
  ok: "ok",
  warn: "warn",
  error: "error",
  skipped: "skipped",
};
const WORD: Record<ActivityStep["status"], string> = {
  ok: "succeeded",
  warn: "needs follow-up",
  error: "failed",
  skipped: "skipped",
};

/**
 * A waterfall of the real steps of one operation, in the order they ran. Durations are measured in the browser and shown as labels.
 * Bar widths use a readable floor so sub-millisecond steps stay visible; the position shows order, not elapsed time.
 */
export function Waterfall({
  steps,
  selected,
  onSelect,
  totalMs,
}: {
  steps: ActivityStep[];
  selected: string;
  onSelect: (id: string) => void;
  totalMs: number;
}) {
  const floor = Math.max(totalMs * 0.07, 0.01);
  const widths = steps.map((s) => Math.max(s.durationMs, floor));
  const sum = widths.reduce((a, b) => a + b, 0) || 1;
  const layout = widths.map((w, i) => ({
    left: (widths.slice(0, i).reduce((x, y) => x + y, 0) / sum) * 100,
    width: Math.max(2.5, (w / sum) * 100),
  }));
  return (
    <div role="group" aria-label="Processing steps in order">
      <div className="bb-faint grid grid-cols-[minmax(150px,220px)_1fr] border-b text-xs">
        <div className="px-4 py-2">Step</div>
        <div className="flex justify-between px-3 py-2">
          <span>start</span>
          <span>{totalMs.toFixed(2)} ms total</span>
        </div>
      </div>
      {steps.map((s, i) => (
        <button
          key={s.id}
          type="button"
          className="bb-wf-row"
          aria-pressed={selected === s.id}
          onClick={() => onSelect(s.id)}
        >
          <span className="min-w-0 px-4 py-2">
            <span className="block truncate text-[13px] font-medium">
              <span className="bb-faint bb-num mr-1.5">{i + 1}</span>
              {s.label}
            </span>
            <span className="bb-faint block truncate text-xs">
              <span className="bb-sr-only">{WORD[s.status]}. </span>
              {s.detail}
            </span>
          </span>
          <span className="bb-wf-track" aria-hidden="true">
            <span
              className="bb-wf-bar"
              data-tone={TONE[s.status]}
              style={{
                left: `${Math.min(layout[i].left, 97)}%`,
                width: `${Math.min(layout[i].width, 100 - layout[i].left)}%`,
              }}
            />
            <span
              className="bb-faint bb-num absolute top-3 text-xs"
              style={
                layout[i].left > 70
                  ? { right: `${100 - layout[i].left + 1}%` }
                  : { left: `${layout[i].left + layout[i].width + 1}%` }
              }
            >
              {s.status === "skipped" ? "skipped" : `${s.durationMs.toFixed(2)} ms`}
            </span>
          </span>
        </button>
      ))}
      <p className="bb-faint px-4 py-2 text-xs">
        Bar position shows the order of operations; bar width is scaled for readability. Durations
        are the measured values.
      </p>
    </div>
  );
}
