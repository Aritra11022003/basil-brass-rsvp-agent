"use client";

import { Download, FileText } from "lucide-react";
import { guestsCsv, summaryCsv } from "@/lib/rsvp/report";
import { useStore } from "../store";
import { EventTabs, NoEvent } from "./event-workspace";
import {
  Badge,
  Btn,
  DataTable,
  EmptyState,
  Kpi,
  LinkBtn,
  PageHeader,
  Panel,
  type Column,
} from "../ui";
import { Armchair, ListOrdered, UserCheck, Users } from "lucide-react";
import type { FinalReport } from "@/lib/rsvp/types";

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

export function ReportsPage() {
  const { ready, state } = useStore();
  if (!ready || !state) return <NoEvent title="Reports" />;
  const report = state.report;
  if (!report)
    return (
      <>
        <PageHeader
          title="Reports"
          description="The final report is built once, when the event closes."
        />
        <EventTabs />
        <Panel bodyClassName="">
          <EmptyState
            icon={FileText}
            title="The event is still open"
            action={
              <LinkBtn href="/lab/event#controls" variant="primary">
                Go to closure controls
              </LinkBtn>
            }
          >
            There is no final report yet, and no provisional one is invented. It is created when the
            RSVP window passes or you close the event.
          </EmptyState>
        </Panel>
      </>
    );
  const unresolved: Column<FinalReport["unresolved"][number]>[] = [
    {
      key: "g",
      header: "Guest",
      min: 190,
      sortValue: (u) => u.name,
      render: (u) => (
        <span>
          {u.name} <span className="bb-faint bb-mono ml-1">{u.guestId}</span>
        </span>
      ),
    },
    {
      key: "r",
      header: "Reason",
      min: 360,
      render: (u) => <span className="bb-muted text-[13px]">{u.reason}</span>,
    },
  ];
  return (
    <>
      <PageHeader
        title="Final event report"
        description={`${report.eventName} (${report.eventId}) · closed`}
        actions={
          <>
            <Btn
              variant="primary"
              onClick={() =>
                download(`${report.eventId}-guests.csv`, guestsCsv(report), "text/csv")
              }
            >
              <Download size={14} aria-hidden="true" /> Download guest report (CSV)
            </Btn>
            <Btn
              onClick={() =>
                download(`${report.eventId}-summary.csv`, summaryCsv(report), "text/csv")
              }
            >
              <Download size={14} aria-hidden="true" /> Download summary (CSV)
            </Btn>
          </>
        }
      />
      <EventTabs />
      <div id="report" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi
          icon={UserCheck}
          label="Final allocated headcount"
          value={report.allocatedHeadcount}
          tone="ok"
          testId="final-headcount"
          sub={`${report.confirmedParties} confirmed parties`}
        />
        <Kpi
          icon={Armchair}
          label="Remaining capacity"
          value={report.remainingCapacity}
          sub={`of ${report.venueCapacity} seats`}
        />
        <Kpi
          icon={ListOrdered}
          label="Waitlisted parties"
          value={report.waitlistedParties.length}
          tone="violet"
        />
        <Kpi
          icon={Users}
          label="Unresolved cases"
          value={report.unresolved.length}
          tone="pending"
          sub="For the host to review"
        />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="bb-faint text-xs">By seat outcome:</span>
        {Object.entries(report.counts).map(([k, v]) => (
          <Badge
            key={k}
            tone={
              k === "ALLOCATED"
                ? "ok"
                : k === "WAITLISTED"
                  ? "violet"
                  : k === "UNRESOLVED"
                    ? "pending"
                    : k === "OPTED_OUT"
                      ? "fail"
                      : "neutral"
            }
          >
            {k.toLowerCase()}: {v}
          </Badge>
        ))}
      </div>

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <Panel
          title="Final headcount email to the host"
          description={`To ${report.finalEmail.to} · subject: ${report.finalEmail.subject}`}
          actions={<Badge tone="accent">Simulated, not sent</Badge>}
        >
          <pre
            data-testid="final-email"
            className="bb-mono bb-scroll max-h-80 overflow-auto rounded-[3px] border p-3 whitespace-pre-wrap"
            style={{ background: "var(--bb-bg)" }}
          >
            {report.finalEmail.body}
          </pre>
        </Panel>
        <div className="space-y-4">
          <Panel title="Dietary requirements counted in the headcount" bodyClassName="">
            {report.dietaryCounts.length === 0 ? (
              <p className="bb-muted p-4 text-[13px]">None stated.</p>
            ) : (
              <ul className="divide-y">
                {report.dietaryCounts.map((d) => (
                  <li key={d.requirement} className="flex justify-between px-4 py-2.5 text-[13px]">
                    <span>{d.requirement}</span>
                    <span className="bb-num font-medium">{d.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title={`Waitlisted parties (${report.waitlistedParties.length})`} bodyClassName="">
            {report.waitlistedParties.length === 0 ? (
              <p className="bb-muted p-4 text-[13px]">None.</p>
            ) : (
              <ul className="divide-y">
                {report.waitlistedParties.slice(0, 50).map((w) => (
                  <li key={w.guestId} className="px-4 py-2.5 text-[13px]">
                    <p className="font-medium">
                      {w.name} <span className="bb-faint bb-mono">{w.guestId}</span> · party of{" "}
                      {w.partySize}
                    </p>
                    <p className="bb-muted text-xs">{w.reason}</p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <Panel title={`Dietary summary (${report.dietarySummary.length})`} bodyClassName="">
          {report.dietarySummary.length === 0 ? (
            <p className="bb-muted p-4 text-[13px]">No dietary requirements were stated.</p>
          ) : (
            <ul className="divide-y">
              {report.dietarySummary.map((d, i) => (
                <li key={i} className="px-4 py-2.5 text-[13px]">
                  <p>
                    <span className="font-medium">{d.name}</span>{" "}
                    <span className="bb-faint bb-mono">{d.guestId}</span>: {d.requirement}{" "}
                    <span className="bb-faint">[{d.kind}]</span>
                    {d.allocated ? "" : " (not seated)"}
                  </p>
                  <p className="bb-muted text-xs">Evidence: “{d.evidence}”</p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title={`Unresolved cases (${report.unresolved.length})`} bodyClassName="">
          <DataTable
            caption="Unresolved cases"
            rows={report.unresolved}
            columns={unresolved}
            rowKey={(u) => u.guestId}
            pageSize={10}
            empty={<p className="bb-muted p-4 text-[13px]">None.</p>}
          />
        </Panel>
      </div>
    </>
  );
}
