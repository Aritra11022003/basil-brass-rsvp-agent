"use client";

import { useRouter } from "next/navigation";
import { Crown, Eye, EyeOff, Users, X } from "lucide-react";
import { useMemo, useState } from "react";
import { messageKindLabel } from "@/lib/rsvp/engine";
import type { GuestState } from "@/lib/rsvp/types";
import { useStore } from "../store";
import { EventTabs, NoEvent } from "./event-workspace";
import {
  Badge,
  Btn,
  Chips,
  DataTable,
  EmptyState,
  PageHeader,
  Panel,
  SearchBox,
  SeatBadge,
  StatusBadge,
  fmtTime,
  type Column,
} from "../ui";

export function maskEmail(email: string) {
  const [u, d] = email.split("@");
  if (!d) return "hidden";
  return `${u.slice(0, 1)}${"•".repeat(Math.max(2, Math.min(6, u.length - 1)))}@${d}`;
}

type Filter = "ALL" | "CONFIRMED" | "PENDING" | "UNSURE" | "DECLINED" | "OPTED_OUT" | "VIP";

export function GuestsPage() {
  const { ready, state, allocation, setComposeGuest } = useStore();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");
  const [selected, setSelected] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);

  const matches = (g: GuestState, f: Filter) =>
    f === "ALL" ||
    (f === "CONFIRMED" && g.status === "CONFIRMED") ||
    (f === "PENDING" && g.status === "INVITED") ||
    (f === "UNSURE" && ["MAYBE", "CONDITIONAL", "UNCLEAR"].includes(g.status)) ||
    (f === "DECLINED" && g.status === "DECLINED") ||
    (f === "OPTED_OUT" && g.status === "OPTED_OUT") ||
    (f === "VIP" && g.guest.vip);

  const rows = useMemo(() => {
    if (!state) return [];
    const needle = q.trim().toLowerCase();
    return state.guests.filter(
      (g) =>
        matches(g, filter) &&
        (!needle ||
          g.guest.name.toLowerCase().includes(needle) ||
          g.guest.guestId.toLowerCase().includes(needle)),
    );
  }, [state, q, filter]);

  if (!ready || !state || !allocation) return <NoEvent title="Guests" />;
  const alloc = new Map(allocation.rows.map((r) => [r.guestId, r]));
  const count = (f: Filter) => state.guests.filter((g) => matches(g, f)).length;
  const sel = state.guests.find((g) => g.guest.guestId === selected) ?? null;
  const selRow = sel ? alloc.get(sel.guest.guestId) : undefined;
  const history = sel
    ? state.messages
        .filter((m) => m.guestId === sel.guest.guestId)
        .slice(-6)
        .reverse()
    : [];

  const columns: Column<GuestState>[] = [
    {
      key: "name",
      header: "Guest",
      min: 180,
      sortValue: (g) => g.guest.name,
      render: (g) => (
        <span>
          {g.guest.name} <span className="bb-faint bb-mono ml-1">{g.guest.guestId}</span>
        </span>
      ),
    },
    {
      key: "vip",
      header: "VIP",
      sortValue: (g) => (g.guest.vip ? 0 : 1),
      render: (g) =>
        g.guest.vip ? <Badge tone="accent">VIP</Badge> : <span className="bb-faint">–</span>,
    },
    {
      key: "status",
      header: "Status",
      min: 120,
      sortValue: (g) => g.status,
      render: (g) => <StatusBadge status={g.status} />,
    },
    {
      key: "party",
      header: "Party",
      sortValue: (g) => alloc.get(g.guest.guestId)?.partySize ?? 0,
      render: (g) => {
        const r = alloc.get(g.guest.guestId);
        const n = r && r.partySize > 0 ? r.partySize : g.status === "CONFIRMED" ? 1 : 0;
        return (
          <span className="bb-num">
            {n > 0 ? n : "–"}
            {g.plusOnes > 0 ? ` (+${g.plusOnes})` : ""}
          </span>
        );
      },
    },
    {
      key: "seat",
      header: "Seat",
      min: 110,
      sortValue: (g) => alloc.get(g.guest.guestId)?.outcome ?? "",
      render: (g) => {
        const r = alloc.get(g.guest.guestId);
        return r ? <SeatBadge outcome={r.outcome} /> : null;
      },
    },
    {
      key: "replies",
      header: "Replies",
      sortValue: (g) => g.replyCount,
      render: (g) => <span className="bb-num bb-muted">{g.replyCount}</span>,
    },
  ];

  return (
    <>
      <PageHeader
        title="Guests"
        description="Every invited guest with their status and seat outcome. Select a row for the full picture."
      />
      <EventTabs />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchBox label="guests" value={q} onChange={setQ} placeholder="Search name or guest id" />
        <Chips
          label="Filter guests"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "ALL", label: "All", count: count("ALL") },
            { value: "CONFIRMED", label: "Confirmed", count: count("CONFIRMED") },
            { value: "PENDING", label: "No reply", count: count("PENDING") },
            { value: "UNSURE", label: "Unsure", count: count("UNSURE") },
            { value: "DECLINED", label: "Declined", count: count("DECLINED") },
            { value: "OPTED_OUT", label: "Opted out", count: count("OPTED_OUT") },
            { value: "VIP", label: "VIP", count: count("VIP") },
          ]}
        />
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Panel bodyClassName="" title={`${rows.length} guest${rows.length === 1 ? "" : "s"}`}>
          <DataTable
            caption="Guest roster"
            rows={rows}
            columns={columns}
            rowKey={(g) => g.guest.guestId}
            selectedKey={selected}
            onSelect={(g) => {
              setSelected(g.guest.guestId);
              setReveal(false);
            }}
            pageSize={15}
            empty={
              <EmptyState icon={Users} title="No guests match">
                Clear the search or choose another filter.
              </EmptyState>
            }
          />
        </Panel>
        <Panel
          title={sel ? sel.guest.name : "Guest detail"}
          actions={
            sel && (
              <Btn
                size="sm"
                variant="ghost"
                aria-label="Close detail"
                onClick={() => setSelected(null)}
              >
                <X size={14} aria-hidden="true" />
              </Btn>
            )
          }
        >
          {!sel ? (
            <EmptyState icon={Crown} title="Select a guest">
              Their reply history, dietary needs and seat reasoning appear here.
            </EmptyState>
          ) : (
            <div className="space-y-4 text-[13px]" data-testid="guest-detail">
              <div className="flex flex-wrap gap-2">
                <StatusBadge status={sel.status} />
                {selRow && <SeatBadge outcome={selRow.outcome} />}
                {sel.guest.vip && <Badge tone="accent">VIP</Badge>}
                {sel.escalated && <Badge tone="warn">Escalated to host</Badge>}
                {sel.lateReply && <Badge tone="pending">Late reply</Badge>}
              </div>
              <dl className="bb-dl grid grid-cols-2 gap-x-3">
                <div className="col-span-2">
                  <dt>Address (hidden by default)</dt>
                  <dd className="flex items-center gap-2">
                    <span className="bb-mono break-all">
                      {reveal ? sel.guest.email : maskEmail(sel.guest.email)}
                    </span>
                    <Btn
                      size="sm"
                      variant="ghost"
                      aria-label={reveal ? "Hide address" : "Show address"}
                      onClick={() => setReveal((r) => !r)}
                    >
                      {reveal ? (
                        <EyeOff size={14} aria-hidden="true" />
                      ) : (
                        <Eye size={14} aria-hidden="true" />
                      )}
                    </Btn>
                  </dd>
                </div>
                <div>
                  <dt>Party size</dt>
                  <dd className="bb-num">
                    {selRow && selRow.partySize > 0 ? selRow.partySize : "–"}
                    {sel.plusOnes > 0 ? ` (+${sel.plusOnes})` : ""}
                  </dd>
                </div>
                <div>
                  <dt>Replies / reminders</dt>
                  <dd className="bb-num">
                    {sel.replyCount} / {sel.remindersSent}
                  </dd>
                </div>
              </dl>
              {selRow && (
                <div>
                  <p className="bb-faint text-xs">Why this seat outcome</p>
                  <p>{selRow.reason}</p>
                </div>
              )}
              {sel.dietary.length > 0 && (
                <div>
                  <p className="bb-faint text-xs">Dietary (with evidence)</p>
                  <ul className="mt-1 space-y-1">
                    {sel.dietary.map((d, i) => (
                      <li key={i}>
                        <span className="font-medium">{d.requirement}</span>{" "}
                        <span className="bb-faint">[{d.kind}]</span>
                        <span className="bb-muted block text-xs">“{d.evidence}”</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {sel.unverifiedNotes.length > 0 && (
                <p className="bb-muted">Unverified note: {sel.unverifiedNotes.join("; ")}</p>
              )}
              <div>
                <p className="bb-faint mb-1 text-xs">Recent messages</p>
                {history.length === 0 ? (
                  <p className="bb-muted">None.</p>
                ) : (
                  <ul className="space-y-2">
                    {history.map((m) => (
                      <li key={m.id} className="rounded-[3px] border p-2">
                        <p className="bb-faint flex items-center gap-2 text-xs">
                          <span>
                            {m.direction === "inbound" ? "Inbound" : "Outbound (simulated)"}
                          </span>
                          <span>{messageKindLabel(m.kind)}</span>
                          <span className="bb-num ml-auto">{fmtTime(m.at)}</span>
                        </p>
                        <p className="mt-1 line-clamp-3 break-words">{m.body}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {!state.closed && (
                <Btn
                  className="w-full"
                  onClick={() => {
                    setComposeGuest(sel.guest.guestId);
                    router.push("/lab/inbox");
                  }}
                >
                  Reply as this guest
                </Btn>
              )}
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
