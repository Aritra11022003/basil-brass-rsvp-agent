"use client";

import Link from "next/link";
import { CheckCheck, Inbox as InboxIcon, Mail, Send } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { messageKindLabel } from "@/lib/rsvp/engine";
import { MAX_MESSAGE_LENGTH } from "@/lib/rsvp/interpretation";
import { DEMO_EVENT, DEMO_REPLIES } from "@/lib/rsvp/demo-scenario";
import type { Message } from "@/lib/rsvp/types";
import type { ActivityRecord } from "@/lib/service/types";
import { useStore } from "../store";
import { EventTabs, NoEvent } from "./event-workspace";
import { maskEmail } from "./guests";
import {
  Badge,
  Btn,
  Callout,
  Chips,
  EmptyState,
  Field,
  PageHeader,
  Panel,
  SearchBox,
  fmtTime,
  type Tone,
} from "../ui";

const EXAMPLES = [
  "Yes, we'll be there!",
  "Sorry, can't make it",
  "Maybe, will let you know",
  "Please stop emailing me",
];

const KIND_TONE: Record<string, Tone> = {
  reply: "info",
  rejected_reply: "fail",
  invitation: "neutral",
  reminder: "pending",
  clarification: "pending",
  acknowledgement: "ok",
  waitlist: "violet",
  host_notification: "warn",
  final_headcount: "accent",
};

type MsgFilter = "ALL" | "IN" | "OUT" | "REJECTED";

export function InboxPage() {
  const { ready, state, attention, composeGuest, setComposeGuest, reply, busy, reader } =
    useStore();
  const [other, setOther] = useState("");
  const [body, setBody] = useState("");
  const [last, setLast] = useState<ActivityRecord | null>(null);
  const [filter, setFilter] = useState<MsgFilter>("ALL");
  const [q, setQ] = useState("");
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const messages = useMemo(() => {
    if (!state) return [] as Message[];
    const needle = q.trim().toLowerCase();
    return state.messages
      .filter(
        (m) =>
          filter === "ALL" ||
          (filter === "IN" && m.direction === "inbound" && m.kind !== "rejected_reply") ||
          (filter === "OUT" && m.direction === "outbound") ||
          (filter === "REJECTED" && m.kind === "rejected_reply"),
      )
      .filter(
        (m) =>
          !needle ||
          m.body.toLowerCase().includes(needle) ||
          m.subject.toLowerCase().includes(needle),
      )
      .slice(-60)
      .reverse();
  }, [state, filter, q]);

  if (!ready || !state) return <NoEvent title="RSVP Inbox" />;
  const isDemo =
    state.config.eventId === DEMO_EVENT.eventId && state.config.eventName === DEMO_EVENT.eventName;
  const sender = composeGuest || state.guests[0]?.guest.guestId || "";
  const count = (f: MsgFilter) =>
    state.messages.filter(
      (m) =>
        f === "ALL" ||
        (f === "IN" && m.direction === "inbound" && m.kind !== "rejected_reply") ||
        (f === "OUT" && m.direction === "outbound") ||
        (f === "REJECTED" && m.kind === "rejected_reply"),
    ).length;

  async function submit() {
    if (!state) return;
    const sent = body;
    const useOther = sender === "__other__";
    const guest = useOther ? null : state.guests.find((g) => g.guest.guestId === sender)?.guest;
    const r = await reply({
      from: useOther ? other : (guest?.email ?? ""),
      body,
      guestId: guest?.guestId,
    });
    setLast(r.activity);
    // Clear the box only if it still holds what was just sent (a new reply may already have been chosen).
    if (r.outcome.ok) setBody((current) => (current === sent ? "" : current));
  }

  return (
    <>
      <PageHeader
        title="RSVP Inbox"
        description="Type any guest reply. It is read, checked against the rules, and applied; the full trace is recorded under Live Activity."
      />
      <EventTabs />
      <div className="grid items-start gap-4 xl:grid-cols-5">
        <div className="space-y-4 xl:col-span-2">
          <Panel
            title="Simulated reply"
            id="inbox"
            actions={<Badge tone="accent">Simulation</Badge>}
          >
            {state.closed ? (
              <Callout tone="info">
                The event is closed, so replies are no longer accepted. See the final report.
              </Callout>
            ) : (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                <Field label="From" htmlFor="sender">
                  <select
                    id="sender"
                    className="bb-select"
                    value={sender}
                    onChange={(e) => setComposeGuest(e.target.value)}
                  >
                    {state.guests.map((g) => (
                      <option key={g.guest.guestId} value={g.guest.guestId}>
                        {g.guest.name} ({g.guest.guestId}){g.guest.vip ? " · VIP" : ""}
                      </option>
                    ))}
                    <option value="__other__">Another address (not on the guest list)…</option>
                  </select>
                </Field>
                {sender === "__other__" && (
                  <Field label="Sender address" htmlFor="other-address">
                    <input
                      id="other-address"
                      className="bb-input"
                      value={other}
                      onChange={(e) => setOther(e.target.value)}
                      placeholder="stranger@example.com"
                    />
                  </Field>
                )}
                <Field
                  label="Reply message"
                  htmlFor="reply-body"
                  hint={`${body.length}/${MAX_MESSAGE_LENGTH}`}
                >
                  <textarea
                    id="reply-body"
                    ref={bodyRef}
                    className="bb-textarea"
                    rows={4}
                    value={body}
                    maxLength={MAX_MESSAGE_LENGTH}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder="Type anything a guest might write, for example: “Count me in, bringing my wife, she is vegetarian.”"
                  />
                </Field>
                <div className="flex flex-wrap items-center gap-2">
                  <Btn type="submit" variant="primary" loading={busy}>
                    <Send size={14} aria-hidden="true" />{" "}
                    {busy ? "Interpreting…" : "Send simulated reply"}
                  </Btn>
                </div>
                <div>
                  <p className="bb-faint mb-1.5 text-xs">Examples only, you can type anything:</p>
                  <div className="flex flex-wrap gap-1.5">
                    {EXAMPLES.map((t) => (
                      <button key={t} type="button" className="bb-chip" onClick={() => setBody(t)}>
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
                {last?.interpretation && (
                  <p className="bb-faint text-xs" data-testid="provider-note">
                    Last reply read by:{" "}
                    <strong style={{ color: "var(--bb-muted)" }}>
                      {last.interpretation.provider === "gemini"
                        ? "Gemini"
                        : "deterministic fallback (not Gemini)"}
                    </strong>
                    {". "}
                    {last.interpretation.note ??
                      (reader && reader.provider !== "gemini"
                        ? "Gemini is not configured on this deployment, so the deterministic rule reader was used."
                        : "")}
                  </p>
                )}
              </form>
            )}
            {last && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[3px] border p-3 text-[13px]">
                <span className="min-w-0">
                  <span className="bb-faint block text-xs">Last result</span>
                  {last.outcome.message}
                </span>
                <Link
                  href={`/lab/activity?a=${encodeURIComponent(last.id)}`}
                  className="bb-btn"
                  data-size="sm"
                >
                  Inspect trace
                </Link>
              </div>
            )}
          </Panel>

          {isDemo && !state.closed && (
            <Panel
              title="Demo script"
              id="demo-script"
              description="Synthetic replies for the assignment demonstration. Choose one, then send it. The engine decides what happens."
              bodyClassName=""
              actions={<Badge tone="accent">Synthetic</Badge>}
            >
              <ol className="divide-y">
                {DEMO_REPLIES.map((r, i) => {
                  const g = state.guests.find((x) => x.guest.guestId === r.guestId);
                  const done = state.messages.some(
                    (m) =>
                      m.direction === "inbound" && m.guestId === r.guestId && m.body === r.text,
                  );
                  return (
                    <li
                      key={i}
                      className="flex items-start justify-between gap-3 px-4 py-2.5 text-[13px]"
                    >
                      <div className="min-w-0">
                        <p className="font-medium">
                          <span className="bb-faint bb-num mr-1.5">{i + 1}</span>
                          {g?.guest.name} <span className="bb-faint bb-mono">{r.guestId}</span>
                          {g?.guest.vip && (
                            <span className="ml-2">
                              <Badge tone="accent">VIP</Badge>
                            </span>
                          )}
                        </p>
                        <p className="bb-muted break-words">“{r.text}”</p>
                        <p className="bb-faint text-xs">Shows: {r.shows}</p>
                      </div>
                      {done ? (
                        <Badge tone="ok">Sent</Badge>
                      ) : (
                        <Btn
                          size="sm"
                          onClick={() => {
                            setComposeGuest(r.guestId);
                            setBody(r.text);
                            bodyRef.current?.focus();
                          }}
                          aria-label={`Use reply ${i + 1} from ${g?.guest.name}`}
                        >
                          Use
                        </Btn>
                      )}
                    </li>
                  );
                })}
              </ol>
              <p className="bb-faint border-t px-4 py-2 text-xs">
                Not in the script on purpose: G003 (a VIP who never replies), G008 (asked one
                question, never answers), G016, G017, G019 and G020.
              </p>
            </Panel>
          )}

          <Panel
            title="Needs attention"
            id="attention"
            bodyClassName=""
            actions={
              <Badge tone={attention.length ? "pending" : "neutral"}>{attention.length} open</Badge>
            }
          >
            {attention.length === 0 ? (
              <EmptyState icon={CheckCheck} title="Nothing needs attention right now">
                Unclear replies, unresolved party sizes, late replies and VIPs who have not replied
                will appear here.
              </EmptyState>
            ) : (
              <ul className="divide-y">
                {attention.slice(0, 40).map((a, i) => (
                  <li
                    key={i}
                    className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-[13px]"
                  >
                    <div className="min-w-0">
                      <p className="font-medium">
                        {a.guest.guest.name}{" "}
                        <span className="bb-faint bb-mono">{a.guest.guest.guestId}</span>
                        {a.guest.guest.vip && (
                          <span className="ml-2">
                            <Badge tone="accent">VIP</Badge>
                          </span>
                        )}
                      </p>
                      <p>{a.reason}</p>
                      <p className="bb-faint text-xs">{a.action}</p>
                      {a.guest.lastReplyBody && (
                        <p className="bb-muted mt-1 rounded bg-[var(--bb-surface-2)] px-2 py-1 text-xs break-words">
                          Last reply: “{a.guest.lastReplyBody.slice(0, 200)}”
                        </p>
                      )}
                    </div>
                    {!state.closed && (
                      <Btn
                        size="sm"
                        onClick={() => {
                          setComposeGuest(a.guest.guest.guestId);
                          bodyRef.current?.focus();
                        }}
                      >
                        Reply as this guest
                      </Btn>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <Panel
          className="xl:col-span-3"
          title="Messages"
          description="Simulated communication history, newest first. Nothing here was sent to anyone."
          bodyClassName=""
        >
          <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
            <SearchBox label="messages" value={q} onChange={setQ} placeholder="Search messages" />
            <Chips
              label="Filter messages"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "ALL", label: "All", count: count("ALL") },
                { value: "IN", label: "Inbound", count: count("IN") },
                { value: "OUT", label: "Outbound", count: count("OUT") },
                { value: "REJECTED", label: "Rejected", count: count("REJECTED") },
              ]}
            />
          </div>
          {messages.length === 0 ? (
            <EmptyState icon={InboxIcon} title="No messages match">
              Change the filter or send a reply.
            </EmptyState>
          ) : (
            <ol className="divide-y">
              {messages.map((m) => (
                <li key={m.id} className="px-4 py-3 text-[13px]">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge tone={KIND_TONE[m.kind] ?? "neutral"}>{messageKindLabel(m.kind)}</Badge>
                    <span className="bb-faint">
                      {m.direction === "inbound" ? "from" : "to"}{" "}
                      <span className="bb-mono">{maskEmail(m.address)}</span>
                    </span>
                    {m.provider && (
                      <span className="bb-faint">
                        read by {m.provider === "gemini" ? "Gemini" : "deterministic reader"}
                      </span>
                    )}
                    <span className="bb-faint bb-num ml-auto">{fmtTime(m.at)}</span>
                  </div>
                  <p className="mt-1.5 font-medium">{m.subject}</p>
                  <p className="bb-muted mt-0.5 line-clamp-3 break-words whitespace-pre-wrap">
                    {m.body}
                  </p>
                  {m.note && (
                    <p className="mt-1 text-xs" style={{ color: "var(--bb-warn)" }}>
                      {m.note}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
          <div className="bb-faint flex items-center gap-2 border-t px-4 py-2 text-xs">
            <Mail size={12} aria-hidden="true" /> {state.messages.length} message(s) in total.
            Showing the latest {messages.length}.
          </div>
        </Panel>
      </div>
    </>
  );
}
