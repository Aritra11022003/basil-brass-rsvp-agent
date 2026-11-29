"use client";

import { Download, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useStore } from "../store";
import { Badge, Btn, Callout, PageHeader, Panel } from "../ui";

interface Health {
  status: string;
  mode: string;
  commit: string | null;
  uptime_seconds: number;
  checks: Record<string, string>;
}

export function SettingsPage() {
  const { ready, state, reader, snapshot, reset, storageWarning, activity } = useStore();
  const [health, setHealth] = useState<Health | null>(null);
  const [healthErr, setHealthErr] = useState(false);
  const [loading, setLoading] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const check = useCallback(async () => {
    setLoading(true);
    setHealthErr(false);
    try {
      const res = await fetch("/api/v1/health", { cache: "no-store" });
      setHealth((await res.json()) as Health);
    } catch {
      setHealthErr(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    queueMicrotask(() => void check());
  }, [check]);

  const kb = snapshot ? Math.round(JSON.stringify(snapshot).length / 1024) : 0;
  function exportJson() {
    if (!snapshot) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(snapshot.state, null, 2)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `${snapshot.state.config.eventId}-event-state.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const row = (label: string, value: React.ReactNode) => (
    <div className="flex items-center justify-between gap-3 py-2.5 text-[13px]">
      <span className="bb-muted">{label}</span>
      <span className="text-right">{value}</span>
    </div>
  );

  return (
    <>
      <PageHeader
        title="Settings"
        description="What this console is, what is simulated, and the controls for the data it holds."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="What is simulated" bodyClassName="px-4 divide-y">
          {row("Email", <Badge tone="accent">Simulated: nothing is ever sent</Badge>)}
          {row("Persistence", <Badge>This browser only (demo storage)</Badge>)}
          {row("Database", <Badge>Not connected</Badge>)}
          {row("Authentication and workspaces", <Badge>Not built (no login)</Badge>)}
          {row("Scheduler", <Badge>Browser timer and simulated clock only</Badge>)}
          {row("Model usage and cost", <Badge>Not metered, so none is shown</Badge>)}
        </Panel>

        <Panel
          title="Service health"
          actions={
            <Btn size="sm" onClick={() => void check()} loading={loading}>
              <RefreshCw size={13} aria-hidden="true" /> Check again
            </Btn>
          }
          bodyClassName="px-4 divide-y"
        >
          {healthErr ? (
            <div className="py-3">
              <Callout tone="fail" role="alert">
                The health endpoint could not be reached.
              </Callout>
            </div>
          ) : !health ? (
            <p className="bb-muted py-3 text-[13px]">Checking…</p>
          ) : (
            <>
              {row(
                "Status",
                <Badge tone={health.status === "ok" ? "ok" : "fail"} dot>
                  {health.status}
                </Badge>,
              )}
              {row("Rules engine self-check", health.checks.engine)}
              {row(
                "Reply reader",
                health.checks.interpreter === "gemini-configured"
                  ? "Gemini (server-side key set)"
                  : "Deterministic fallback",
              )}
              {row(
                "Database",
                health.checks.database === "not_used" ? "Not used" : health.checks.database,
              )}
              {row("Release", health.commit ?? "local build")}
              {row("Uptime of this instance", `${health.uptime_seconds}s`)}
            </>
          )}
        </Panel>

        <Panel title="Reply reader">
          <p className="text-[13px]">
            {reader ? (
              <>
                Current reader:{" "}
                <strong>
                  {reader.provider === "gemini" ? "Gemini (server-side)" : "deterministic fallback"}
                </strong>
                . {reader.note}
              </>
            ) : (
              "Checking…"
            )}
          </p>
          <p className="bb-faint mt-2 text-xs">
            The reader only proposes a reading. Thresholds and seat decisions are applied by code,
            and no live model call has been verified.
          </p>
        </Panel>

        <Panel title="Event data in this browser">
          {!ready ? (
            <p className="bb-muted text-[13px]">Loading…</p>
          ) : !state ? (
            <p className="bb-muted text-[13px]">No event is stored.</p>
          ) : (
            <div className="space-y-3">
              <p className="text-[13px]">
                <strong>{state.config.eventName}</strong> ({state.config.eventId}): about {kb} KB,{" "}
                {state.messages.length} messages, {activity.length} activity records.
              </p>
              {storageWarning && (
                <Callout tone="warn" role="alert">
                  Storage is full or blocked: a reload will lose this event.
                </Callout>
              )}
              <div className="flex flex-wrap gap-2">
                <Btn onClick={exportJson}>
                  <Download size={14} aria-hidden="true" /> Export event state (JSON)
                </Btn>
                {!confirm ? (
                  <Btn variant="danger" onClick={() => setConfirm(true)}>
                    <Trash2 size={14} aria-hidden="true" /> Reset event
                  </Btn>
                ) : (
                  <>
                    <Btn
                      variant="danger"
                      onClick={async () => {
                        await reset();
                        setConfirm(false);
                      }}
                    >
                      Confirm: erase this event
                    </Btn>
                    <Btn variant="ghost" onClick={() => setConfirm(false)}>
                      Cancel
                    </Btn>
                  </>
                )}
              </div>
              <p className="bb-faint text-xs">
                Reset clears this event, its history, its activity and the simulated clock from this
                browser so you can import another workbook.
              </p>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
