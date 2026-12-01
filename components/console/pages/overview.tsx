"use client";

import Link from "next/link";
import {
  Activity,
  CalendarDays,
  CheckCheck,
  Hourglass,
  ListOrdered,
  Mail,
  Sparkles,
  UserCheck,
  Users,
  Armchair,
  Plus,
} from "lucide-react";
import { useMemo } from "react";
import { CapacityBar, ProgressChart, progressPoints } from "../charts";
import { useStore } from "../store";
import {
  Badge,
  EmptyState,
  Kpi,
  LinkBtn,
  PageHeader,
  Panel,
  Skeleton,
  StatusBadge,
  fmtTime,
  plural,
} from "../ui";
import type { ActivityRecord } from "@/lib/service/types";

export function ActivityFeed({ items, limit = 8 }: { items: ActivityRecord[]; limit?: number }) {
  const list = items.slice(-limit).reverse();
  if (list.length === 0)
    return (
      <EmptyState icon={Activity} title="No activity yet">
        Activations, replies, reminders and closures appear here as they happen, each with a full
        trace.
      </EmptyState>
    );
  return (
    <ul className="divide-y">
      {list.map((a) => (
        <li key={a.id}>
          <Link
            href={`/lab/activity?a=${encodeURIComponent(a.id)}`}
            className="flex items-start gap-3 px-4 py-3 no-underline hover:bg-[var(--bb-hover)]"
          >
            <span
              className="bb-dot mt-1.5"
              data-tone={
                a.outcome.ok
                  ? a.steps.some((s) => s.status === "warn")
                    ? "pending"
                    : "ok"
                  : "fail"
              }
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{a.title}</p>
              <p className="bb-muted truncate text-[13px]">{a.outcome.message}</p>
            </div>
            <span className="bb-faint bb-num shrink-0 text-xs">{fmtTime(a.at)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function Overview() {
  const { ready, state, allocation, activity, attention } = useStore();
  const points = useMemo(() => progressPoints(activity), [activity]);

  if (!ready)
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading overview">
        <Skeleton className="h-8 w-48" />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-[104px]" />
          ))}
        </div>
        <Skeleton className="h-64" />
      </div>
    );

  if (!state || !allocation)
    return (
      <>
        <PageHeader
          title="Overview"
          description="Live numbers for the event held in this browser. Nothing is estimated: with no event, every number is zero."
          actions={
            <LinkBtn href="/lab/events/new" variant="primary">
              <Plus size={14} aria-hidden="true" /> Create event
            </LinkBtn>
          }
        />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Kpi
            icon={CalendarDays}
            label="Events"
            value={0}
            testId="kpi-events"
            sub="None created yet"
          />
          <Kpi
            icon={Users}
            label="Invited guests"
            value={0}
            testId="kpi-guests"
            sub="No guest list"
          />
          <Kpi
            icon={UserCheck}
            label="Confirmed attendees"
            value={0}
            testId="kpi-confirmed"
            sub="No replies"
          />
          <Kpi
            icon={Hourglass}
            label="Pending responses"
            value={0}
            testId="kpi-pending"
            sub="Nobody invited"
          />
          <Kpi
            icon={ListOrdered}
            label="Waitlisted guests"
            value={0}
            testId="kpi-waitlisted"
            sub="No waitlist"
          />
          <Kpi
            icon={Armchair}
            label="Available capacity"
            value={0}
            testId="kpi-available"
            sub="No venue yet"
          />
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <Panel
            className="lg:col-span-2"
            title="RSVP progress"
            description="Cumulative guest responses after each processed reply"
          >
            <EmptyState
              icon={Sparkles}
              title="Nothing to chart yet"
              action={
                <LinkBtn href="/lab/events/new" variant="primary">
                  <Plus size={14} aria-hidden="true" /> Create event
                </LinkBtn>
              }
            >
              Create an event from a workbook, then process replies in the RSVP inbox. The chart
              only ever shows replies that were actually processed.
            </EmptyState>
          </Panel>
          <Panel title="Capacity" bodyClassName="">
            <EmptyState icon={Armchair} title="No venue capacity">
              Capacity comes from the event workbook.
            </EmptyState>
          </Panel>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <Panel className="lg:col-span-2" title="Recent activity" bodyClassName="">
            <ActivityFeed items={[]} />
          </Panel>
          <Panel title="Needs attention" bodyClassName="">
            <EmptyState icon={CheckCheck} title="All clear">
              Unclear replies, unresolved party sizes, late replies and silent VIPs show up here.
            </EmptyState>
          </Panel>
        </div>
      </>
    );

  const count = (s: string) => state.guests.filter((g) => g.status === s).length;
  const confirmed = count("CONFIRMED");
  const pending = count("INVITED");
  const waitRows = allocation.rows.filter((r) => r.outcome === "WAITLISTED");
  const waitSeats = waitRows.reduce((n, r) => n + r.partySize, 0);
  const vipPending = state.guests.filter((g) => g.guest.vip && g.status === "INVITED").length;
  const plusOnes = allocation.rows
    .filter((r) => r.outcome === "ALLOCATED")
    .reduce(
      (n, r) =>
        n + Math.max(0, state.guests.find((g) => g.guest.guestId === r.guestId)?.plusOnes ?? 0),
      0,
    );

  return (
    <>
      <PageHeader
        title="Overview"
        description={`${state.config.eventName} (${state.config.eventId}) · source: ${state.source}`}
        actions={
          <>
            <LinkBtn href="/lab/inbox">
              <Mail size={14} aria-hidden="true" /> Open inbox
            </LinkBtn>
            <LinkBtn href="/lab/event" variant="primary">
              Event workspace
            </LinkBtn>
          </>
        }
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi
          icon={CalendarDays}
          label="Events in this browser"
          value={1}
          sub="Single-event demo storage"
        />
        <Kpi
          icon={Users}
          label="Invited guests"
          value={state.guests.length}
          sub={`${state.guests.filter((g) => g.guest.vip).length} VIP`}
        />
        <Kpi
          icon={UserCheck}
          label="Confirmed attendees"
          value={confirmed}
          tone="ok"
          testId="kpi-confirmed"
          sub={`${allocation.allocatedHeadcount} seat${allocation.allocatedHeadcount === 1 ? "" : "s"} allocated`}
        />
        <Kpi
          icon={Hourglass}
          label="Pending responses"
          value={pending}
          tone="pending"
          testId="kpi-pending"
          sub={vipPending ? `${vipPending} VIP silent` : "no VIP waiting"}
        />
        <Kpi
          icon={ListOrdered}
          label="Waitlisted guests"
          value={waitRows.length}
          tone="violet"
          testId="kpi-waitlisted"
          sub={`${plural(waitSeats, "seat")} of demand`}
        />
        <Kpi
          icon={Armchair}
          label="Available capacity"
          value={allocation.remainingCapacity}
          testId="kpi-available"
          sub={`of ${allocation.capacity} seats`}
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Panel
          className="lg:col-span-2"
          title="RSVP progress"
          description="Cumulative guest responses after each processed reply"
          actions={<Badge tone="accent">Simulation data</Badge>}
        >
          {points.length === 0 ? (
            <EmptyState icon={Sparkles} title="No replies processed yet">
              Send a simulated reply from the RSVP inbox and the chart fills in. It only shows
              replies that were actually processed in this browser.
            </EmptyState>
          ) : (
            <ProgressChart points={points} guests={state.guests.length} />
          )}
        </Panel>
        <Panel
          title="Capacity"
          description={state.closed ? "Final seating" : "Provisional seating"}
        >
          <CapacityBar
            allocated={allocation.allocatedHeadcount}
            capacity={allocation.capacity}
            waitlistedSeats={waitSeats}
            final={state.closed}
          />
          <ul className="mt-4 space-y-1.5" aria-label="Guests by status">
            {["CONFIRMED", "MAYBE", "CONDITIONAL", "UNCLEAR", "DECLINED", "OPTED_OUT", "INVITED"]
              .map((k) => [k, count(k)] as const)
              .filter(([, n]) => n > 0)
              .map(([k, n]) => (
                <li key={k} className="flex items-center justify-between">
                  <StatusBadge status={k} />
                  <span className="bb-num bb-muted">{n}</span>
                </li>
              ))}
          </ul>
          <dl className="bb-dl mt-4 grid grid-cols-2 gap-x-4 border-t pt-3 text-[13px]">
            <div>
              <dt>Plus-one seats</dt>
              <dd className="bb-num">{plusOnes}</dd>
            </div>
            <div>
              <dt>Needs attention</dt>
              <dd className="bb-num">{attention.length}</dd>
            </div>
          </dl>
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Panel
          className="lg:col-span-2"
          title="Recent activity"
          bodyClassName=""
          actions={
            <LinkBtn href="/lab/activity" variant="ghost" size="sm">
              View all
            </LinkBtn>
          }
        >
          <ActivityFeed items={activity} />
        </Panel>
        <Panel
          title="Needs attention"
          bodyClassName=""
          actions={
            <Badge tone={attention.length ? "pending" : "neutral"}>{attention.length} open</Badge>
          }
        >
          {attention.length === 0 ? (
            <EmptyState icon={CheckCheck} title="All clear">
              Unclear replies, unresolved party sizes, late replies and silent VIPs show up here.
            </EmptyState>
          ) : (
            <ul className="divide-y">
              {attention.slice(0, 5).map((a, i) => (
                <li key={i} className="px-4 py-3 text-[13px]">
                  <p className="font-medium">
                    {a.guest.guest.name}
                    {a.guest.guest.vip && (
                      <span className="ml-2">
                        <Badge tone="accent">VIP</Badge>
                      </span>
                    )}
                  </p>
                  <p className="bb-muted">{a.reason}</p>
                </li>
              ))}
              <li className="p-2">
                <LinkBtn href="/lab/inbox" variant="ghost" size="sm" className="w-full">
                  Review in the inbox
                </LinkBtn>
              </li>
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
