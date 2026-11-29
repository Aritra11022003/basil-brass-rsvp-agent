"use client";

import { ListOrdered } from "lucide-react";
import { useMemo, useState } from "react";
import type { AllocationRow } from "@/lib/rsvp/types";
import { CapacityBar } from "../charts";
import { useStore } from "../store";
import { EventTabs, NoEvent } from "./event-workspace";
import {
  Badge,
  Callout,
  Chips,
  DataTable,
  EmptyState,
  PageHeader,
  Panel,
  SeatBadge,
  type Column,
} from "../ui";

type WFilter = "PLACED" | "SEATED" | "WAITLISTED" | "OTHER";

export function WaitlistPage() {
  const { ready, state, allocation } = useStore();
  const [filter, setFilter] = useState<WFilter>("PLACED");
  const rows = useMemo(() => {
    if (!allocation) return [] as AllocationRow[];
    return allocation.rows.filter((r) =>
      filter === "PLACED"
        ? r.outcome === "ALLOCATED" || r.outcome === "WAITLISTED"
        : filter === "SEATED"
          ? r.outcome === "ALLOCATED"
          : filter === "WAITLISTED"
            ? r.outcome === "WAITLISTED"
            : r.outcome !== "ALLOCATED" && r.outcome !== "WAITLISTED",
    );
  }, [allocation, filter]);
  if (!ready || !state || !allocation) return <NoEvent title="Waitlist" />;

  const byId = new Map(state.guests.map((g) => [g.guest.guestId, g]));
  const waitRows = allocation.rows.filter((r) => r.outcome === "WAITLISTED");
  const waitSeats = waitRows.reduce((n, r) => n + r.partySize, 0);
  const count = (f: WFilter) =>
    allocation.rows.filter((r) =>
      f === "PLACED"
        ? r.outcome === "ALLOCATED" || r.outcome === "WAITLISTED"
        : f === "SEATED"
          ? r.outcome === "ALLOCATED"
          : f === "WAITLISTED"
            ? r.outcome === "WAITLISTED"
            : r.outcome !== "ALLOCATED" && r.outcome !== "WAITLISTED",
    ).length;

  const columns: Column<AllocationRow>[] = [
    {
      key: "order",
      header: "Order",
      sortValue: (r) => r.order ?? 9999,
      render: (r) => <span className="bb-num bb-muted">{r.order ?? "–"}</span>,
    },
    {
      key: "guest",
      header: "Guest",
      min: 170,
      sortValue: (r) => byId.get(r.guestId)?.guest.name ?? r.guestId,
      render: (r) => (
        <span>
          {byId.get(r.guestId)?.guest.name}{" "}
          <span className="bb-faint bb-mono ml-1">{r.guestId}</span>
        </span>
      ),
    },
    {
      key: "vip",
      header: "VIP",
      sortValue: (r) => (byId.get(r.guestId)?.guest.vip ? 0 : 1),
      render: (r) =>
        byId.get(r.guestId)?.guest.vip ? (
          <Badge tone="accent">VIP</Badge>
        ) : (
          <span className="bb-faint">–</span>
        ),
    },
    {
      key: "party",
      header: "Party",
      sortValue: (r) => r.partySize,
      render: (r) => <span className="bb-num">{r.partySize || "–"}</span>,
    },
    {
      key: "outcome",
      header: "Outcome",
      min: 110,
      sortValue: (r) => r.outcome,
      render: (r) => <SeatBadge outcome={r.outcome} />,
    },
    {
      key: "reason",
      header: "Why",
      min: 320,
      render: (r) => <span className="bb-muted text-[13px]">{r.reason}</span>,
    },
  ];

  return (
    <>
      <PageHeader
        title="Waitlist"
        description="Seat allocation in processing order. Whole parties only; a party that does not fit is waitlisted and the next one is tried."
      />
      <EventTabs />
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="space-y-4">
          <Panel title="Capacity" id="capacity">
            <CapacityBar
              allocated={allocation.allocatedHeadcount}
              capacity={allocation.capacity}
              waitlistedSeats={waitSeats}
              final={state.closed}
            />
          </Panel>
          <Panel title="How seats are decided">
            <ol className="bb-muted list-decimal space-y-1.5 pl-5 text-[13px]">
              <li>VIP parties are placed first.</li>
              <li>Then everyone else in the order they confirmed.</li>
              <li>A party is never split; plus-ones take seats.</li>
              <li>If a party does not fit, it is waitlisted and the next party is tried.</li>
              <li>The plan is recomputed from the event state and is final only after closure.</li>
            </ol>
          </Panel>
        </div>
        <Panel className="lg:col-span-2" title={`Waitlist (${waitRows.length})`} bodyClassName="">
          <div className="border-b p-3">
            <Chips
              label="Filter seat outcomes"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "PLACED", label: "Seated and waitlisted", count: count("PLACED") },
                { value: "SEATED", label: "Seated", count: count("SEATED") },
                { value: "WAITLISTED", label: "Waitlisted", count: count("WAITLISTED") },
                { value: "OTHER", label: "Not placed", count: count("OTHER") },
              ]}
            />
          </div>
          {waitRows.length === 0 && filter === "WAITLISTED" ? (
            <EmptyState icon={ListOrdered} title="Nobody is waitlisted">
              Everyone who confirmed fits within capacity.
            </EmptyState>
          ) : (
            <DataTable
              caption="Seat allocation"
              rows={rows}
              columns={columns}
              rowKey={(r) => r.guestId}
              pageSize={15}
              defaultSort={{ key: "order", dir: "asc" }}
              empty={
                <EmptyState icon={ListOrdered} title="Nothing here yet">
                  Guests appear once they confirm.
                </EmptyState>
              }
            />
          )}
        </Panel>
      </div>
      {!state.closed && waitRows.length > 0 && (
        <div className="mt-4">
          <Callout tone="info">
            This waitlist is provisional: a decline or opt-out can free seats and promote a
            waitlisted party.
          </Callout>
        </div>
      )}
    </>
  );
}
