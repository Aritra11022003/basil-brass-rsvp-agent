"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  activateEvent,
  closeEvent,
  currentAllocation,
  messageKindLabel,
  processReply,
  sendReminders,
} from "@/lib/rsvp/engine";
import { fallbackResult } from "@/lib/rsvp/fallback";
import { MAX_MESSAGE_LENGTH } from "@/lib/rsvp/interpretation";
import { guestsCsv, summaryCsv } from "@/lib/rsvp/report";
import {
  AttentionPanel,
  CapacityPanel,
  SectionNote,
  WorkflowNav,
  attentionItems,
  type WorkflowStep,
} from "./workspace-parts";
import type {
  ActionOutcome,
  EventConfig,
  EventState,
  GuestRecord,
  GuestState,
  InterpretationResult,
  WorkbookIssue,
} from "@/lib/rsvp/types";

const STORAGE_KEY = "bb-lab-state-v1";
const PAGE_SIZE = 25;

interface Persisted {
  state: EventState;
  clockOffsetMs: number;
}

interface Validated {
  fileName: string;
  events: EventConfig[];
  guests: GuestRecord[];
  issues: WorkbookIssue[];
}

function loadPersisted(): Persisted | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Persisted;
    if (p?.state?.version === 1 && Array.isArray(p.state.guests) && Array.isArray(p.state.messages))
      return p;
  } catch {
    /* ignore corrupt or unavailable storage */
  }
  return null;
}

async function interpretViaApi(message: string): Promise<InterpretationResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch("/api/v1/interpret", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message }),
      signal: controller.signal,
    });
    const json = await res.json();
    if (json?.success && json.data?.interpretation) return json.data as InterpretationResult;
    throw new Error(json?.error?.message ?? "unexpected response");
  } catch {
    // The page must stay usable when the service is down: use the in-browser rule reader, and say so.
    return fallbackResult(
      message,
      "The interpretation service was unreachable, so the in-browser rule reader was used.",
    );
  } finally {
    clearTimeout(timer);
  }
}

function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const STATUS_LABEL: Record<string, string> = {
  NOT_INVITED: "Not invited",
  INVITED: "Invited, no reply",
  CONFIRMED: "Confirmed",
  DECLINED: "Declined",
  MAYBE: "Maybe",
  CONDITIONAL: "Conditional",
  UNCLEAR: "Unclear",
  OPTED_OUT: "Opted out",
};
const STATUS_STYLE: Record<string, string> = {
  CONFIRMED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  DECLINED: "bg-slate-100 text-slate-700 border-slate-200",
  OPTED_OUT: "bg-rose-50 text-rose-800 border-rose-200",
  MAYBE: "bg-amber-50 text-amber-800 border-amber-200",
  CONDITIONAL: "bg-amber-50 text-amber-800 border-amber-200",
  UNCLEAR: "bg-amber-50 text-amber-800 border-amber-200",
  INVITED: "bg-blue-50 text-blue-800 border-blue-200",
  NOT_INVITED: "bg-slate-100 text-slate-700 border-slate-200",
};
const OUTCOME_STYLE: Record<string, string> = {
  ALLOCATED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  WAITLISTED: "bg-violet-50 text-violet-800 border-violet-200",
  DECLINED: "bg-slate-100 text-slate-700 border-slate-200",
  OPTED_OUT: "bg-rose-50 text-rose-800 border-rose-200",
  UNRESOLVED: "bg-amber-50 text-amber-800 border-amber-200",
};

function Pill({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${className}`}
    >
      {children}
    </span>
  );
}

function Card({
  title,
  children,
  id,
  aside,
}: {
  title: string;
  children: React.ReactNode;
  id?: string;
  aside?: React.ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id ?? title}-h`}
      className="bg-card rounded-xl border p-4 shadow-sm sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${id ?? title}-h`} className="font-heading text-lg font-semibold">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Banner({ outcome }: { outcome: ActionOutcome | null }) {
  if (!outcome) return null;
  return (
    <p
      role={outcome.ok ? "status" : "alert"}
      className={`rounded-lg border px-3 py-2 text-sm ${outcome.ok ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-rose-200 bg-rose-50 text-rose-900"}`}
    >
      {outcome.message}
    </p>
  );
}

function IssueList({ issues }: { issues: WorkbookIssue[] }) {
  if (issues.length === 0) return null;
  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");
  return (
    <div className="space-y-2 text-sm">
      {errors.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-900"
        >
          <p className="font-medium">
            {errors.length} problem{errors.length === 1 ? "" : "s"} to fix before this workbook can
            be used:
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {errors.slice(0, 50).map((i, n) => (
              <li key={n}>
                <span className="font-medium">{i.sheet}</span>
                {i.row ? ` row ${i.row}` : ""}
                {i.column ? ` (${i.column})` : ""}: {i.message}
              </li>
            ))}
            {errors.length > 50 && <li>…and {errors.length - 50} more.</li>}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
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
        </div>
      )}
    </div>
  );
}

export function LabApp() {
  const [state, setState] = useState<EventState | null>(() => loadPersisted()?.state ?? null);
  const [clockOffsetMs, setClockOffsetMs] = useState(() => loadPersisted()?.clockOffsetMs ?? 0);
  const [storageWarning, setStorageWarning] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [validated, setValidated] = useState<Validated | null>(null);
  const [eventIndex, setEventIndex] = useState(0);
  const [uploadError, setUploadError] = useState<{
    message: string;
    issues: WorkbookIssue[];
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [sender, setSender] = useState<string>("");
  const [otherAddress, setOtherAddress] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ActionOutcome | null>(null);
  const [lastProvider, setLastProvider] = useState<string | null>(null);
  const [providerNote, setProviderNote] = useState<string | null>(null);
  const [serviceInfo, setServiceInfo] = useState<{ provider: string; note: string } | null>(null);

  const [filter, setFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [historyGuest, setHistoryGuest] = useState("ALL");
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    fetch("/api/v1/interpret")
      .then((r) => r.json())
      .then((j) => j?.success && setServiceInfo(j.data))
      .catch(() => setServiceInfo(null));
  }, []);

  // The brief: the host gets the Final headcount email when the RSVP window closes, without anyone pressing a button.
  useEffect(() => {
    if (!state || state.closed) return;
    const check = () => {
      const at = Date.now() + clockOffsetMs;
      if (at >= state.windowEndsAt) {
        const r = closeEvent(state, at);
        setState(r.state);
        setOutcome({
          ok: true,
          code: "auto_closed",
          message: `The RSVP window closed, so the event was closed automatically and the Final headcount email was prepared for the host (simulated, not sent). ${r.outcome.message}`,
        });
      }
    };
    queueMicrotask(check);
    const id = setInterval(check, 1000);
    return () => clearInterval(id);
  }, [state, clockOffsetMs]);

  useEffect(() => {
    let failed = false;
    try {
      if (state)
        window.localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ state, clockOffsetMs } satisfies Persisted),
        );
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      failed = true;
    }
    queueMicrotask(() => setStorageWarning(failed));
  }, [state, clockOffsetMs]);

  const nowMs = useCallback(() => Date.now() + clockOffsetMs, [clockOffsetMs]);
  const allocation = useMemo(() => (state ? currentAllocation(state) : null), [state]);
  const allocById = useMemo(
    () => new Map(allocation?.rows.map((r) => [r.guestId, r]) ?? []),
    [allocation],
  );

  // ---- upload -------------------------------------------------------------------------------------------------------
  async function upload(file: File | undefined) {
    setValidated(null);
    setUploadError(null);
    setOutcome(null);
    if (!file) {
      setUploadError({ message: "No file chosen. Choose an .xlsx workbook first.", issues: [] });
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
          events: json.data.events ?? [json.data.event],
          guests: json.data.guests,
          issues: json.data.issues,
        });
      } else {
        setUploadError({
          message: json?.error?.message ?? `The upload failed (status ${res.status}).`,
          issues: json?.error?.details?.issues ?? [],
        });
      }
    } catch {
      setUploadError({
        message: "The upload could not reach the server. Check your connection and try again.",
        issues: [],
      });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function activate() {
    if (!validated) return;
    const chosen = validated.events[Math.min(eventIndex, validated.events.length - 1)];
    const s = activateEvent(
      chosen,
      validated.guests,
      Date.now(),
      `Uploaded workbook: ${validated.fileName}`,
    );
    setState(s);
    setClockOffsetMs(0);
    setValidated(null);
    setSender(s.guests[0]?.guest.guestId ?? "");
    setOutcome({
      ok: true,
      code: "activated",
      message: `Event activated. ${s.guests.length} simulated invitation(s) were written to the communication history. No email was sent.`,
    });
    setPage(0);
    setFilter("ALL");
  }

  // ---- replies ------------------------------------------------------------------------------------------------------
  async function submitReply() {
    if (!state) return;
    setBusy(true);
    setOutcome(null);
    try {
      const useOther = sender === "__other__";
      const guest = useOther ? null : state.guests.find((g) => g.guest.guestId === sender)?.guest;
      const result = await processReply(
        state,
        { from: useOther ? otherAddress : (guest?.email ?? ""), body, guestId: guest?.guestId },
        async (m) => {
          const r = await interpretViaApi(m);
          setLastProvider(r.provider);
          setProviderNote(r.note ?? null);
          return r;
        },
        nowMs(),
      );
      setState(result.state);
      setOutcome(result.outcome);
      if (result.outcome.ok) setBody("");
    } finally {
      setBusy(false);
    }
  }

  function remind() {
    if (!state) return;
    const r = sendReminders(state, nowMs());
    setState(r.state);
    setOutcome(r.outcome);
  }

  function advance(minutes: number) {
    setClockOffsetMs((o) => o + minutes * 60_000);
    setOutcome({
      ok: true,
      code: "time_advanced",
      message: `Simulated clock moved forward ${minutes} minute(s). Real time is unchanged.`,
    });
  }

  function jumpToWindowEnd() {
    if (!state) return;
    const delta = state.windowEndsAt + 60_000 - nowMs();
    if (delta > 0) setClockOffsetMs((o) => o + delta);
    setOutcome({
      ok: true,
      code: "time_advanced",
      message:
        "Simulated clock moved to just after the RSVP window. The window closes now, which closes the event.",
    });
  }

  function close() {
    if (!state) return;
    const r = closeEvent(state, nowMs());
    setState(r.state);
    setOutcome(r.outcome);
    setConfirmClose(false);
  }

  function reset() {
    setState(null);
    setValidated(null);
    setUploadError(null);
    setOutcome(null);
    setBody("");
    setLastProvider(null);
    setClockOffsetMs(0);
    setConfirmReset(false);
    setPage(0);
  }

  // ---- derived ------------------------------------------------------------------------------------------------------
  const filtered = useMemo(() => {
    if (!state) return [] as GuestState[];
    const q = search.trim().toLowerCase();
    return state.guests.filter((g) => {
      if (filter !== "ALL" && g.status !== filter) return false;
      if (!q) return true;
      return (
        g.guest.name.toLowerCase().includes(q) ||
        g.guest.email.toLowerCase().includes(q) ||
        g.guest.guestId.toLowerCase().includes(q)
      );
    });
  }, [state, filter, search]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  const statusCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const g of state?.guests ?? []) c[g.status] = (c[g.status] ?? 0) + 1;
    return c;
  }, [state]);

  const history = useMemo(() => {
    if (!state) return [];
    const list =
      historyGuest === "ALL"
        ? state.messages
        : state.messages.filter((m) => m.guestId === historyGuest);
    return list.slice(-150).reverse();
  }, [state, historyGuest]);

  const windowOpen = state ? nowMs() <= state.windowEndsAt : false;
  const report = state?.report ?? null;

  const attention = useMemo(() => (state ? attentionItems(state) : []), [state]);
  function replyAs(guestId: string) {
    setSender(guestId);
    document.getElementById("reply-body")?.focus();
  }
  const steps: WorkflowStep[] = [
    {
      id: state ? "overview" : "upload",
      label: "Import the workbook",
      hint: state
        ? `${state.guests.length} guests loaded and checked`
        : "Upload and validate the .xlsx",
      status: state ? "done" : "current",
    },
    {
      id: "roster",
      label: "Review guests and capacity",
      hint: "Roster, VIPs, plus-ones, dietary needs",
      status: state ? "done" : "locked",
    },
    {
      id: "history",
      label: "Invitations",
      hint: state ? "Simulated, nothing is sent" : "Activate to prepare them",
      status: state ? "done" : "locked",
    },
    {
      id: "inbox",
      label: "RSVP inbox",
      hint: "Type guest replies",
      status: !state ? "locked" : state.closed ? "done" : "current",
    },
    {
      id: "attention",
      label: "Needs attention",
      hint: state
        ? `${attention.length} open case${attention.length === 1 ? "" : "s"}`
        : "Unclear replies and VIPs",
      status: !state ? "locked" : attention.length > 0 && !state.closed ? "current" : "done",
    },
    {
      id: "capacity",
      label: "Capacity and waitlist",
      hint: "Seats, waitlist, dietary counts",
      status: state ? "done" : "locked",
    },
    {
      id: state?.closed ? "report" : "controls",
      label: "Close the event",
      hint: "Reminders, time, final headcount",
      status: !state ? "locked" : state.closed ? "done" : "todo",
    },
    {
      id: "report",
      label: "Final report and export",
      hint: "Host email and CSV",
      status: state?.closed ? "done" : "locked",
    },
  ];

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="font-heading text-2xl font-semibold sm:text-3xl">
            Basil &amp; Brass RSVP Evaluator
          </h1>
          <Link
            href="/dashboard"
            className="text-primary text-sm underline-offset-4 hover:underline"
          >
            Interface demo (dashboard)
          </Link>
        </div>
        <p className="text-muted-foreground text-sm">
          Upload an event workbook, simulate invitations, type any guest reply, and close the event
          for a final headcount report. No login.
        </p>
        <div className="flex flex-wrap gap-2 text-xs" aria-label="Demo status">
          <Pill className="border-blue-200 bg-blue-50 text-blue-800">
            Public demo · simulated email only · nothing is ever sent
          </Pill>
          <Pill className="border-slate-200 bg-slate-50 text-slate-700">
            Stored in this browser only (demo persistence, not Supabase)
          </Pill>
          <Pill
            className={
              serviceInfo?.provider === "gemini"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-amber-200 bg-amber-50 text-amber-800"
            }
          >
            Reply reader:{" "}
            {serviceInfo
              ? serviceInfo.provider === "gemini"
                ? "Gemini (server-side)"
                : "deterministic fallback (Gemini not configured)"
              : "checking…"}
          </Pill>
        </div>
        {storageWarning && (
          <p
            role="alert"
            className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
          >
            This browser would not save the event (storage is full or blocked). It still works, but
            a reload will lose it.
          </p>
        )}
      </header>

      <div className="mt-5 grid gap-6 lg:grid-cols-[230px_minmax(0,1fr)]">
        <WorkflowNav steps={steps} />
        <div className="min-w-0 space-y-5">
          <Banner outcome={outcome} />

          {!state && (
            <Card title="1. Upload the event workbook" id="upload">
              <div className="space-y-3">
                <p className="text-muted-foreground text-sm">
                  The workbook must be an <strong>.xlsx</strong> file with a <strong>Guests</strong>{" "}
                  sheet (guest_id, name, email, vip) and an <strong>Event</strong> sheet (event_id,
                  event_name, venue_capacity, host_email, reminder_gap_minutes,
                  rsvp_window_minutes). Any number of guests up to 5,000. The file is checked in
                  memory and is not stored.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="workbook-file" className="text-sm font-medium">
                    Workbook file
                  </label>
                  <input
                    id="workbook-file"
                    ref={fileRef}
                    type="file"
                    accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    className="max-w-full text-sm"
                    onChange={(e) => void upload(e.target.files?.[0])}
                    disabled={uploading}
                  />
                  {uploading && (
                    <span className="text-muted-foreground text-sm">Checking workbook…</span>
                  )}
                </div>
                <p className="text-sm">
                  No workbook handy? Download a synthetic sample in the official format:{" "}
                  {[5, 50, 500].map((n, i) => (
                    <span key={n}>
                      {i > 0 && " · "}
                      <a
                        className="text-primary underline underline-offset-4"
                        href={`/api/v1/workbook/sample?guests=${n}`}
                        download
                      >
                        {n} guests
                      </a>
                    </span>
                  ))}
                </p>
                {uploadError && (
                  <div className="space-y-2">
                    <p
                      role="alert"
                      className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900"
                    >
                      {uploadError.message}
                    </p>
                    <IssueList
                      issues={uploadError.issues.filter((i) => i.message !== uploadError.message)}
                    />
                  </div>
                )}
                {validated && (
                  <div className="bg-muted/30 space-y-3 rounded-lg border p-3">
                    <p className="text-sm font-medium">Workbook is valid: {validated.fileName}</p>
                    {validated.events.length > 1 && (
                      <div className="space-y-1">
                        <label htmlFor="event-choice" className="text-sm font-medium">
                          This workbook lists {validated.events.length} events. Which one should
                          run? (Every guest is invited to it.)
                        </label>
                        <select
                          id="event-choice"
                          value={eventIndex}
                          onChange={(e) => setEventIndex(Number(e.target.value))}
                          className="bg-background h-8 w-full max-w-xl rounded-lg border px-2 text-sm"
                        >
                          {validated.events.slice(0, 600).map((ev, i) => (
                            <option key={`${ev.eventId}-${i}`} value={i}>
                              {ev.eventId}: {ev.eventName} (capacity {ev.venueCapacity})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
                      <div>
                        <dt className="text-muted-foreground">Event</dt>
                        <dd>
                          {
                            validated.events[Math.min(eventIndex, validated.events.length - 1)]
                              .eventName
                          }{" "}
                          (
                          {
                            validated.events[Math.min(eventIndex, validated.events.length - 1)]
                              .eventId
                          }
                          )
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Venue capacity</dt>
                        <dd>
                          {
                            validated.events[Math.min(eventIndex, validated.events.length - 1)]
                              .venueCapacity
                          }
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Guests</dt>
                        <dd>
                          {validated.guests.length} ({validated.guests.filter((g) => g.vip).length}{" "}
                          VIP)
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Host</dt>
                        <dd>
                          {
                            validated.events[Math.min(eventIndex, validated.events.length - 1)]
                              .hostEmail
                          }
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Reminder gap</dt>
                        <dd>
                          {
                            validated.events[Math.min(eventIndex, validated.events.length - 1)]
                              .reminderGapMinutes
                          }{" "}
                          min
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">RSVP window</dt>
                        <dd>
                          {
                            validated.events[Math.min(eventIndex, validated.events.length - 1)]
                              .rsvpWindowMinutes
                          }{" "}
                          min
                        </dd>
                      </div>
                    </dl>
                    <IssueList issues={validated.issues} />
                    <Button className="hover:bg-primary" onClick={activate}>
                      Activate event and send simulated invitations
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          )}

          {state && allocation && (
            <>
              <Card
                title={`${state.config.eventName} (${state.config.eventId})`}
                id="overview"
                aside={
                  <div className="flex flex-wrap gap-2">
                    {state.closed ? (
                      <Pill className="border-slate-300 bg-slate-100 text-slate-800">Closed</Pill>
                    ) : (
                      <Pill className="border-emerald-200 bg-emerald-50 text-emerald-800">
                        Active
                      </Pill>
                    )}
                    <Pill className="border-slate-200 bg-slate-50 text-slate-700">
                      {windowOpen ? "RSVP window open" : "RSVP window closed"}
                    </Pill>
                  </div>
                }
              >
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <div>
                    <dt className="text-muted-foreground">Venue capacity</dt>
                    <dd className="text-xl font-semibold">{state.config.venueCapacity}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      {state.closed ? "Final headcount" : "Seats allocated now"}
                    </dt>
                    <dd className="text-xl font-semibold" data-testid="allocated-headcount">
                      {allocation.allocatedHeadcount}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Seats remaining</dt>
                    <dd className="text-xl font-semibold" data-testid="remaining-seats">
                      {allocation.remainingCapacity}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Guests</dt>
                    <dd className="text-xl font-semibold">{state.guests.length}</dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
                  {Object.entries(statusCounts).map(([k, v]) => (
                    <Pill key={k} className={STATUS_STYLE[k] ?? ""}>
                      {STATUS_LABEL[k] ?? k}: {v}
                    </Pill>
                  ))}
                </div>
                <p className="text-muted-foreground mt-2 text-xs">
                  {state.closed
                    ? "Final seating, frozen at closure."
                    : "Seat plan is provisional until the event is closed: later confirmations, declines and opt-outs can change it. Source: "}
                  {!state.closed && state.source}
                </p>
              </Card>

              {!state.closed && (
                <Card title="2. Simulated inbox: type any guest reply" id="inbox">
                  <form
                    className="space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submitReply();
                    }}
                  >
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label htmlFor="sender" className="text-sm font-medium">
                          From
                        </label>
                        <select
                          id="sender"
                          value={sender}
                          onChange={(e) => setSender(e.target.value)}
                          className="bg-background h-8 w-full rounded-lg border px-2 text-sm"
                        >
                          {state.guests.map((g) => (
                            <option key={g.guest.guestId} value={g.guest.guestId}>
                              {g.guest.name} ({g.guest.guestId}){g.guest.vip ? " · VIP" : ""}
                            </option>
                          ))}
                          <option value="__other__">
                            Another address (not on the guest list)…
                          </option>
                        </select>
                      </div>
                      {sender === "__other__" && (
                        <div className="space-y-1">
                          <label htmlFor="other-address" className="text-sm font-medium">
                            Sender address
                          </label>
                          <Input
                            id="other-address"
                            value={otherAddress}
                            onChange={(e) => setOtherAddress(e.target.value)}
                            placeholder="stranger@example.com"
                          />
                        </div>
                      )}
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="reply-body" className="text-sm font-medium">
                        Reply message
                      </label>
                      <textarea
                        id="reply-body"
                        value={body}
                        onChange={(e) => setBody(e.target.value)}
                        rows={4}
                        maxLength={MAX_MESSAGE_LENGTH}
                        placeholder="Type anything a guest might write, for example: “Count me in, bringing my wife, she is vegetarian.”"
                        className="bg-background w-full rounded-lg border px-2.5 py-2 text-sm"
                      />
                      <p className="text-muted-foreground text-xs">
                        {body.length}/{MAX_MESSAGE_LENGTH}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button className="hover:bg-primary" type="submit" disabled={busy}>
                        {busy ? "Interpreting…" : "Send simulated reply"}
                      </Button>
                      <span className="text-muted-foreground text-xs">
                        Examples only, you can type anything:
                      </span>
                      {[
                        "Yes, we'll be there!",
                        "Sorry, can't make it",
                        "Maybe, will let you know",
                        "Please stop emailing me",
                      ].map((t) => (
                        <button
                          key={t}
                          type="button"
                          className="hover:bg-muted rounded-full border px-2 py-0.5 text-xs"
                          onClick={() => setBody(t)}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                    {lastProvider && (
                      <p className="text-muted-foreground text-xs" data-testid="provider-note">
                        Last reply read by:{" "}
                        <strong>
                          {lastProvider === "gemini"
                            ? "Gemini"
                            : "deterministic fallback (not Gemini)"}
                        </strong>
                        {providerNote ? `. ${providerNote}` : ""}
                      </p>
                    )}
                  </form>
                </Card>
              )}

              {!state.closed && (
                <Card title="3. Reminders, time and closing" id="controls">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="outline" onClick={remind}>
                        Send due reminders (simulated)
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => advance(state.config.reminderGapMinutes)}
                      >
                        Advance clock {state.config.reminderGapMinutes} min (one reminder gap)
                      </Button>
                      <Button variant="outline" onClick={jumpToWindowEnd}>
                        Jump past the RSVP window (closes the event)
                      </Button>
                    </div>
                    <p className="text-muted-foreground text-xs">
                      Simulated clock offset: {Math.round(clockOffsetMs / 60000)} min. Reminders go
                      only to guests who have not replied, never to opted-out guests, at most 2
                      each, and none after the window closes.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {!confirmClose ? (
                        <Button className="hover:bg-primary" onClick={() => setConfirmClose(true)}>
                          Close early and build the final report
                        </Button>
                      ) : (
                        <>
                          <Button className="hover:bg-primary" onClick={close}>
                            Confirm: close the event now
                          </Button>
                          <Button variant="ghost" onClick={() => setConfirmClose(false)}>
                            Cancel
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </Card>
              )}

              <Card
                title="Needs attention"
                id="attention"
                aside={
                  <Pill
                    className={
                      attention.length > 0
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-slate-200 bg-slate-50 text-slate-700"
                    }
                  >
                    {attention.length} open
                  </Pill>
                }
              >
                <SectionNote>
                  Replies a person should look at. Built from the real event, not estimated.
                </SectionNote>
                <AttentionPanel items={attention} closed={state.closed} onReplyAs={replyAs} />
              </Card>

              <Card title="Capacity and waitlist" id="capacity">
                <CapacityPanel state={state} allocation={allocation} />
              </Card>

              {report && (
                <Card title="Final event report" id="report">
                  <div className="space-y-4 text-sm">
                    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div>
                        <dt className="text-muted-foreground">Event</dt>
                        <dd>
                          {report.eventName} ({report.eventId})
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Venue capacity</dt>
                        <dd>{report.venueCapacity}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Final allocated headcount</dt>
                        <dd className="text-xl font-semibold" data-testid="final-headcount">
                          {report.allocatedHeadcount}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Remaining capacity</dt>
                        <dd className="text-xl font-semibold">{report.remainingCapacity}</dd>
                      </div>
                    </dl>
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      {Object.entries(report.counts).map(([k, v]) => (
                        <Pill key={k} className={OUTCOME_STYLE[k] ?? ""}>
                          {k.toLowerCase()}: {v}
                        </Pill>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        className="hover:bg-primary"
                        onClick={() =>
                          download(`${report.eventId}-guests.csv`, guestsCsv(report), "text/csv")
                        }
                      >
                        Download guest report (CSV)
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() =>
                          download(`${report.eventId}-summary.csv`, summaryCsv(report), "text/csv")
                        }
                      >
                        Download summary (CSV)
                      </Button>
                    </div>
                    <div>
                      <h3 className="font-medium">
                        Waitlisted parties ({report.waitlistedParties.length})
                      </h3>
                      {report.waitlistedParties.length === 0 ? (
                        <p className="text-muted-foreground">None.</p>
                      ) : (
                        <ul className="list-disc pl-5">
                          {report.waitlistedParties.map((w) => (
                            <li key={w.guestId}>
                              {w.name} ({w.guestId}), party of {w.partySize}: {w.reason}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div>
                      <h3 className="font-medium">
                        Final headcount email to the host (simulated, not sent)
                      </h3>
                      <p className="text-muted-foreground text-xs">
                        To {report.finalEmail.to}, subject: {report.finalEmail.subject}
                      </p>
                      <pre
                        data-testid="final-email"
                        className="bg-muted/40 mt-1 max-h-72 overflow-auto rounded-lg border p-3 text-xs whitespace-pre-wrap"
                      >
                        {report.finalEmail.body}
                      </pre>
                    </div>
                    <div>
                      <h3 className="font-medium">Dietary requirements counted in the headcount</h3>
                      {report.dietaryCounts.length === 0 ? (
                        <p className="text-muted-foreground">None stated.</p>
                      ) : (
                        <ul className="list-disc pl-5">
                          {report.dietaryCounts.map((d) => (
                            <li key={d.requirement}>
                              {d.requirement}: {d.count}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div>
                      <h3 className="font-medium">
                        Dietary summary ({report.dietarySummary.length})
                      </h3>
                      {report.dietarySummary.length === 0 ? (
                        <p className="text-muted-foreground">
                          No dietary requirements were stated.
                        </p>
                      ) : (
                        <ul className="list-disc pl-5">
                          {report.dietarySummary.map((d, i) => (
                            <li key={i}>
                              {d.name} ({d.guestId}): {d.requirement} [{d.kind}]
                              {d.allocated ? "" : " (not seated)"}. Evidence: “{d.evidence}”
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div>
                      <h3 className="font-medium">Unresolved cases ({report.unresolved.length})</h3>
                      {report.unresolved.length === 0 ? (
                        <p className="text-muted-foreground">None.</p>
                      ) : (
                        <ul className="list-disc pl-5">
                          {report.unresolved.slice(0, 100).map((u, i) => (
                            <li key={i}>
                              {u.name} ({u.guestId}): {u.reason}
                            </li>
                          ))}
                          {report.unresolved.length > 100 && (
                            <li>…and {report.unresolved.length - 100} more (see the CSV).</li>
                          )}
                        </ul>
                      )}
                    </div>
                  </div>
                </Card>
              )}

              <Card title="Guest roster and seat plan" id="roster">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <label htmlFor="status-filter" className="text-sm">
                    Status
                  </label>
                  <select
                    id="status-filter"
                    value={filter}
                    onChange={(e) => {
                      setFilter(e.target.value);
                      setPage(0);
                    }}
                    className="bg-background h-8 rounded-lg border px-2 text-sm"
                  >
                    <option value="ALL">All</option>
                    {Object.entries(STATUS_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <label htmlFor="roster-search" className="sr-only">
                    Search guests
                  </label>
                  <Input
                    id="roster-search"
                    className="max-w-56"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(0);
                    }}
                    placeholder="Search name, email or id"
                  />
                  <span className="text-muted-foreground text-xs">{filtered.length} guest(s)</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-left text-sm">
                    <thead className="text-muted-foreground border-b text-xs uppercase">
                      <tr>
                        <th className="py-2 pr-3">Guest</th>
                        <th className="pr-3">VIP</th>
                        <th className="pr-3">Status</th>
                        <th className="pr-3">Party</th>
                        <th className="pr-3">Seat outcome</th>
                        <th>Why</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageRows.map((g) => {
                        const row = allocById.get(g.guest.guestId);
                        return (
                          <tr key={g.guest.guestId} className="border-b align-top last:border-0">
                            <td className="py-2 pr-3">
                              <div className="font-medium">{g.guest.name}</div>
                              <div className="text-muted-foreground text-xs">
                                {g.guest.guestId} · {g.guest.email}
                              </div>
                            </td>
                            <td className="pr-3">{g.guest.vip ? "VIP" : ""}</td>
                            <td className="pr-3">
                              <Pill className={STATUS_STYLE[g.status] ?? ""}>
                                {STATUS_LABEL[g.status]}
                              </Pill>
                              {g.escalated && (
                                <div className="mt-1 text-xs text-amber-800">escalated to host</div>
                              )}
                            </td>
                            <td className="pr-3">
                              {row && row.partySize > 0
                                ? row.partySize
                                : g.status === "CONFIRMED"
                                  ? 1
                                  : "–"}
                              {g.plusOnes > 0 ? ` (+${g.plusOnes})` : ""}
                            </td>
                            <td className="pr-3">
                              {row && (
                                <Pill className={OUTCOME_STYLE[row.outcome]}>
                                  {row.outcome.toLowerCase()}
                                </Pill>
                              )}
                            </td>
                            <td className="text-muted-foreground text-xs">
                              {row?.reason}
                              {g.dietary.length > 0 && (
                                <div>Dietary: {g.dietary.map((d) => d.requirement).join(", ")}</div>
                              )}
                              {g.unverifiedNotes.length > 0 && (
                                <div>Unverified note: {g.unverifiedNotes.join("; ")}</div>
                              )}
                              {g.lateReply && <div>Late reply recorded, not applied</div>}
                            </td>
                          </tr>
                        );
                      })}
                      {pageRows.length === 0 && (
                        <tr>
                          <td colSpan={6} className="text-muted-foreground py-4 text-center">
                            No guests match.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="mt-3 flex items-center gap-2 text-sm">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={safePage === 0}
                    onClick={() => setPage(safePage - 1)}
                  >
                    Previous
                  </Button>
                  <span>
                    Page {safePage + 1} of {pageCount}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={safePage >= pageCount - 1}
                    onClick={() => setPage(safePage + 1)}
                  >
                    Next
                  </Button>
                </div>
              </Card>

              <Card
                title="Communication history (simulated, newest first)"
                id="history"
                aside={
                  <div className="flex items-center gap-2 text-sm">
                    <label htmlFor="history-guest">Guest</label>
                    <select
                      id="history-guest"
                      value={historyGuest}
                      onChange={(e) => setHistoryGuest(e.target.value)}
                      className="bg-background h-8 max-w-48 rounded-lg border px-2 text-sm"
                    >
                      <option value="ALL">Everyone</option>
                      {state.guests.slice(0, 600).map((g) => (
                        <option key={g.guest.guestId} value={g.guest.guestId}>
                          {g.guest.name} ({g.guest.guestId})
                        </option>
                      ))}
                    </select>
                  </div>
                }
              >
                <p className="text-muted-foreground mb-2 text-xs">
                  {state.messages.length} message(s) in total. Showing the latest {history.length}.
                  Nothing here was sent to anyone.
                </p>
                <ol className="space-y-2">
                  {history.map((m) => (
                    <li
                      key={m.id}
                      className={`rounded-lg border p-2 text-sm ${m.direction === "inbound" ? "bg-blue-50/50" : "bg-card"}`}
                    >
                      <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                        <Pill className="border-slate-200 bg-slate-50 text-slate-700">
                          {m.direction === "inbound" ? "Inbound" : "Outbound (simulated)"}
                        </Pill>
                        <span className="text-foreground font-medium">
                          {messageKindLabel(m.kind)}
                        </span>
                        <span>
                          {m.direction === "inbound" ? "from" : "to"} {m.address}
                        </span>
                        <span>{new Date(m.at).toLocaleTimeString()}</span>
                        {m.provider && (
                          <span>
                            read by {m.provider === "gemini" ? "Gemini" : "deterministic fallback"}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-sm font-medium">{m.subject}</p>
                      <p className="mt-1 break-words whitespace-pre-wrap">{m.body}</p>
                      {m.note && <p className="mt-1 text-xs text-amber-800">{m.note}</p>}
                    </li>
                  ))}
                </ol>
              </Card>

              <Card title="Reset" id="reset">
                <p className="text-muted-foreground mb-2 text-sm">
                  Clears this event, its history and the simulated clock from this browser so you
                  can upload another workbook.
                </p>
                {!confirmReset ? (
                  <Button variant="outline" onClick={() => setConfirmReset(true)}>
                    Reset event
                  </Button>
                ) : (
                  <div className="flex gap-2">
                    <Button variant="destructive" onClick={reset}>
                      Confirm: erase this event
                    </Button>
                    <Button variant="ghost" onClick={() => setConfirmReset(false)}>
                      Cancel
                    </Button>
                  </div>
                )}
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
