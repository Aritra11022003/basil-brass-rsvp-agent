"use client";

import { useRouter, useSearchParams } from "next/navigation";
import {
  Activity as ActivityIcon,
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  ShieldAlert,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { THRESHOLDS } from "@/lib/rsvp/interpretation";
import { messageKindLabel } from "@/lib/rsvp/engine";
import type { ActivityRecord } from "@/lib/service/types";
import { useStore } from "../store";
import { Waterfall } from "../waterfall";
import { NoEvent } from "./event-workspace";
import { maskEmail } from "./guests";
import {
  Badge,
  Btn,
  Callout,
  Chips,
  EmptyState,
  PageHeader,
  Panel,
  SearchBox,
  StatusBadge,
  fmtDateTime,
  fmtTime,
  type Tone,
} from "../ui";

type AFilter = "ALL" | "REPLIES" | "FOLLOW" | "REJECTED" | "SYSTEM";

function toneOf(a: ActivityRecord): Tone {
  if (!a.outcome.ok) return "fail";
  return a.steps.some((s) => s.status === "warn") ? "pending" : "ok";
}
function verdict(a: ActivityRecord) {
  if (!a.outcome.ok)
    return { label: a.kind === "rejected_reply" ? "Rejected" : "Failed", tone: "fail" as Tone };
  if (a.steps.some((s) => s.status === "warn"))
    return { label: "Needs follow-up", tone: "pending" as Tone };
  return { label: "Succeeded", tone: "ok" as Tone };
}

function StepDetail({ a, step }: { a: ActivityRecord; step: string }) {
  const i = a.interpretation?.interpretation;
  const d = a.decision;
  const box = "rounded-lg border p-3 text-[13px]";
  if (step === "received" || step === "request")
    return a.message ? (
      <div className="space-y-3">
        <dl className="bb-dl grid grid-cols-2 gap-x-4">
          <div>
            <dt>Sender (masked)</dt>
            <dd className="bb-mono break-all">{maskEmail(a.message.from)}</dd>
          </div>
          <div>
            <dt>Length</dt>
            <dd>{a.message.body.length} characters</dd>
          </div>
        </dl>
        <div>
          <p className="bb-faint text-xs">Incoming message</p>
          <blockquote
            className={`${box} mt-1 break-words whitespace-pre-wrap`}
            style={{ background: "var(--bb-surface-2)" }}
          >
            {a.message.body || "(empty)"}
          </blockquote>
        </div>
      </div>
    ) : (
      <p className="bb-muted text-[13px]">
        A system operation started by the operator or the simulated clock. No guest message was
        involved.
      </p>
    );
  if (step === "sender")
    return (
      <div className="space-y-2 text-[13px]">
        <p>{a.steps.find((s) => s.id === "sender")?.detail}</p>
        <dl className="bb-dl grid grid-cols-2 gap-x-4">
          <div>
            <dt>Event</dt>
            <dd className="bb-mono">{a.eventId}</dd>
          </div>
          <div>
            <dt>Result code</dt>
            <dd className="bb-mono">{a.outcome.code}</dd>
          </div>
        </dl>
        <p className="bb-faint text-xs">
          A reply counts only if the sender matches an invited guest of this event. Anything else is
          recorded as rejected and changes nothing.
        </p>
      </div>
    );
  if (step === "interpretation")
    return !a.interpretation || !i ? (
      <p className="bb-muted text-[13px]">
        {a.steps.find((s) => s.id === "interpretation")?.detail}. No AI call was made.
      </p>
    ) : (
      <div className="space-y-3 text-[13px]">
        <div className="flex flex-wrap gap-2">
          <Badge tone={a.interpretation.provider === "gemini" ? "ok" : "neutral"}>
            Reader: {a.interpretation.provider === "gemini" ? "Gemini" : "deterministic fallback"}
          </Badge>
          {i.contradictory && <Badge tone="warn">Contradictory reply</Badge>}
          {a.interpretation.note && (
            <span className="bb-faint text-xs">{a.interpretation.note}</span>
          )}
        </div>
        <div className="bb-scroll overflow-x-auto">
          <table className="bb-table">
            <thead>
              <tr>
                <th>Field</th>
                <th>Reading</th>
                <th>Confidence</th>
                <th>Needed</th>
                <th>Evidence (quoted from the message)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Attendance</td>
                <td>{i.attendance.value}</td>
                <td className="bb-num">{i.attendance.confidence.toFixed(2)}</td>
                <td className="bb-num bb-faint">{THRESHOLDS.attendance}</td>
                <td className="bb-muted">“{i.attendance.evidence}”</td>
              </tr>
              <tr>
                <td>Plus-ones</td>
                <td>{i.plusOnes.count ?? (i.plusOnes.ambiguous ? "unclear" : "none stated")}</td>
                <td className="bb-num">{i.plusOnes.confidence.toFixed(2)}</td>
                <td className="bb-num bb-faint">{THRESHOLDS.plusOne}</td>
                <td className="bb-muted">
                  {i.plusOnes.evidence ? `“${i.plusOnes.evidence}”` : "–"}
                </td>
              </tr>
              <tr>
                <td>Opt-out</td>
                <td>{i.optOut.requested ? "requested" : "no"}</td>
                <td className="bb-num">{i.optOut.confidence.toFixed(2)}</td>
                <td className="bb-num bb-faint">{THRESHOLDS.optOut}</td>
                <td className="bb-muted">{i.optOut.evidence ? `“${i.optOut.evidence}”` : "–"}</td>
              </tr>
              {i.dietary.map((x, n) => (
                <tr key={n}>
                  <td>Dietary</td>
                  <td>
                    {x.requirement} <span className="bb-faint">[{x.kind}]</span>
                  </td>
                  <td className="bb-num">{x.confidence.toFixed(2)}</td>
                  <td className="bb-num bb-faint">{THRESHOLDS.dietary}</td>
                  <td className="bb-muted">“{x.evidence}”</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="bb-faint text-xs">
          The reader only proposes. Thresholds are applied in code, and evidence must be a verbatim
          quote or the reading is discarded.
        </p>
      </div>
    );
  if (step === "rules")
    return !d ? (
      <p className="bb-muted text-[13px]">
        No business rules were applied because the message was not accepted for interpretation.
      </p>
    ) : (
      <dl className="bb-dl grid grid-cols-2 gap-x-4 text-[13px]">
        <div>
          <dt>Attendance decision</dt>
          <dd>
            {d.attendance}
            {d.attendanceReasons.length ? `: ${d.attendanceReasons.join("; ")}` : ""}
          </dd>
        </div>
        <div>
          <dt>Plus-ones accepted</dt>
          <dd>{d.plusOnesAccepted ?? (d.plusOneAmbiguous ? "not accepted (unclear)" : "none")}</dd>
        </div>
        <div>
          <dt>Opt-out</dt>
          <dd>{d.optOut ? "Yes. No further emails." : "No"}</dd>
        </div>
        <div>
          <dt>Clarification</dt>
          <dd>
            {d.needsClarification
              ? `Needed for ${d.clarificationTopics.join(", ")} (one allowed)`
              : "Not needed"}
          </dd>
        </div>
        <div>
          <dt>Dietary accepted</dt>
          <dd>{d.dietaryAccepted.map((x) => x.requirement).join(", ") || "none"}</dd>
        </div>
        <div>
          <dt>Kept as unverified notes</dt>
          <dd>{d.dietaryUnverified.map((x) => x.requirement).join(", ") || "none"}</dd>
        </div>
      </dl>
    );
  if (step === "allocation")
    return (
      <dl className="bb-dl grid grid-cols-2 gap-x-4 text-[13px]">
        <div>
          <dt>Headcount before</dt>
          <dd className="bb-num">
            {a.headcountBefore} of {a.capacity}
          </dd>
        </div>
        <div>
          <dt>Headcount after</dt>
          <dd className="bb-num">
            {a.headcountAfter} of {a.capacity}
          </dd>
        </div>
        {a.after && (
          <div className="col-span-2">
            <dt>This guest</dt>
            <dd>
              {a.before?.seat ?? "n/a"}{" "}
              <ArrowRight size={12} className="mx-1 inline" aria-hidden="true" />{" "}
              {a.after.seat ?? "n/a"}
            </dd>
          </div>
        )}
        <p className="bb-faint col-span-2 text-xs">
          Seats are allocated by code only: VIPs first, then confirmation order, whole parties only,
          plus-ones take seats.
        </p>
      </dl>
    );
  if (step === "communication")
    return a.communications.length === 0 ? (
      <p className="bb-muted text-[13px]">No outbound message was needed.</p>
    ) : (
      <ul className="space-y-2 text-[13px]">
        {a.communications.map((c, n) => (
          <li key={n} className={box}>
            <p className="flex flex-wrap items-center gap-2">
              <Badge tone="accent">{messageKindLabel(c.kind)}</Badge>
              <span className="bb-faint bb-mono">{maskEmail(c.address)}</span>
              <Badge>Simulated, not sent</Badge>
            </p>
            <p className="mt-1">{c.subject}</p>
          </li>
        ))}
      </ul>
    );
  return (
    <div className="space-y-2 text-[13px]">
      {a.before && a.after && (
        <p className="flex flex-wrap items-center gap-2">
          <StatusBadge status={a.before.status} /> <ArrowRight size={14} aria-hidden="true" />{" "}
          <StatusBadge status={a.after.status} />
        </p>
      )}
      <p>{a.outcome.message}</p>
    </div>
  );
}

export function ActivityPage() {
  const { ready, state, activity, setComposeGuest } = useStore();
  const router = useRouter();
  const params = useSearchParams();
  const wanted = params.get("a");
  const [filter, setFilter] = useState<AFilter>("ALL");
  const [q, setQ] = useState("");
  const [stepSel, setStepSel] = useState<{ id: string; step: string } | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return [...activity]
      .reverse()
      .filter(
        (a) =>
          filter === "ALL" ||
          (filter === "REPLIES" && (a.kind === "reply" || a.kind === "rejected_reply")) ||
          (filter === "FOLLOW" && a.steps.some((s) => s.status === "warn")) ||
          (filter === "REJECTED" && (!a.outcome.ok || a.kind === "rejected_reply")) ||
          (filter === "SYSTEM" && !["reply", "rejected_reply"].includes(a.kind)),
      )
      .filter(
        (a) =>
          !needle ||
          a.title.toLowerCase().includes(needle) ||
          (a.message?.body ?? "").toLowerCase().includes(needle),
      );
  }, [activity, filter, q]);

  const current = activity.find((a) => a.id === wanted) ?? list[0] ?? null;
  const stepId =
    stepSel && current && stepSel.id === current.id
      ? stepSel.step
      : (current?.steps.find((s) => s.status === "error" || s.status === "warn")?.id ??
        "interpretation");
  useEffect(() => {
    if (wanted && detailRef.current && window.innerWidth < 1280)
      detailRef.current.scrollIntoView({ block: "start" });
  }, [wanted]);

  if (!ready || !state) return <NoEvent title="Live Activity" />;

  const count = (f: AFilter) =>
    activity.filter(
      (a) =>
        f === "ALL" ||
        (f === "REPLIES" && (a.kind === "reply" || a.kind === "rejected_reply")) ||
        (f === "FOLLOW" && a.steps.some((s) => s.status === "warn")) ||
        (f === "REJECTED" && (!a.outcome.ok || a.kind === "rejected_reply")) ||
        (f === "SYSTEM" && !["reply", "rejected_reply"].includes(a.kind)),
    ).length;
  const v = current ? verdict(current) : null;

  return (
    <>
      <PageHeader
        title="Live Activity"
        description="Every operation processed in this browser, with a step-by-step trace of how it was read, decided and applied."
        actions={<Badge tone="accent">Simulation · no production execution</Badge>}
      />
      <div className="grid items-start gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        <Panel title="Activity" bodyClassName="" id="activity-list">
          <div className="space-y-3 border-b p-3">
            <SearchBox label="activity" value={q} onChange={setQ} placeholder="Search activity" />
            <Chips
              label="Filter activity"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "ALL", label: "All", count: count("ALL") },
                { value: "REPLIES", label: "Replies", count: count("REPLIES") },
                { value: "FOLLOW", label: "Follow-up", count: count("FOLLOW") },
                { value: "REJECTED", label: "Rejected", count: count("REJECTED") },
                { value: "SYSTEM", label: "System", count: count("SYSTEM") },
              ]}
            />
          </div>
          {list.length === 0 ? (
            <EmptyState
              icon={ActivityIcon}
              title={activity.length ? "No activity matches" : "No activity yet"}
            >
              {activity.length
                ? "Change the filter."
                : "Process a reply or close the event and its trace will be listed here."}
            </EmptyState>
          ) : (
            <ul className="bb-scroll max-h-[640px] divide-y overflow-auto">
              {list.map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    aria-pressed={current?.id === a.id}
                    className="flex w-full items-start gap-3 px-4 py-3 text-left"
                    style={{
                      background: current?.id === a.id ? "rgba(214,168,91,.07)" : "transparent",
                      boxShadow:
                        current?.id === a.id ? "inset 2px 0 0 var(--bb-accent)" : undefined,
                      border: 0,
                      color: "inherit",
                      cursor: "pointer",
                      font: "inherit",
                    }}
                    onClick={() =>
                      router.replace(`/lab/activity?a=${encodeURIComponent(a.id)}`, {
                        scroll: false,
                      })
                    }
                  >
                    <span className="bb-dot mt-1.5" data-tone={toneOf(a)} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{a.title}</span>
                      <span className="bb-muted block truncate text-xs">
                        {a.message ? `“${a.message.body}”` : a.outcome.message}
                      </span>
                    </span>
                    <span className="bb-faint bb-num shrink-0 text-xs">{fmtTime(a.at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="bb-faint border-t px-4 py-2 text-xs">
            Retries do not occur in the simulation (nothing is delivered). Delivery retries belong
            to the production email design.
          </p>
        </Panel>

        <div ref={detailRef} className="min-w-0 scroll-mt-20 space-y-4">
          {!current || !v ? (
            <Panel bodyClassName="">
              <EmptyState icon={ActivityIcon} title="Select an activity">
                Its trace opens here without leaving the list.
              </EmptyState>
            </Panel>
          ) : (
            <>
              <Panel bodyClassName="" id="trace">
                <div className="flex flex-wrap items-start justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <h2 className="text-lg">{current.title}</h2>
                    <p className="bb-faint mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
                      <span className="bb-mono">{current.id.slice(0, 22)}</span>
                      <span>{fmtDateTime(current.at)}</span>
                      <span>Event {current.eventId}</span>
                      <span>{current.totalMs.toFixed(2)} ms</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Badge tone={v.tone} dot>
                      {v.label}
                    </Badge>
                    <Badge tone="accent">Environment: simulation</Badge>
                  </div>
                </div>
                <dl className="bb-dl grid grid-cols-2 gap-x-4 border-t px-4 pt-3 text-[13px] md:grid-cols-4">
                  <div>
                    <dt>Guest</dt>
                    <dd>
                      {current.guestName
                        ? `${current.guestName} (${current.guestId})`
                        : "Not identified"}
                    </dd>
                  </div>
                  <div>
                    <dt>Event</dt>
                    <dd className="bb-mono">{current.eventId}</dd>
                  </div>
                  <div>
                    <dt>Final state</dt>
                    <dd>{current.after ? <StatusBadge status={current.after.status} /> : "–"}</dd>
                  </div>
                  <div>
                    <dt>Headcount</dt>
                    <dd className="bb-num">
                      {current.headcountBefore} → {current.headcountAfter} of {current.capacity}
                    </dd>
                  </div>
                </dl>
                {!current.outcome.ok && (
                  <div className="px-4 pb-4">
                    <Callout tone="fail" role="alert">
                      <span className="flex items-center gap-2">
                        {current.kind === "rejected_reply" ? (
                          <Ban size={14} aria-hidden="true" />
                        ) : (
                          <ShieldAlert size={14} aria-hidden="true" />
                        )}
                        {current.outcome.message}
                      </span>
                    </Callout>
                  </div>
                )}
                {current.outcome.ok && current.steps.some((s) => s.status === "warn") && (
                  <div className="px-4 pb-4">
                    <Callout tone="warn">
                      <span className="flex items-center gap-2">
                        <AlertTriangle size={14} aria-hidden="true" /> This needs a human look. See
                        the highlighted step and the inbox queue.
                      </span>
                    </Callout>
                  </div>
                )}
              </Panel>

              <Panel title="Trace" bodyClassName="">
                <Waterfall
                  steps={current.steps}
                  totalMs={current.totalMs}
                  selected={stepId}
                  onSelect={(s) => setStepSel({ id: current.id, step: s })}
                />
              </Panel>

              <Panel
                title={current.steps.find((s) => s.id === stepId)?.label ?? "Step"}
                actions={
                  <Badge>
                    {current.steps.find((s) => s.id === stepId)?.durationMs.toFixed(2)} ms
                  </Badge>
                }
              >
                <StepDetail a={current} step={stepId} />
              </Panel>

              <div className="bb-panel flex flex-wrap items-center justify-between gap-3 p-3">
                <span className="flex items-center gap-2 text-[13px]">
                  <CheckCircle2
                    size={16}
                    style={{ color: v.tone === "ok" ? "var(--bb-ok)" : "var(--bb-faint)" }}
                    aria-hidden="true"
                  />
                  <span>
                    <strong>{v.label}.</strong>{" "}
                    <span className="bb-muted">{current.outcome.message}</span>
                  </span>
                </span>
                {current.guestId && !state.closed && (
                  <Btn
                    onClick={() => {
                      setComposeGuest(current.guestId as string);
                      router.push("/lab/inbox");
                    }}
                  >
                    Reply as this guest
                  </Btn>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
