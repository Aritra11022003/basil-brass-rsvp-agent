"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarDays,
  CheckCircle2,
  Circle,
  CircleDot,
  Clock,
  Crown,
  Mail,
  Timer,
  Utensils,
} from "lucide-react";
import { useState } from "react";
import { CapacityBar } from "../charts";
import { useStore } from "../store";
import {
  Badge,
  Btn,
  EmptyState,
  Kpi,
  LinkBtn,
  PageHeader,
  Panel,
  SeatBadge,
  Skeleton,
  StatusBadge,
  fmtDateTime,
  fmtRemaining,
  plural,
} from "../ui";
import { Armchair, Hourglass, ListOrdered, UserCheck, Users } from "lucide-react";

export function EventTabs() {
  const path = usePathname();
  const tabs = [
    { href: "/lab/event", label: "Summary" },
    { href: "/lab/guests", label: "Guests" },
    { href: "/lab/inbox", label: "Inbox" },
    { href: "/lab/activity", label: "Activity" },
    { href: "/lab/waitlist", label: "Waitlist" },
    { href: "/lab/reports", label: "Report" },
  ];
  return (
    <nav
      aria-label="Event sections"
      className="bb-scroll -mx-1 mb-4 flex gap-1 overflow-x-auto border-b px-1"
    >
      {tabs.map((t) => {
        const active = path === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className="relative px-3 py-2.5 text-[13px] whitespace-nowrap no-underline"
            style={{
              color: active ? "var(--bb-text)" : "var(--bb-muted)",
              boxShadow: active ? "inset 0 -2px 0 var(--bb-accent)" : undefined,
            }}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function NoEvent({ title }: { title: string }) {
  const { ready } = useStore();
  if (!ready)
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-48" />
      </div>
    );
  return (
    <>
      <PageHeader title={title} />
      <Panel bodyClassName="">
        <EmptyState
          icon={CalendarDays}
          title="No event is loaded"
          action={
            <LinkBtn href="/lab/events/new" variant="primary">
              Create event
            </LinkBtn>
          }
        >
          This page shows the event you import. Until then there is nothing to display.
        </EmptyState>
      </Panel>
    </>
  );
}

export function EventWorkspace() {
  const s = useStore();
  const { ready, state, allocation, attention, nowMs, windowOpen, snapshot } = s;
  const [confirmClose, setConfirmClose] = useState(false);
  if (!ready || !state || !allocation) return <NoEvent title="Event workspace" />;

  const cfg = state.config;
  const by = (st: string) => state.guests.filter((g) => g.status === st).length;
  const responded = state.guests.filter(
    (g) => !["INVITED", "NOT_INVITED"].includes(g.status),
  ).length;
  const pct = Math.round((responded / Math.max(1, state.guests.length)) * 100);
  const waitRows = allocation.rows.filter((r) => r.outcome === "WAITLISTED");
  const waitSeats = waitRows.reduce((n, r) => n + r.partySize, 0);
  const diet = new Map<string, number>();
  for (const r of allocation.rows) {
    if (r.outcome !== "ALLOCATED") continue;
    for (const d of state.guests.find((g) => g.guest.guestId === r.guestId)?.dietary ?? [])
      diet.set(d.requirement, (diet.get(d.requirement) ?? 0) + 1);
  }
  const vips = state.guests.filter((g) => g.guest.vip);
  const seatOf = (id: string) =>
    allocation.rows.find((r) => r.guestId === id)?.outcome ?? "UNRESOLVED";
  const remaining = state.windowEndsAt - nowMs;

  type St = "done" | "current" | "todo";
  const steps: Array<{ label: string; hint: string; status: St; href: string }> = [
    {
      label: "Import the workbook",
      hint: `${state.guests.length} guests validated`,
      status: "done",
      href: "/lab/events",
    },
    {
      label: "Invitations",
      hint: "Simulated, nothing is sent",
      status: "done",
      href: "/lab/activity",
    },
    {
      label: "Collect replies",
      hint: `${responded} of ${state.guests.length} replied`,
      status: state.closed ? "done" : "current",
      href: "/lab/inbox",
    },
    {
      label: "Resolve open cases",
      hint: `${attention.length} open`,
      status: state.closed || attention.length === 0 ? "done" : "current",
      href: "/lab/inbox",
    },
    {
      label: "Review seats and waitlist",
      hint: `${waitRows.length} waitlisted`,
      status: state.closed ? "done" : "todo",
      href: "/lab/waitlist",
    },
    {
      label: "Close the event",
      hint: state.closed ? "Closed" : fmtRemaining(remaining),
      status: state.closed ? "done" : "todo",
      href: "/lab/event#controls",
    },
    {
      label: "Final report",
      hint: "Host email and CSV",
      status: state.closed ? "done" : "todo",
      href: "/lab/reports",
    },
  ];

  return (
    <>
      <PageHeader
        title={cfg.eventName}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span className="bb-mono">{cfg.eventId}</span>
            <span aria-hidden="true">·</span>
            <span>Host {cfg.hostEmail}</span>
            <span aria-hidden="true">·</span>
            <span>Source: {state.source}</span>
          </span>
        }
        actions={
          <>
            <Badge tone={state.closed ? "neutral" : "ok"} dot>
              {state.closed ? "Closed" : "Active"}
            </Badge>
            <Badge tone={windowOpen ? "ok" : "pending"}>
              {windowOpen ? "RSVP window open" : "RSVP window closed"}
            </Badge>
          </>
        }
      />
      <EventTabs />

      <ol
        aria-label="Event workflow"
        className="bb-panel mb-4 grid gap-px overflow-hidden sm:grid-cols-2 lg:grid-cols-7"
        style={{ background: "var(--bb-border)" }}
      >
        {steps.map((st, i) => (
          <li key={st.label} style={{ background: "var(--bb-surface)" }}>
            <Link
              href={st.href}
              className="flex h-full items-start gap-2.5 p-3 no-underline hover:bg-[var(--bb-hover)]"
              aria-current={st.status === "current" ? "step" : undefined}
            >
              {st.status === "done" ? (
                <CheckCircle2
                  size={16}
                  style={{ color: "var(--bb-ok)", marginTop: 1 }}
                  aria-hidden="true"
                />
              ) : st.status === "current" ? (
                <CircleDot
                  size={16}
                  style={{ color: "var(--bb-accent)", marginTop: 1 }}
                  aria-hidden="true"
                />
              ) : (
                <Circle
                  size={16}
                  style={{ color: "var(--bb-faint)", marginTop: 1 }}
                  aria-hidden="true"
                />
              )}
              <span className="min-w-0">
                <span className="block text-[13px] leading-tight font-medium">
                  <span className="bb-sr-only">Step {i + 1}: </span>
                  {st.label}
                </span>
                <span className="bb-faint block text-xs leading-tight">{st.hint}</span>
                <span className="bb-sr-only">
                  (
                  {st.status === "done"
                    ? "done"
                    : st.status === "current"
                      ? "current step"
                      : "to do"}
                  )
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ol>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi icon={Users} label="Guests" value={state.guests.length} sub={`${vips.length} VIP`} />
        <Kpi
          icon={Armchair}
          label="Venue capacity"
          value={cfg.venueCapacity}
          testId="venue-capacity"
          sub={
            <>
              <span data-testid="remaining-seats">{allocation.remainingCapacity}</span> seats
              remaining
            </>
          }
        />
        <Kpi
          icon={UserCheck}
          label={state.closed ? "Final headcount" : "Confirmed headcount"}
          value={allocation.allocatedHeadcount}
          tone="ok"
          testId="allocated-headcount"
          sub={`${by("CONFIRMED")} confirmed parties`}
        />
        <Kpi
          icon={Hourglass}
          label="Pending responses"
          value={by("INVITED")}
          tone="pending"
          sub={`${by("MAYBE") + by("CONDITIONAL") + by("UNCLEAR")} unsure`}
        />
        <Kpi
          icon={ListOrdered}
          label="Waitlist"
          value={waitRows.length}
          tone="violet"
          sub={`${plural(waitSeats, "seat")} of demand`}
        />
        <Kpi
          icon={Timer}
          label="RSVP window"
          value={state.closed ? "Closed" : fmtRemaining(remaining).replace(" left", "")}
          sub={`ends ${fmtDateTime(state.windowEndsAt)}`}
        />
      </div>

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Panel title="RSVP progress">
            <div className="mb-2 flex items-baseline justify-between">
              <span className="bb-num text-[15px] font-medium">
                {responded} of {state.guests.length} guests replied ({pct}%)
              </span>
              <span className="bb-faint text-xs">
                {state.messages.filter((m) => m.direction === "inbound").length} inbound messages
              </span>
            </div>
            <div
              className="bb-seg"
              role="progressbar"
              aria-label="Guests who replied"
              aria-valuemin={0}
              aria-valuemax={state.guests.length}
              aria-valuenow={responded}
            >
              <span
                style={{
                  width: `${(by("CONFIRMED") / state.guests.length) * 100}%`,
                  background: "#2f5d45",
                }}
              />
              <span
                style={{
                  width: `${((by("MAYBE") + by("CONDITIONAL") + by("UNCLEAR")) / state.guests.length) * 100}%`,
                  background: "#b48a3c",
                }}
              />
              <span
                style={{
                  width: `${(by("DECLINED") / state.guests.length) * 100}%`,
                  background: "#8c968f",
                }}
              />
              <span
                style={{
                  width: `${(by("OPTED_OUT") / state.guests.length) * 100}%`,
                  background: "#a23b37",
                }}
              />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {[
                "CONFIRMED",
                "MAYBE",
                "CONDITIONAL",
                "UNCLEAR",
                "DECLINED",
                "OPTED_OUT",
                "INVITED",
              ].map((k) => (
                <span key={k} className="flex items-center gap-1.5">
                  <StatusBadge status={k} />
                  <span className="bb-num bb-muted text-xs">{by(k)}</span>
                </span>
              ))}
            </div>
            <div className="mt-5">
              <CapacityBar
                allocated={allocation.allocatedHeadcount}
                capacity={allocation.capacity}
                waitlistedSeats={waitSeats}
                final={state.closed}
              />
            </div>
          </Panel>

          <div className="grid gap-4 md:grid-cols-2">
            <Panel
              title="Dietary summary"
              description="Counted among seated guests"
              bodyClassName=""
            >
              {diet.size === 0 ? (
                <EmptyState icon={Utensils} title="No dietary needs stated yet">
                  Requirements named in replies appear here, with the guest message as evidence in
                  the activity trace.
                </EmptyState>
              ) : (
                <ul className="divide-y">
                  {[...diet.entries()]
                    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                    .map(([k, n]) => (
                      <li
                        key={k}
                        className="flex items-center justify-between px-4 py-2.5 text-[13px]"
                      >
                        <span>{k}</span>
                        <span className="bb-num font-medium">{n}</span>
                      </li>
                    ))}
                </ul>
              )}
            </Panel>
            <Panel title="VIP overview" bodyClassName="">
              {vips.length === 0 ? (
                <EmptyState icon={Crown} title="No VIPs on this guest list" />
              ) : (
                <ul className="divide-y">
                  {vips.slice(0, 12).map((g) => (
                    <li
                      key={g.guest.guestId}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]"
                    >
                      <span className="min-w-0 truncate">
                        {g.guest.name} <span className="bb-faint bb-mono">{g.guest.guestId}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <StatusBadge status={g.status} />
                        {g.status === "CONFIRMED" && (
                          <SeatBadge outcome={seatOf(g.guest.guestId)} />
                        )}
                        {g.escalated && <Badge tone="warn">Escalated</Badge>}
                      </span>
                    </li>
                  ))}
                  {vips.length > 12 && (
                    <li className="bb-faint px-4 py-2 text-xs">
                      …and {vips.length - 12} more in the Guests table.
                    </li>
                  )}
                </ul>
              )}
            </Panel>
          </div>
        </div>
        <Panel title="Deadline and closure" id="controls">
          <dl className="bb-dl text-[13px]">
            <div>
              <dt>Activated</dt>
              <dd>{fmtDateTime(state.activatedAt)}</dd>
            </div>
            <div>
              <dt>RSVP window ends</dt>
              <dd>
                {fmtDateTime(state.windowEndsAt)}{" "}
                {state.closed ? "" : `· ${fmtRemaining(remaining)}`}
              </dd>
            </div>
            <div>
              <dt>Reminder gap</dt>
              <dd>{cfg.reminderGapMinutes} min (at most 2 reminders each)</dd>
            </div>
            <div>
              <dt>Closure</dt>
              <dd>
                {state.closed && state.closedAt
                  ? `Closed ${fmtDateTime(state.closedAt)}`
                  : "Closes automatically when the window passes"}
              </dd>
            </div>
            <div>
              <dt>Simulated clock offset</dt>
              <dd>{Math.round((snapshot?.clockOffsetMs ?? 0) / 60000)} min</dd>
            </div>
          </dl>
          {state.closed ? (
            <LinkBtn href="/lab/reports" variant="primary" className="w-full">
              Open the final report
            </LinkBtn>
          ) : (
            <div className="space-y-2">
              <Btn className="w-full" onClick={() => void s.reminders()} loading={s.busy}>
                <Mail size={14} aria-hidden="true" /> Send due reminders (simulated)
              </Btn>
              <Btn className="w-full" onClick={() => void s.advanceClock(cfg.reminderGapMinutes)}>
                <Clock size={14} aria-hidden="true" /> Advance clock {cfg.reminderGapMinutes} min
                (one reminder gap)
              </Btn>
              <Btn className="w-full" onClick={() => void s.jumpToWindowEnd()}>
                Jump past the RSVP window (closes the event)
              </Btn>
              {!confirmClose ? (
                <Btn className="w-full" variant="primary" onClick={() => setConfirmClose(true)}>
                  Close early and build the final report
                </Btn>
              ) : (
                <div className="flex gap-2">
                  <Btn
                    variant="primary"
                    className="flex-1"
                    onClick={async () => {
                      await s.close();
                      setConfirmClose(false);
                    }}
                  >
                    Confirm: close the event now
                  </Btn>
                  <Btn variant="ghost" onClick={() => setConfirmClose(false)}>
                    Cancel
                  </Btn>
                </div>
              )}
              <p className="bb-faint text-xs">
                Reminders go only to guests who have not replied, never to opted-out guests, and
                none after the window closes.
              </p>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
