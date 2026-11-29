"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { AllocationResult, EventState, GuestState } from "@/lib/rsvp/types";

// Building blocks of the event workspace: the workflow navigation, the "needs attention" queue and the capacity panel. Everything shown
// here is derived from the real event state; nothing is decorative or invented.

export type StepStatus = "done" | "current" | "todo" | "locked";

export interface WorkflowStep {
  id: string;
  label: string;
  hint: string;
  status: StepStatus;
}

const STEP_STYLE: Record<StepStatus, string> = {
  done: "border-emerald-300 bg-emerald-50 text-emerald-800",
  current: "border-primary bg-primary text-primary-foreground",
  todo: "border-border bg-background text-muted-foreground",
  locked: "border-dashed border-border bg-muted/40 text-muted-foreground",
};
const STEP_WORD: Record<StepStatus, string> = {
  done: "done",
  current: "current step",
  todo: "to do",
  locked: "not available yet",
};

export function WorkflowNav({ steps }: { steps: WorkflowStep[] }) {
  return (
    <nav aria-label="Event workflow" className="min-w-0 lg:sticky lg:top-4 lg:self-start">
      <p className="text-muted-foreground mb-2 hidden text-xs font-medium tracking-wide uppercase lg:block">
        Event workflow
      </p>
      <ol className="relative flex gap-2 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
        {steps.map((s, i) => {
          const interactive = s.status !== "locked";
          const inner = (
            <>
              <span
                aria-hidden="true"
                className={`grid size-6 shrink-0 place-items-center rounded-full border text-xs font-semibold ${STEP_STYLE[s.status]}`}
              >
                {s.status === "done" ? "✓" : i + 1}
              </span>
              <span className="min-w-0 text-left">
                <span className="block text-sm leading-tight font-medium whitespace-nowrap lg:whitespace-normal">
                  {s.label}
                </span>
                <span className="text-muted-foreground hidden text-xs leading-tight lg:block">
                  {s.hint}
                </span>
              </span>
              <span className="sr-only">({STEP_WORD[s.status]})</span>
            </>
          );
          return (
            <li key={s.id} className="shrink-0 lg:shrink">
              {interactive ? (
                <a
                  href={`#${s.id}`}
                  aria-current={s.status === "current" ? "step" : undefined}
                  className="hover:bg-muted focus-visible:ring-ring flex items-center gap-2 rounded-lg px-2 py-1.5 outline-none focus-visible:ring-2"
                >
                  {inner}
                </a>
              ) : (
                <span
                  aria-disabled="true"
                  className="flex items-center gap-2 rounded-lg px-2 py-1.5 opacity-70"
                >
                  {inner}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export interface AttentionItem {
  guest: GuestState;
  reason: string;
  action: string;
}

/** Real cases that need a person: unclear replies, unresolved party sizes, late replies and VIPs with no reply. Derived, never fabricated. */
export function attentionItems(state: EventState): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const g of state.guests) {
    if (g.status === "OPTED_OUT" || g.status === "DECLINED") {
      if (!g.lateReply) continue;
    }
    if (g.status === "MAYBE" || g.status === "CONDITIONAL" || g.status === "UNCLEAR")
      items.push({
        guest: g,
        reason:
          g.status === "MAYBE"
            ? "Replied that they are not sure"
            : g.status === "CONDITIONAL"
              ? "Attendance depends on a condition"
              : "Reply was unclear or contradictory",
        action:
          g.clarificationsSent > 0
            ? "The one clarification was sent. If they stay unclear they are counted as not attending."
            : "Counted as not attending unless they clarify.",
      });
    if (g.plusOneUnresolved)
      items.push({
        guest: g,
        reason: "Plus-one count is unclear",
        action: "Seated as the guest alone. Confirm the party size with them.",
      });
    if (g.lateReply)
      items.push({
        guest: g,
        reason: "Replied after the RSVP window closed",
        action: "Recorded but not applied. The host decides.",
      });
    if (g.guest.vip && g.status === "INVITED")
      items.push({
        guest: g,
        reason: "VIP has not replied",
        action: state.closed
          ? "Not counted. The host was sent an ESCALATION email."
          : "Will be escalated to the host when the window closes. Not counted until they reply.",
      });
  }
  return items;
}

export function AttentionPanel({
  items,
  closed,
  onReplyAs,
}: {
  items: AttentionItem[];
  closed: boolean;
  onReplyAs: (guestId: string) => void;
}) {
  if (items.length === 0)
    return (
      <p className="text-muted-foreground rounded-lg border border-dashed p-4 text-sm">
        Nothing needs attention right now. Unclear replies, unresolved party sizes, late replies and
        VIPs who have not replied will appear here.
      </p>
    );
  return (
    <ul className="divide-y rounded-lg border">
      {items.slice(0, 100).map((it, i) => (
        <li
          key={`${it.guest.guest.guestId}-${i}`}
          className="flex flex-wrap items-start justify-between gap-3 p-3"
        >
          <div className="min-w-0 text-sm">
            <p className="font-medium">
              {it.guest.guest.name}{" "}
              <span className="text-muted-foreground font-normal">
                ({it.guest.guest.guestId}){it.guest.guest.vip ? " · VIP" : ""}
              </span>
            </p>
            <p>{it.reason}</p>
            <p className="text-muted-foreground text-xs">{it.action}</p>
            {it.guest.lastReplyBody && (
              <p className="bg-muted/50 mt-1 max-w-prose rounded px-2 py-1 text-xs break-words">
                Last reply: “{it.guest.lastReplyBody.slice(0, 240)}”
              </p>
            )}
          </div>
          {!closed && (
            <Button variant="outline" size="sm" onClick={() => onReplyAs(it.guest.guest.guestId)}>
              Reply as this guest
            </Button>
          )}
        </li>
      ))}
      {items.length > 100 && (
        <li className="text-muted-foreground p-3 text-xs">…and {items.length - 100} more.</li>
      )}
    </ul>
  );
}

export function CapacityPanel({
  state,
  allocation,
}: {
  state: EventState;
  allocation: AllocationResult;
}) {
  const pct = Math.min(
    100,
    Math.round((allocation.allocatedHeadcount / allocation.capacity) * 100),
  );
  const byId = new Map(state.guests.map((g) => [g.guest.guestId, g]));
  const waitlisted = allocation.rows.filter((r) => r.outcome === "WAITLISTED");
  const vips = state.guests.filter((g) => g.guest.vip);
  const diet = new Map<string, number>();
  for (const r of allocation.rows) {
    if (r.outcome !== "ALLOCATED") continue;
    for (const d of byId.get(r.guestId)?.dietary ?? [])
      diet.set(d.requirement, (diet.get(d.requirement) ?? 0) + 1);
  }
  const plusOnes = allocation.rows
    .filter((r) => r.outcome === "ALLOCATED")
    .reduce((n, r) => n + Math.max(0, byId.get(r.guestId)?.plusOnes ?? 0), 0);
  return (
    <div className="space-y-4 text-sm">
      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <span className="font-medium">
            {allocation.allocatedHeadcount} of {allocation.capacity} seats allocated
          </span>
          <span className="text-muted-foreground text-xs">
            {state.closed ? "final" : "provisional until the event closes"}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Seats allocated"
          aria-valuemin={0}
          aria-valuemax={allocation.capacity}
          aria-valuenow={allocation.allocatedHeadcount}
          className="bg-muted h-2.5 overflow-hidden rounded-full"
        >
          <div className="bg-primary h-full rounded-full" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-muted-foreground mt-1 text-xs">
          {allocation.remainingCapacity} remaining · {plusOnes} plus-one seat
          {plusOnes === 1 ? "" : "s"} included
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div>
          <h3 className="mb-1 font-medium">Waitlist ({waitlisted.length})</h3>
          {waitlisted.length === 0 ? (
            <p className="text-muted-foreground text-xs">Nobody is waitlisted.</p>
          ) : (
            <ul className="space-y-1 text-xs">
              {waitlisted.slice(0, 25).map((r) => (
                <li key={r.guestId}>
                  {byId.get(r.guestId)?.guest.name} ({r.guestId}), party of {r.partySize}
                </li>
              ))}
              {waitlisted.length > 25 && (
                <li className="text-muted-foreground">…and {waitlisted.length - 25} more</li>
              )}
            </ul>
          )}
        </div>
        <div>
          <h3 className="mb-1 font-medium">VIPs ({vips.length})</h3>
          {vips.length === 0 ? (
            <p className="text-muted-foreground text-xs">No VIPs on this guest list.</p>
          ) : (
            <ul className="space-y-1 text-xs">
              {vips.slice(0, 25).map((g) => (
                <li key={g.guest.guestId}>
                  {g.guest.name} ({g.guest.guestId}):{" "}
                  {g.status === "INVITED"
                    ? "no reply yet"
                    : g.status.toLowerCase().replace("_", " ")}
                </li>
              ))}
              {vips.length > 25 && (
                <li className="text-muted-foreground">…and {vips.length - 25} more</li>
              )}
            </ul>
          )}
        </div>
        <div>
          <h3 className="mb-1 font-medium">Dietary needs in the headcount</h3>
          {diet.size === 0 ? (
            <p className="text-muted-foreground text-xs">None stated yet.</p>
          ) : (
            <ul className="space-y-1 text-xs">
              {[...diet.entries()]
                .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                .map(([name, n]) => (
                  <li key={name}>
                    {name}: {n}
                  </li>
                ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

export function SectionNote({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground mb-3 text-sm">{children}</p>;
}
