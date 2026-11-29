"use client";

import { useEffect, useRef, useState } from "react";
import type { ActivityRecord } from "@/lib/service/types";
import { fmtTime } from "./ui";

// Charts draw only data that exists. They render at the measured pixel width, so axis text never scales down on small screens.

export const SERIES = [
  { key: "confirmed", label: "Confirmed", color: "#5cc99a" },
  { key: "unsure", label: "Maybe / unclear", color: "#e6b84d" },
  { key: "declined", label: "Declined", color: "#7c8194" },
  { key: "optedOut", label: "Opted out", color: "#f27a77" },
] as const;
type SeriesKey = (typeof SERIES)[number]["key"];

export interface ProgressPoint {
  n: number;
  at: number;
  guest: string;
  counts: Record<SeriesKey, number>;
}

/** Cumulative responses after each processed reply, replayed from the real activity records. */
export function progressPoints(activity: ActivityRecord[]): ProgressPoint[] {
  const status = new Map<string, string>();
  const points: ProgressPoint[] = [];
  for (const a of activity) {
    if (a.kind !== "reply" || !a.guestId || !a.after || !a.outcome.ok) continue;
    status.set(a.guestId, a.after.status);
    const counts: Record<SeriesKey, number> = { confirmed: 0, unsure: 0, declined: 0, optedOut: 0 };
    for (const s of status.values()) {
      if (s === "CONFIRMED") counts.confirmed += 1;
      else if (s === "DECLINED") counts.declined += 1;
      else if (s === "OPTED_OUT") counts.optedOut += 1;
      else if (s === "MAYBE" || s === "CONDITIONAL" || s === "UNCLEAR") counts.unsure += 1;
    }
    points.push({ n: points.length + 1, at: a.at, guest: a.guestName ?? a.guestId, counts });
  }
  return points;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceMax(v: number) {
  if (v <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  const f = v / pow;
  return (f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
}

export function ProgressChart({ points, guests }: { points: ProgressPoint[]; guests: number }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const shown = points.slice(-60);
  const H = 230;
  const m = { l: 34, r: 8, t: 10, b: 26 };
  const total = (p: ProgressPoint) => Object.values(p.counts).reduce((a, b) => a + b, 0);
  const max = niceMax(Math.max(1, ...shown.map(total)));
  const iw = Math.max(0, width - m.l - m.r);
  const ih = H - m.t - m.b;
  const slot = shown.length ? iw / shown.length : 0;
  const bw = Math.max(3, Math.min(34, slot * 0.7));
  const y = (v: number) => m.t + ih - (v / max) * ih;
  const ticks = [0, 1, 2, 3, 4].map((i) => Math.round((max / 4) * i));
  const active = hover !== null ? shown[hover] : null;
  const last = shown[shown.length - 1];
  const label = `Stacked bar chart of cumulative guest responses by reply. ${shown.length} replies. Latest: ${
    last ? SERIES.map((s) => `${s.label} ${last.counts[s.key]}`).join(", ") : "none"
  }.`;
  return (
    <div>
      <div ref={ref} className="relative w-full" style={{ height: H }}>
        {width > 0 && (
          <svg width={width} height={H} role="img" aria-label={label}>
            {ticks.map((t) => (
              <g key={t}>
                <line
                  x1={m.l}
                  x2={width - m.r}
                  y1={y(t)}
                  y2={y(t)}
                  stroke="#252529"
                  strokeDasharray={t === 0 ? undefined : "3 4"}
                />
                <text x={m.l - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="#8a8a94">
                  {t}
                </text>
              </g>
            ))}
            {shown.map((p, i) => {
              const x = m.l + slot * i + (slot - bw) / 2;
              let acc = 0;
              return (
                <g
                  key={p.n}
                  tabIndex={0}
                  role="img"
                  aria-label={`Reply ${p.n}, ${p.guest}: ${SERIES.map((s) => `${s.label} ${p.counts[s.key]}`).join(", ")}`}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  style={{ outline: "none" }}
                >
                  <rect
                    x={x - 2}
                    y={m.t}
                    width={bw + 4}
                    height={ih}
                    fill={hover === i ? "rgba(255,255,255,.05)" : "transparent"}
                  />
                  {SERIES.map((s) => {
                    const v = p.counts[s.key];
                    if (!v) return null;
                    const top = y(acc + v);
                    const h = y(acc) - top;
                    acc += v;
                    return (
                      <rect
                        key={s.key}
                        x={x}
                        y={top}
                        width={bw}
                        height={Math.max(0, h - 0.5)}
                        rx={2}
                        fill={s.color}
                        opacity={hover === null || hover === i ? 1 : 0.55}
                      />
                    );
                  })}
                </g>
              );
            })}
            {shown.map((p, i) =>
              shown.length <= 12 || i % Math.ceil(shown.length / 8) === 0 ? (
                <text
                  key={p.n}
                  x={m.l + slot * i + slot / 2}
                  y={H - 8}
                  textAnchor="middle"
                  fontSize="11"
                  fill="#8a8a94"
                >
                  {p.n}
                </text>
              ) : null,
            )}
          </svg>
        )}
        {active && (
          <div
            className="bb-tip"
            style={{
              top: 8,
              left: Math.min(Math.max(8, m.l + slot * (hover ?? 0) - 90), Math.max(8, width - 190)),
            }}
          >
            <p className="bb-faint mb-1">
              Reply {active.n} · {fmtTime(active.at)} · {active.guest}
            </p>
            {SERIES.map((s) => (
              <p key={s.key} className="flex items-center gap-2 py-0.5">
                <span className="bb-swatch" style={{ background: s.color }} />
                <span className="bb-muted">{s.label}</span>
                <span className="bb-num ml-auto font-medium">{active.counts[s.key]}</span>
              </p>
            ))}
          </div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        {SERIES.map((s) => (
          <span key={s.key} className="bb-muted flex items-center gap-1.5">
            <span className="bb-swatch" style={{ background: s.color }} />
            {s.label}
            <span className="bb-num bb-faint">
              {shown.length ? shown[shown.length - 1].counts[s.key] : 0}
            </span>
          </span>
        ))}
        <span className="bb-faint ml-auto">
          x: reply number · y: guests · {guests} invited
          {points.length > 60 ? " · latest 60 shown" : ""}
        </span>
      </div>
      <table className="bb-sr-only">
        <caption>Cumulative responses by reply number</caption>
        <thead>
          <tr>
            <th>Reply</th>
            {SERIES.map((s) => (
              <th key={s.key}>{s.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((p) => (
            <tr key={p.n}>
              <td>{p.n}</td>
              {SERIES.map((s) => (
                <td key={s.key}>{p.counts[s.key]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CapacityBar({
  allocated,
  capacity,
  waitlistedSeats,
  final,
}: {
  allocated: number;
  capacity: number;
  waitlistedSeats: number;
  final: boolean;
}) {
  const pct = Math.min(100, (allocated / Math.max(1, capacity)) * 100);
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="bb-num text-[15px] font-medium">
          {allocated} of {capacity} seats
        </span>
        <span className="bb-faint text-xs">
          {final ? "final" : "provisional until the event closes"}
        </span>
      </div>
      <div
        className="bb-seg"
        role="progressbar"
        aria-label="Seats allocated"
        aria-valuemin={0}
        aria-valuemax={capacity}
        aria-valuenow={allocated}
      >
        <span
          style={{ width: `${pct}%`, background: pct >= 100 ? "var(--bb-warn)" : "var(--bb-ok)" }}
        />
      </div>
      <p className="bb-faint mt-2 text-xs">
        {Math.max(0, capacity - allocated)} remaining
        {waitlistedSeats > 0
          ? ` · ${waitlistedSeats} seat${waitlistedSeats === 1 ? "" : "s"} of demand on the waitlist`
          : ""}
      </p>
    </div>
  );
}
