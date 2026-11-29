"use client";

import { useRouter } from "next/navigation";
import { CalendarDays, Plus } from "lucide-react";
import { useStore } from "../store";
import {
  Badge,
  DataTable,
  EmptyState,
  LinkBtn,
  PageHeader,
  Panel,
  Skeleton,
  fmtDateTime,
  type Column,
} from "../ui";
import type { EventState } from "@/lib/rsvp/types";

export function EventsListPage() {
  const { ready, state } = useStore();
  const router = useRouter();
  const rows: EventState[] = state ? [state] : [];
  const columns: Column<EventState>[] = [
    {
      key: "name",
      header: "Event",
      min: 220,
      sortValue: (e) => e.config.eventName,
      render: (e) => (
        <span>
          {e.config.eventName} <span className="bb-faint bb-mono ml-1">{e.config.eventId}</span>
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (e) => (
        <Badge tone={e.closed ? "neutral" : "ok"} dot>
          {e.closed ? "Closed" : "Active"}
        </Badge>
      ),
    },
    {
      key: "guests",
      header: "Guests",
      sortValue: (e) => e.guests.length,
      render: (e) => <span className="bb-num">{e.guests.length}</span>,
    },
    {
      key: "cap",
      header: "Capacity",
      sortValue: (e) => e.config.venueCapacity,
      render: (e) => <span className="bb-num">{e.config.venueCapacity}</span>,
    },
    {
      key: "end",
      header: "RSVP window ends",
      min: 150,
      render: (e) => <span className="bb-muted">{fmtDateTime(e.windowEndsAt)}</span>,
    },
  ];
  return (
    <>
      <PageHeader
        title="Events"
        description="The events held in this browser. An event is created from a workbook; this browser keeps one at a time."
        actions={
          <LinkBtn href="/lab/events/new" variant="primary">
            <Plus size={14} aria-hidden="true" /> Create event
          </LinkBtn>
        }
      />
      <Panel bodyClassName="" title="Events" id="events-list">
        {!ready ? (
          <div className="p-4" aria-busy="true">
            <Skeleton className="h-14" />
          </div>
        ) : (
          <DataTable
            caption="Events"
            rows={rows}
            columns={columns}
            rowKey={(e) => e.config.eventId}
            onSelect={() => router.push("/lab/event")}
            empty={
              <EmptyState
                icon={CalendarDays}
                title="No events yet"
                action={
                  <LinkBtn href="/lab/events/new" variant="primary">
                    <Plus size={14} aria-hidden="true" /> Create event
                  </LinkBtn>
                }
              >
                Create an event from a workbook to start inviting guests. Nothing exists until you
                do.
              </EmptyState>
            }
          />
        )}
      </Panel>
    </>
  );
}
