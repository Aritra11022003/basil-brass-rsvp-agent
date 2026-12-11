"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarDays, Check, FileSpreadsheet, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useStore } from "../store";
import {
  Badge,
  Btn,
  Callout,
  EmptyState,
  Field,
  LinkBtn,
  PageHeader,
  Panel,
  Skeleton,
} from "../ui";
import type { EventConfig, GuestRecord, WorkbookIssue } from "@/lib/rsvp/types";

interface LiveResult {
  ok: boolean;
  message: string;
}

interface Validated {
  fileName: string;
  file: File;
  events: EventConfig[];
  guests: GuestRecord[];
  issues: WorkbookIssue[];
}

export function IssueList({ issues }: { issues: WorkbookIssue[] }) {
  if (issues.length === 0) return null;
  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");
  return (
    <div className="space-y-2 text-[13px]">
      {errors.length > 0 && (
        <Callout tone="fail" role="alert">
          <p className="font-medium">
            {errors.length} problem{errors.length === 1 ? "" : "s"} to fix before this workbook can
            be used:
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {errors.slice(0, 50).map((i, n) => (
              <li key={n}>
                <span className="font-medium">{i.sheet}</span>
                {i.row ? ` row ${i.row}` : ""}
                {i.column ? ` (${i.column})` : ""}: {i.message.replace(/^Row \d+:\s*/, "")}
              </li>
            ))}
            {errors.length > 50 && <li>…and {errors.length - 50} more.</li>}
          </ul>
        </Callout>
      )}
      {warnings.length > 0 && (
        <Callout tone="warn">
          <p className="font-medium">
            {warnings.length} warning{warnings.length === 1 ? "" : "s"} (the workbook can still be
            used):
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {warnings.slice(0, 20).map((i, n) => (
              <li key={n}>{i.message}</li>
            ))}
            {warnings.length > 20 && <li>…and {warnings.length - 20} more.</li>}
          </ul>
        </Callout>
      )}
    </div>
  );
}

export function CreateEventPage() {
  const { ready, state, activate, busy } = useStore();
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
  const [validated, setValidated] = useState<Validated | null>(null);
  const [eventIndex, setEventIndex] = useState(0);
  const [error, setError] = useState<{ message: string; issues: WorkbookIssue[] } | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Real invitations are possible only when the owner has switched on live uploads; the server says so on /api/v1/health.
  const [liveOn, setLiveOn] = useState(false);
  const [liveResult, setLiveResult] = useState<LiveResult | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/health")
      .then((r) => r.json())
      .then((j) => {
        if (!cancelled) setLiveOn(j?.live_uploads === true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  async function sendLiveInvitations(v: Validated, index: number): Promise<LiveResult> {
    try {
      const form = new FormData();
      form.append("file", v.file);
      form.append("event_index", String(index));
      const res = await fetch("/api/v1/live/upload", { method: "POST", body: form });
      const json = await res.json().catch(() => null);
      if (json?.success)
        return {
          ok: true,
          message: `Real invitations were emailed to ${json.data.invited} guest${json.data.invited === 1 ? "" : "s"} for ${json.data.event_id}. Replies are read from the mailbox and appear on the Live Events screen.`,
        };
      return {
        ok: false,
        message: `${json?.error?.message ?? `The request failed (status ${res.status}).`} No real email was sent for this upload.`,
      };
    } catch {
      return {
        ok: false,
        message:
          "The live send could not reach the server. Check Live Events before trying again: some invitations may already have gone out.",
      };
    }
  }

  async function upload(file: File | undefined) {
    setValidated(null);
    setError(null);
    if (!file) {
      setError({ message: "No file chosen. Choose an .xlsx workbook first.", issues: [] });
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/v1/workbook/parse", { method: "POST", body: form });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        setEventIndex(0);
        setValidated({
          fileName: file.name,
          file,
          events: json.data.events ?? [json.data.event],
          guests: json.data.guests,
          issues: json.data.issues,
        });
      } else {
        setError({
          message: json?.error?.message ?? `The upload failed (status ${res.status}).`,
          issues: json?.error?.details?.issues ?? [],
        });
      }
    } catch {
      setError({
        message: "The upload could not reach the server. Check your connection and try again.",
        issues: [],
      });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const chosen = validated
    ? validated.events[Math.min(eventIndex, validated.events.length - 1)]
    : null;
  const step = validated ? 3 : uploading ? 2 : 1;

  return (
    <>
      <PageHeader
        title="Create event"
        description="Events are created from an event workbook: upload it, check it, then activate it. The file is checked in memory and is not stored."
        actions={
          <LinkBtn href="/lab/events" variant="ghost">
            Back to events
          </LinkBtn>
        }
      />
      <ol className="mb-4 flex flex-wrap gap-2 text-[13px]" aria-label="Import steps">
        {["Upload workbook", "Validate", "Activate invitations"].map((l, i) => (
          <li key={l} className="flex items-center gap-2">
            <span
              className="grid size-5 place-items-center rounded-full text-[11px] font-semibold"
              style={
                i + 1 < step || (i + 1 === step && step === 3 && false)
                  ? { background: "var(--bb-ok)", color: "var(--bb-accent-ink)" }
                  : i + 1 === step
                    ? { background: "var(--bb-accent)", color: "var(--bb-accent-ink)" }
                    : { background: "var(--bb-surface-3)", color: "var(--bb-muted)" }
              }
            >
              {i + 1 < step ? <Check size={12} aria-hidden="true" /> : i + 1}
            </span>
            <span className={i + 1 === step ? "font-medium" : "bb-muted"}>{l}</span>
            {i < 2 && (
              <span className="bb-faint mx-1" aria-hidden="true">
                /
              </span>
            )}
          </li>
        ))}
      </ol>

      {liveResult && (
        <div className="mb-4 space-y-3" data-testid="live-result">
          <Callout tone={liveResult.ok ? "ok" : "fail"} role="status">
            {liveResult.message}
          </Callout>
          <LinkBtn href="/lab/event" variant="primary">
            Go to the event
          </LinkBtn>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="min-w-0 space-y-4 lg:col-span-3">
          <Panel title="Event workbook" id="upload">
            <div className="space-y-4">
              <div
                className="bb-drop p-5"
                data-active={dragging}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  void upload(e.dataTransfer.files?.[0]);
                }}
              >
                <div className="flex flex-wrap items-center gap-4">
                  <span
                    className="grid size-10 shrink-0 place-items-center rounded-[3px]"
                    style={{ background: "var(--bb-surface-3)", color: "var(--bb-accent)" }}
                  >
                    <FileSpreadsheet size={18} aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <label htmlFor="workbook-file" className="font-medium">
                      Workbook file
                    </label>
                    <p className="bb-muted text-[13px]">
                      An .xlsx file with a Guests sheet and an Event sheet. Drop it here or choose
                      it.
                    </p>
                    <input
                      id="workbook-file"
                      ref={fileRef}
                      type="file"
                      accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                      className="bb-muted mt-2 w-full min-w-0 text-[13px]"
                      onChange={(e) => void upload(e.target.files?.[0])}
                      disabled={uploading}
                    />
                  </div>
                  {uploading && (
                    <span className="bb-muted flex items-center gap-2 text-[13px]" role="status">
                      <Upload size={14} className="bb-spin" aria-hidden="true" /> Checking workbook…
                    </span>
                  )}
                </div>
              </div>
              <p className="bb-muted text-[13px]">
                No workbook handy? Download a synthetic sample in the official format:{" "}
                {[5, 50, 500].map((n, i) => (
                  <span key={n}>
                    {i > 0 && " · "}
                    <a
                      className="underline underline-offset-4"
                      style={{ color: "var(--bb-accent)" }}
                      href={`/api/v1/workbook/sample?guests=${n}`}
                      download
                    >
                      {n} guests
                    </a>
                  </span>
                ))}
                {" · "}
                <a
                  className="underline underline-offset-4"
                  style={{ color: "var(--bb-accent)" }}
                  href="/api/v1/workbook/sample?scenario=assignment-demo"
                  download
                >
                  assignment demo (20 guests, 3 VIPs, capacity 14)
                </a>
                .
              </p>
              {error && (
                <div className="space-y-2">
                  <Callout tone="fail" role="alert">
                    {error.message}
                  </Callout>
                  <p className="bb-muted text-[13px]" data-testid="nothing-sent">
                    No invitation or email was sent to any guest. Nothing is sent until the workbook
                    is valid: fix the problems listed here and upload it again.
                  </p>
                  <IssueList issues={error.issues.filter((i) => i.message !== error.message)} />
                </div>
              )}
              {validated && chosen && (
                <div
                  className="space-y-4 rounded-[4px] border p-4"
                  style={{ background: "var(--bb-surface-2)" }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium" role="status">
                      Workbook is valid: {validated.fileName}
                    </p>
                    <Badge tone="ok" dot>
                      Ready to activate
                    </Badge>
                  </div>
                  {validated.events.length > 1 && (
                    <Field
                      label={`This workbook lists ${validated.events.length} events. Which one should run? (Every guest is invited to it.)`}
                      htmlFor="event-choice"
                    >
                      <select
                        id="event-choice"
                        className="bb-select"
                        value={eventIndex}
                        onChange={(e) => setEventIndex(Number(e.target.value))}
                      >
                        {validated.events.slice(0, 600).map((ev, i) => (
                          <option key={`${ev.eventId}-${i}`} value={i}>
                            {ev.eventId}: {ev.eventName} (capacity {ev.venueCapacity})
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                  <dl className="bb-dl grid grid-cols-2 gap-x-4 text-[13px] sm:grid-cols-3">
                    <div>
                      <dt>Event</dt>
                      <dd>
                        {chosen.eventName} ({chosen.eventId})
                      </dd>
                    </div>
                    <div>
                      <dt>Venue capacity</dt>
                      <dd>{chosen.venueCapacity}</dd>
                    </div>
                    <div>
                      <dt>Guests</dt>
                      <dd>
                        {validated.guests.length} ({validated.guests.filter((g) => g.vip).length}{" "}
                        VIP)
                      </dd>
                    </div>
                    <div>
                      <dt>Host</dt>
                      <dd className="break-all">{chosen.hostEmail}</dd>
                    </div>
                    <div>
                      <dt>Reminder gap</dt>
                      <dd>{chosen.reminderGapMinutes} min</dd>
                    </div>
                    <div>
                      <dt>RSVP window</dt>
                      <dd>{chosen.rsvpWindowMinutes} min</dd>
                    </div>
                  </dl>
                  <IssueList issues={validated.issues} />
                  <div className="flex flex-wrap items-center gap-3">
                    <Btn
                      variant="primary"
                      loading={busy}
                      onClick={async () => {
                        await activate(
                          chosen,
                          validated.guests,
                          `Uploaded workbook: ${validated.fileName}`,
                        );
                        if (liveOn) {
                          const result = await sendLiveInvitations(validated, eventIndex);
                          setValidated(null);
                          setLiveResult(result);
                          return;
                        }
                        setValidated(null);
                        router.push("/lab/event");
                      }}
                    >
                      {liveOn
                        ? "Activate event and send REAL invitations"
                        : "Activate event and send simulated invitations"}
                    </Btn>
                    <span className="bb-faint text-xs">
                      {liveOn
                        ? "Live: real emails will be sent to every guest address in this file."
                        : "Simulated: no email is sent."}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </Panel>
        </div>

        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Panel title="Your events" bodyClassName="" id="events-list">
            {!ready ? (
              <div className="p-4">
                <Skeleton className="h-14" />
              </div>
            ) : state ? (
              <Link
                href="/lab/event"
                className="block px-4 py-3 no-underline hover:bg-[var(--bb-hover)]"
                data-testid="event-row"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{state.config.eventName}</p>
                    <p className="bb-faint bb-mono">{state.config.eventId}</p>
                  </div>
                  <Badge tone={state.closed ? "neutral" : "ok"} dot>
                    {state.closed ? "Closed" : "Active"}
                  </Badge>
                </div>
                <p className="bb-muted mt-2 text-[13px]">
                  {state.guests.length} guests · capacity {state.config.venueCapacity}
                </p>
              </Link>
            ) : (
              <EmptyState icon={CalendarDays} title="No events yet">
                Upload a workbook on the left to create the first one.
              </EmptyState>
            )}
            {state && (
              <div className="border-t p-2">
                <LinkBtn href="/lab/event" variant="ghost" size="sm" className="w-full">
                  Open the event workspace
                </LinkBtn>
              </div>
            )}
          </Panel>
          <Panel title="Workbook format">
            <div className="space-y-3 text-[13px]">
              <p className="bb-muted">
                <strong style={{ color: "var(--bb-text)" }}>Guests</strong> sheet: guest_id, name,
                email, vip
              </p>
              <p className="bb-muted">
                <strong style={{ color: "var(--bb-text)" }}>Event</strong> sheet: event_id,
                event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes
              </p>
              <p className="bb-faint">
                Up to 5,000 guests and 4 MB. A workbook may list several events; you choose which
                one runs.
              </p>
              <p className="bb-faint">
                This browser holds one event at a time. Importing another replaces it. A
                database-backed multi-event workspace is not built yet.
              </p>
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}
