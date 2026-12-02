"use client";

import { Bell, CircleCheck, Clock, ListOrdered, Radio, RefreshCw, Send, Users } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Badge,
  Btn,
  Callout,
  DataTable,
  EmptyState,
  Field,
  Kpi,
  PageHeader,
  Panel,
  Skeleton,
  StatusBadge,
  fmtDateTime,
  fmtTime,
  plural,
  type Column,
} from "../ui";

// The live events screen: the dashboard's window onto the persistent live-event backend. It reads two read-only server APIs (counts and statuses only: no
// names, addresses or message text) with a read-only access code that is kept in this browser tab (sessionStorage) and never stored on the server.

interface ListItem {
  event_id: string;
  name: string;
  status: "active" | "closed";
  activated_at: number;
  window_ends_at: number;
  closed_at: number | null;
  guests: number;
}
interface Summary {
  event: {
    event_id: string;
    name: string;
    status: "active" | "closed";
    capacity: number;
    reminder_gap_minutes: number;
    rsvp_window_minutes: number;
    activated_at: number;
    window_ends_at: number;
    closed_at: number | null;
    window_open: boolean;
  };
  guests: {
    total: number;
    vip: number;
    by_status: Record<string, number>;
    replied: number;
    awaiting_reply: number;
    allocated_headcount: number;
    remaining_capacity: number;
    waitlisted_parties: number;
    plus_ones_seated: number;
    silent_vips: number;
  };
  deliveries: {
    total: number;
    by_state: Record<string, number>;
    pending: number;
    by_kind: Record<string, Record<string, number>>;
    oldest_pending_age_seconds: number | null;
    failed: Array<{
      key: string;
      kind: string;
      guest_id: string | null;
      attempts: number;
      last_error: string | null;
    }>;
    failed_more: number;
  };
  reminders: {
    sent_total: number;
    guests_reminded: number;
    by_round: { "1": number; "2": number };
    last_sent_at: number | null;
  };
  closure: {
    closed: boolean;
    closed_at: number | null;
    final_headcount: number | null;
    escalations: number;
    final_headcount_delivery: string | null;
  };
  suppression: {
    addresses: number;
    guests_unreachable: number;
    host_unreachable: boolean;
    by_kind: Record<string, number>;
  };
  inbound: {
    total: number;
    applied: number;
    ignored_auto_replies: number;
    ignored_delivery_notices: number;
    held_for_review: number;
  };
}
interface Scheduler {
  last_tick_at: number | null;
  age_seconds: number | null;
  stale: boolean;
}
type Mail = { mode: "simulated" | "live"; degraded: boolean };
type Problem = { kind: "auth" | "not_configured" | "store" | "network" | "other"; text: string };

const STORAGE_KEY = "bb-live-access";
const REFRESH_MS = 15_000;
const STATUS_ORDER = [
  "CONFIRMED",
  "INVITED",
  "MAYBE",
  "CONDITIONAL",
  "UNCLEAR",
  "DECLINED",
  "OPTED_OUT",
];
const DELIVERY_LABEL: Record<string, string> = {
  queued: "Queued",
  sending: "Sending",
  sent: "Sent",
  simulated: "Simulated",
  failed: "Failed",
  suppressed: "Suppressed",
};
const SUPPRESSION_LABEL: Record<string, string> = {
  hard_bounce: "Hard bounce (permanent)",
  complaint: "Spam complaint (permanent)",
  provider_suppressed: "Suppressed by the email provider (permanent)",
  soft_bounce_limit: "Repeated soft bounces (72 hours)",
};
const KIND_LABEL: Record<string, string> = {
  invitation: "Invitation",
  reminder: "Reminder",
  clarification: "Clarification",
  acknowledgement: "Thank-you",
  waitlist: "Waitlist notice",
  host_notification: "Host escalation",
  final_headcount: "Final headcount",
};

function readStored(): string {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}
function writeStored(v: string) {
  try {
    if (v) window.sessionStorage.setItem(STORAGE_KEY, v);
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode: the code simply is not remembered */
  }
}

async function api<T>(
  path: string,
  code: string,
): Promise<{ ok: true; data: T } | { ok: false; problem: Problem }> {
  try {
    const res = await fetch(path, {
      headers: { authorization: `Bearer ${code}` },
      cache: "no-store",
    });
    const body = (await res.json().catch(() => null)) as {
      success?: boolean;
      data?: T;
      error?: { code?: string };
    } | null;
    if (res.ok && body?.success && body.data) return { ok: true, data: body.data };
    if (res.status === 401)
      return { ok: false, problem: { kind: "auth", text: "That access code was not accepted." } };
    if (body?.error?.code === "NOT_CONFIGURED")
      return {
        ok: false,
        problem: {
          kind: "not_configured",
          text: "Live events are not switched on for this server yet.",
        },
      };
    if (body?.error?.code === "STORE_UNAVAILABLE")
      return {
        ok: false,
        problem: {
          kind: "store",
          text: "The event store is not available right now. This page will retry automatically.",
        },
      };
    return {
      ok: false,
      problem: { kind: "other", text: "The server could not return live events." },
    };
  } catch {
    return {
      ok: false,
      problem: {
        kind: "network",
        text: "The server could not be reached. This page will retry automatically.",
      },
    };
  }
}

export function LivePage() {
  const [code, setCode] = useState("");
  const [draft, setDraft] = useState("");
  const [events, setEvents] = useState<ListItem[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [mail, setMail] = useState<Mail | null>(null);
  const [scheduler, setScheduler] = useState<Scheduler | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const selectedRef = useRef<string | null>(null);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  useEffect(() => {
    queueMicrotask(() => {
      const stored = readStored();
      if (stored) setCode(stored);
    });
  }, []);

  const refresh = useCallback(async (activeCode: string) => {
    if (!activeCode) return;
    setLoading(true);
    const list = await api<{ events: ListItem[]; email: Mail; scheduler?: Scheduler }>(
      "/api/v1/integrations/live/events",
      activeCode,
    );
    if (!list.ok) {
      setProblem(list.problem);
      if (list.problem.kind === "auth") {
        writeStored("");
        setCode("");
        setEvents(null);
        setSummary(null);
      }
      setLoading(false);
      return;
    }
    setProblem(null);
    setEvents(list.data.events);
    setMail(list.data.email);
    setScheduler(list.data.scheduler ?? null);
    const pick =
      selectedRef.current && list.data.events.some((e) => e.event_id === selectedRef.current)
        ? selectedRef.current
        : (list.data.events[0]?.event_id ?? null);
    setSelected(pick);
    if (pick) {
      const one = await api<{ summary: Summary }>(
        `/api/v1/integrations/live/events/${encodeURIComponent(pick)}`,
        activeCode,
      );
      if (one.ok) setSummary(one.data.summary);
      else setProblem(one.problem);
    } else setSummary(null);
    setUpdatedAt(Date.now());
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!code) return;
    queueMicrotask(() => void refresh(code));
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh(code);
    }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [code, refresh]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = draft.trim();
    if (!v) return;
    writeStored(v);
    setProblem(null);
    setCode(v);
    setDraft("");
  }
  function forget() {
    writeStored("");
    setCode("");
    setEvents(null);
    setSummary(null);
    setSelected(null);
    setProblem(null);
  }
  function choose(id: string) {
    setSelected(id);
    selectedRef.current = id;
    void refresh(code);
  }

  const columns: Column<ListItem>[] = [
    {
      key: "name",
      header: "Event",
      min: 200,
      sortValue: (r) => r.name,
      render: (r) => (
        <span>
          {r.name} <span className="bb-mono bb-faint">{r.event_id}</span>
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      min: 100,
      render: (r) => (
        <Badge tone={r.status === "closed" ? "neutral" : "ok"} dot>
          {r.status === "closed" ? "Closed" : "Active"}
        </Badge>
      ),
    },
    {
      key: "ends",
      header: "RSVP window ends",
      min: 150,
      sortValue: (r) => r.window_ends_at,
      render: (r) => fmtDateTime(r.window_ends_at),
    },
    {
      key: "guests",
      header: "Guests",
      min: 80,
      sortValue: (r) => r.guests,
      render: (r) => r.guests,
    },
  ];
  const note = (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {mail && (
        <Badge tone={mail.mode === "live" ? "ok" : "accent"} dot>
          {mail.mode === "live" ? "Live email" : "Simulated: nothing is delivered"}
        </Badge>
      )}
      {mail?.degraded && (
        <Badge tone="warn">Live sending was requested but is not configured</Badge>
      )}
      {scheduler && !scheduler.stale && scheduler.age_seconds !== null && (
        <span className="bb-faint text-xs" data-testid="live-scheduler">
          Scheduler last ran{" "}
          {scheduler.age_seconds < 90
            ? `${scheduler.age_seconds}s`
            : `${Math.round(scheduler.age_seconds / 60)} min`}{" "}
          ago
        </span>
      )}
      {updatedAt && <span className="bb-faint text-xs">Updated {fmtTime(updatedAt)}</span>}
    </div>
  );
  const schedulerWarning = scheduler?.stale ? (
    <div className="mb-4" data-testid="live-scheduler-stale">
      <Callout tone="warn" role="status">
        {scheduler.age_seconds === null
          ? "The scheduler has never called the tick endpoint. Reminders, closing and retries will not happen until it does."
          : `The scheduler last ran ${Math.round(scheduler.age_seconds / 60)} minutes ago. Reminders, closing and retries are paused until it runs again.`}
      </Callout>
    </div>
  ) : null;

  return (
    <>
      <PageHeader
        title="Live Events"
        description="Events whose guests are emailed for real, read from the persistent server-side store. Counts and statuses only: no names, addresses or message text appear here."
        actions={
          code ? (
            <>
              <Btn size="sm" onClick={() => void refresh(code)} loading={loading}>
                {!loading && <RefreshCw size={14} aria-hidden="true" />}
                Refresh
              </Btn>
              <Btn size="sm" variant="ghost" onClick={forget}>
                Forget access code
              </Btn>
            </>
          ) : undefined
        }
      />

      {!code && (
        <Panel title="Access code" description="Read-only. Kept in this browser tab only.">
          <form onSubmit={submit} className="flex max-w-md flex-col gap-3">
            <Field
              label="Access code"
              htmlFor="live-access"
              hint="Ask the person who runs the event for the read-only code. It cannot send, close or change anything."
            >
              <input
                id="live-access"
                className="bb-input"
                type="text"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                style={{ WebkitTextSecurity: "disc" } as React.CSSProperties}
              />
            </Field>
            <div>
              <Btn variant="primary" type="submit" disabled={!draft.trim()}>
                Show live events
              </Btn>
            </div>
          </form>
        </Panel>
      )}

      {problem && (
        <div className="mb-4">
          <Callout tone={problem.kind === "auth" ? "fail" : "warn"} role="alert">
            {problem.text}
          </Callout>
        </div>
      )}

      {code && !events && !problem && (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-24" />
          <Skeleton className="h-48" />
        </div>
      )}

      {code && events && (
        <>
          {note}
          {schedulerWarning}
          <Panel title={plural(events.length, "live event")} bodyClassName="">
            <DataTable
              rows={events}
              columns={columns}
              rowKey={(r) => r.event_id}
              selectedKey={selected}
              onSelect={(r) => choose(r.event_id)}
              caption="Live events"
              pageSize={8}
              defaultSort={{ key: "ends", dir: "desc" }}
              empty={
                <EmptyState icon={Radio} title="No live events yet">
                  An event appears here once its workbook has been uploaded through the operator
                  endpoint and its invitations queued.
                </EmptyState>
              }
            />
          </Panel>
        </>
      )}

      {summary && (
        <div className="mt-4 grid gap-4" data-testid="live-summary">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi
              icon={Users}
              label="Guests"
              value={summary.guests.total}
              sub={`${summary.guests.vip} VIP · ${summary.guests.replied} replied`}
              testId="live-guests"
            />
            <Kpi
              icon={CircleCheck}
              label="Confirmed headcount"
              value={summary.guests.allocated_headcount}
              sub={`of ${summary.event.capacity} seats · ${summary.guests.remaining_capacity} left`}
              tone="ok"
              testId="live-headcount"
            />
            <Kpi
              icon={Clock}
              label="Awaiting reply"
              value={summary.guests.awaiting_reply}
              sub={
                summary.guests.silent_vips
                  ? `${plural(summary.guests.silent_vips, "VIP")} silent`
                  : "No VIP is silent"
              }
              tone="pending"
              testId="live-awaiting"
            />
            <Kpi
              icon={ListOrdered}
              label="Waitlisted parties"
              value={summary.guests.waitlisted_parties}
              sub={`${summary.guests.plus_ones_seated} plus-ones seated`}
              tone="violet"
              testId="live-waitlisted"
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel
              title="RSVP breakdown"
              description={`${summary.event.name} · ${summary.event.event_id}`}
            >
              <ul className="divide-y" style={{ borderColor: "var(--bb-border)" }}>
                {STATUS_ORDER.map((s) => (
                  <li key={s} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                    <StatusBadge status={s} />
                    <span className="bb-num" data-testid={`live-status-${s}`}>
                      {summary.guests.by_status[s] ?? 0}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>

            <Panel
              title="Invitations and deliveries"
              description="One record per email, kept with its provider id"
            >
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="live-deliveries">
                {(["queued", "sending", "sent", "simulated", "failed", "suppressed"] as const).map(
                  (k) => (
                    <div key={k} className="text-[13px]">
                      <div className="bb-faint text-xs">
                        {DELIVERY_LABEL[k]}
                        {k === "simulated" ? " (not delivered)" : ""}
                      </div>
                      <div className="bb-num text-lg" data-testid={`live-delivery-${k}`}>
                        {summary.deliveries.by_state[k] ?? 0}
                      </div>
                    </div>
                  ),
                )}
              </div>
              <p className="bb-muted mt-3 text-[13px]">
                {summary.deliveries.pending === 0
                  ? "Nothing is waiting to be sent."
                  : `${plural(summary.deliveries.pending, "message")} waiting${summary.deliveries.oldest_pending_age_seconds !== null ? `, the oldest for ${Math.round(summary.deliveries.oldest_pending_age_seconds / 60)} min` : ""}.`}
              </p>
              <table className="bb-table mt-3">
                <caption className="bb-sr-only">Deliveries by kind and state</caption>
                <thead>
                  <tr>
                    <th scope="col">Message</th>
                    <th scope="col">Sent</th>
                    <th scope="col">Pending</th>
                    <th scope="col">Failed</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(summary.deliveries.by_kind).map(([kind, c]) => (
                    <tr key={kind}>
                      <td>{KIND_LABEL[kind] ?? kind}</td>
                      <td className="bb-num">{(c.sent ?? 0) + (c.simulated ?? 0)}</td>
                      <td className="bb-num">{(c.queued ?? 0) + (c.sending ?? 0)}</td>
                      <td className="bb-num">{c.failed ?? 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          </div>

          {summary.deliveries.failed.length > 0 && (
            <Panel
              title={`Failed deliveries (${summary.deliveries.failed.length + summary.deliveries.failed_more})`}
              description="A permanent error, or the retries ran out. Nothing was lost: the reply or event change is saved."
            >
              <ul
                className="divide-y"
                style={{ borderColor: "var(--bb-border)" }}
                data-testid="live-failed"
              >
                {summary.deliveries.failed.map((f) => (
                  <li key={f.key} className="py-2.5 text-[13px]">
                    <p className="font-medium">
                      {KIND_LABEL[f.kind] ?? f.kind}{" "}
                      <span className="bb-mono bb-faint">{f.guest_id ?? "host"}</span>
                      <span className="bb-faint font-normal">
                        {" "}
                        · {plural(f.attempts, "attempt")}
                      </span>
                    </p>
                    <p className="bb-muted break-words">
                      {f.last_error ?? "No error was recorded."}
                    </p>
                  </li>
                ))}
              </ul>
              {summary.deliveries.failed_more > 0 && (
                <p className="bb-muted mt-2 text-[13px]">
                  {plural(summary.deliveries.failed_more, "more failure")} not listed.
                </p>
              )}
            </Panel>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel
              title="Replies received"
              description="From the automation, before the RSVP rules run"
            >
              <dl className="grid grid-cols-2 gap-3 text-[13px]" data-testid="live-inbound">
                <div>
                  <dt className="bb-faint text-xs">Applied to the event</dt>
                  <dd className="bb-num text-lg" data-testid="live-inbound-applied">
                    {summary.inbound.applied}
                  </dd>
                </div>
                <div>
                  <dt className="bb-faint text-xs">Held for review</dt>
                  <dd className="bb-num text-lg" data-testid="live-inbound-held">
                    {summary.inbound.held_for_review}
                  </dd>
                </div>
                <div>
                  <dt className="bb-faint text-xs">Automatic replies ignored</dt>
                  <dd className="bb-num">{summary.inbound.ignored_auto_replies}</dd>
                </div>
                <div>
                  <dt className="bb-faint text-xs">Delivery notices ignored</dt>
                  <dd className="bb-num">{summary.inbound.ignored_delivery_notices}</dd>
                </div>
              </dl>
              <p className="bb-muted mt-3 text-[13px]">
                {summary.inbound.held_for_review > 0
                  ? "Held messages looked automatic from their wording only. Nothing was sent to the sender. The automation can resubmit one as a reply after a person has checked it."
                  : "Out-of-office replies and delivery notices are never read as RSVPs and never get a reply."}
              </p>
            </Panel>

            <Panel
              title="Bounces and complaints"
              description="Addresses that receive no further email"
            >
              <div className="flex flex-wrap items-center gap-2" data-testid="live-suppression">
                {summary.suppression.addresses === 0 ? (
                  <Badge tone="ok" dot>
                    No suppressed address
                  </Badge>
                ) : (
                  <>
                    <Badge tone="fail" dot>
                      {plural(summary.suppression.guests_unreachable, "guest")} unreachable
                    </Badge>
                    {summary.suppression.host_unreachable && (
                      <Badge tone="fail" dot>
                        Host unreachable
                      </Badge>
                    )}
                  </>
                )}
              </div>
              {summary.suppression.addresses > 0 && (
                <ul className="bb-muted mt-3 text-[13px]" data-testid="live-suppression-kinds">
                  {Object.entries(summary.suppression.by_kind).map(([k, n]) => (
                    <li key={k}>
                      {SUPPRESSION_LABEL[k] ?? k}: {n}
                    </li>
                  ))}
                </ul>
              )}
              <p className="bb-muted mt-3 text-[13px]">
                Hard bounces and complaints stop all mail to an address for good. Repeated soft
                bounces pause it for 72 hours; mail waits and is sent afterwards.
              </p>
            </Panel>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel
              title="Reminder activity"
              description={`Gap ${summary.event.reminder_gap_minutes} min, at most two per guest`}
            >
              <dl className="grid grid-cols-2 gap-3 text-[13px]" data-testid="live-reminders">
                <div>
                  <dt className="bb-faint text-xs">Reminders sent</dt>
                  <dd className="bb-num text-lg">{summary.reminders.sent_total}</dd>
                </div>
                <div>
                  <dt className="bb-faint text-xs">Guests reminded</dt>
                  <dd className="bb-num text-lg">{summary.reminders.guests_reminded}</dd>
                </div>
                <div>
                  <dt className="bb-faint text-xs">First reminder sent to</dt>
                  <dd className="bb-num">{plural(summary.reminders.by_round["1"], "guest")}</dd>
                </div>
                <div>
                  <dt className="bb-faint text-xs">Second reminder sent to</dt>
                  <dd className="bb-num">{plural(summary.reminders.by_round["2"], "guest")}</dd>
                </div>
              </dl>
              <p className="bb-muted mt-3 text-[13px]">
                {summary.reminders.last_sent_at
                  ? `Last reminder ${fmtDateTime(summary.reminders.last_sent_at)}.`
                  : "No reminder has been sent yet."}
              </p>
            </Panel>

            <Panel
              title="Closure"
              description={`${fmtDateTime(summary.event.activated_at)} to ${fmtDateTime(summary.event.window_ends_at)}`}
            >
              <div className="flex flex-wrap items-center gap-2" data-testid="live-closure">
                <Badge
                  tone={
                    summary.closure.closed
                      ? "neutral"
                      : summary.event.window_open
                        ? "ok"
                        : "pending"
                  }
                  dot
                >
                  {summary.closure.closed
                    ? "Closed"
                    : summary.event.window_open
                      ? "RSVP window open"
                      : "Window ended, not yet closed"}
                </Badge>
                {summary.closure.closed && summary.closure.closed_at && (
                  <span className="bb-muted text-[13px]">
                    at {fmtDateTime(summary.closure.closed_at)}
                  </span>
                )}
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-[13px]">
                <div>
                  <dt className="bb-faint text-xs">Final headcount</dt>
                  <dd className="bb-num text-lg">{summary.closure.final_headcount ?? "pending"}</dd>
                </div>
                <div>
                  <dt className="bb-faint text-xs">Host escalations</dt>
                  <dd className="bb-num text-lg">{summary.closure.escalations}</dd>
                </div>
              </dl>
              <p className="bb-muted mt-3 text-[13px]">
                {summary.closure.final_headcount_delivery
                  ? `Final headcount email: ${DELIVERY_LABEL[summary.closure.final_headcount_delivery] ?? summary.closure.final_headcount_delivery}.`
                  : "The final headcount email is sent when the event closes."}
              </p>
            </Panel>
          </div>
        </div>
      )}

      {code && events && events.length > 0 && !summary && !problem && (
        <div className="mt-4">
          <Skeleton className="h-40" />
        </div>
      )}

      <p className="bb-faint mt-6 flex items-center gap-1.5 text-xs">
        <Send size={12} aria-hidden="true" /> <Bell size={12} aria-hidden="true" />
        Refreshes every 15 seconds while this tab is visible.
      </p>
    </>
  );
}
