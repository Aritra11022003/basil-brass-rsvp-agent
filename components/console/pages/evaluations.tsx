"use client";

import { FlaskConical, Play, Plus, Shield, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BUILT_IN_CASES } from "@/lib/eval/builtins";
import { MAX_EVAL_GUESTS, parseSteps, stepsToText } from "@/lib/eval/dsl";
import { GUEST_METRICS, compare, describeAssertion, runCase } from "@/lib/eval/runner";
import { MAX_CASES, loadEval, saveEval, type EvalData } from "@/lib/eval/storage";
import type {
  Assertion,
  BaselineMode,
  Comparison,
  Metric,
  Operator,
  RunResult,
  TestCase,
} from "@/lib/eval/types";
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
  SearchBox,
  Skeleton,
  fmtDateTime,
  type Column,
  type Tone,
} from "../ui";

const METRICS: Array<{ value: Metric; label: string }> = [
  { value: "allocated_headcount", label: "Allocated headcount" },
  { value: "remaining_capacity", label: "Remaining capacity" },
  { value: "confirmed_parties", label: "Confirmed parties" },
  { value: "waitlisted_parties", label: "Waitlisted parties" },
  { value: "declined_guests", label: "Declined guests" },
  { value: "opted_out_guests", label: "Opted-out guests" },
  { value: "escalations", label: "Escalations to the host" },
  { value: "rejected_replies", label: "Rejected replies" },
  { value: "reminders_total", label: "Reminders sent (total)" },
  { value: "guest_status", label: "Status of guest #" },
  { value: "guest_seat", label: "Seat outcome of guest #" },
  { value: "reminders_to_guest", label: "Reminders to guest #" },
  { value: "emails_to_guest", label: "Emails to guest #" },
];
const OPERATORS: Array<{ value: Operator; label: string }> = [
  { value: "equals", label: "equals" },
  { value: "not_equals", label: "does not equal" },
  { value: "at_most", label: "is at most" },
  { value: "at_least", label: "is at least" },
];

function compTone(c: Comparison): { label: string; tone: Tone } {
  switch (c.kind) {
    case "regressed":
      return { label: "Regressed", tone: "fail" };
    case "fixed":
      return { label: "Fixed", tone: "ok" };
    case "changed":
      return { label: "Value changed", tone: "pending" };
    case "unchanged":
      return { label: "Unchanged", tone: "neutral" };
    case "no_baseline":
      return { label: "No baseline yet", tone: "neutral" };
    default:
      return { label: "Not compared", tone: "neutral" };
  }
}

function CaseDrawer({ onClose, onSave }: { onClose: () => void; onSave: (tc: TestCase) => void }) {
  const [name, setName] = useState("");
  const [expected, setExpected] = useState("");
  const [guests, setGuests] = useState(6);
  const [capacity, setCapacity] = useState(4);
  const [vipEvery, setVipEvery] = useState(0);
  const [stepsText, setStepsText] = useState(
    "reply 1: Yes, party of 2\nreply 2: Sorry, can't make it",
  );
  const [metric, setMetric] = useState<Metric>("allocated_headcount");
  const [guest, setGuest] = useState(1);
  const [operator, setOperator] = useState<Operator>("equals");
  const [value, setValue] = useState("2");
  const [baseline, setBaseline] = useState<BaselineMode>("previous");
  const [tags, setTags] = useState("custom");
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      prev?.focus();
    };
  }, [onClose]);
  const guestLevel = GUEST_METRICS.includes(metric);

  function save() {
    if (!name.trim()) return setError("Give the case a name.");
    if (!expected.trim()) return setError("Describe the expected behaviour.");
    if (!Number.isInteger(guests) || guests < 1 || guests > MAX_EVAL_GUESTS)
      return setError(`Guests must be a whole number from 1 to ${MAX_EVAL_GUESTS}.`);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 5000)
      return setError("Capacity must be a whole number of at least 1.");
    const parsed = parseSteps(stepsText, guests);
    if (!parsed.ok) return setError(parsed.error);
    if (value.trim() === "") return setError("Enter the value to assert.");
    if (guestLevel && (!Number.isInteger(guest) || guest < 1 || guest > guests))
      return setError(`Guest number must be from 1 to ${guests}.`);
    const numeric = !["guest_status", "guest_seat"].includes(metric);
    if (numeric && Number.isNaN(Number(value))) return setError("This metric needs a number.");
    const assertion: Assertion = {
      metric,
      guest: guestLevel ? guest : undefined,
      operator,
      value: numeric ? Number(value) : value.trim(),
    };
    onSave({
      id: `case-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      name: name.trim().slice(0, 120),
      expected: expected.trim().slice(0, 600),
      scenario: { guests, capacity, vipEvery, steps: parsed.steps },
      assertion,
      baseline,
      tags: tags
        .split(",")
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 8),
      builtIn: false,
      createdAt: Date.now(),
    });
  }

  return (
    <div
      className="fixed inset-0 z-40"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-title"
    >
      <button
        type="button"
        className="absolute inset-0"
        style={{ background: "var(--bb-overlay)", border: 0 }}
        aria-label="Close without saving"
        onClick={onClose}
      />
      <div
        className="absolute inset-y-0 right-0 flex w-full max-w-[480px] flex-col border-l"
        style={{ background: "var(--bb-surface)" }}
      >
        <div className="flex items-center justify-between border-b px-5 py-4">
          <h2 id="drawer-title" className="text-base">
            New test case
          </h2>
          <Btn variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </Btn>
        </div>
        <form
          className="bb-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Field label="Case name" htmlFor="c-name">
            <input
              id="c-name"
              ref={first}
              className="bb-input"
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. A party of 4 is seated together"
            />
          </Field>
          <Field label="Expected behaviour" htmlFor="c-expected">
            <textarea
              id="c-expected"
              className="bb-textarea"
              rows={3}
              value={expected}
              maxLength={600}
              onChange={(e) => setExpected(e.target.value)}
              placeholder="In plain words, what should the RSVP agent do?"
            />
          </Field>
          <fieldset className="space-y-3 rounded-[3px] border p-3">
            <legend className="bb-label px-1">Scenario</legend>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Guests" htmlFor="c-guests">
                <input
                  id="c-guests"
                  type="number"
                  min={1}
                  max={MAX_EVAL_GUESTS}
                  className="bb-input"
                  value={guests}
                  onChange={(e) => setGuests(Number(e.target.value))}
                />
              </Field>
              <Field label="Capacity" htmlFor="c-cap">
                <input
                  id="c-cap"
                  type="number"
                  min={1}
                  className="bb-input"
                  value={capacity}
                  onChange={(e) => setCapacity(Number(e.target.value))}
                />
              </Field>
              <Field label="VIP every Nth" htmlFor="c-vip">
                <input
                  id="c-vip"
                  type="number"
                  min={0}
                  className="bb-input"
                  value={vipEvery}
                  onChange={(e) => setVipEvery(Number(e.target.value))}
                />
              </Field>
            </div>
            <Field
              label="Steps"
              htmlFor="c-steps"
              hint={
                'One per line: "reply 3: Yes, party of 4", "stranger a@b.co: yes", "remind +30", "close".'
              }
            >
              <textarea
                id="c-steps"
                className="bb-textarea bb-mono"
                rows={5}
                value={stepsText}
                onChange={(e) => setStepsText(e.target.value)}
                spellCheck={false}
              />
            </Field>
          </fieldset>
          <fieldset className="space-y-3 rounded-[3px] border p-3">
            <legend className="bb-label px-1">Assertion</legend>
            <Field label="Measure" htmlFor="c-metric">
              <select
                id="c-metric"
                className="bb-select"
                value={metric}
                onChange={(e) => setMetric(e.target.value as Metric)}
              >
                {METRICS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </Field>
            {guestLevel && (
              <Field label="Guest number" htmlFor="c-guest">
                <input
                  id="c-guest"
                  type="number"
                  min={1}
                  className="bb-input"
                  value={guest}
                  onChange={(e) => setGuest(Number(e.target.value))}
                />
              </Field>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Field label="Operator" htmlFor="c-op">
                <select
                  id="c-op"
                  className="bb-select"
                  value={operator}
                  onChange={(e) => setOperator(e.target.value as Operator)}
                >
                  {OPERATORS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Value" htmlFor="c-value">
                <input
                  id="c-value"
                  className="bb-input"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder={
                    ["guest_status", "guest_seat"].includes(metric) ? "e.g. WAITLISTED" : "e.g. 4"
                  }
                />
              </Field>
            </div>
          </fieldset>
          <Field label="Baseline" htmlFor="c-base" hint="What each new result is compared with.">
            <select
              id="c-base"
              className="bb-select"
              value={baseline}
              onChange={(e) => setBaseline(e.target.value as BaselineMode)}
            >
              <option value="previous">Previous run of this case</option>
              <option value="pinned">A pinned run (pin one after running)</option>
              <option value="none">None: judge against the assertion only</option>
            </select>
          </Field>
          <Field label="Tags" htmlFor="c-tags" hint="Comma separated.">
            <input
              id="c-tags"
              className="bb-input"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
            />
          </Field>
          <div>
            <p className="bb-label">Environment</p>
            <div className="bb-callout">
              <Shield
                size={16}
                aria-hidden="true"
                style={{ color: "var(--bb-accent)", flex: "none", marginTop: 2 }}
              />
              <span>
                Sandbox only. Replies are scripted and read by the deterministic reader. No network,
                no email, no production system.
              </span>
            </div>
          </div>
          {error && (
            <Callout tone="fail" role="alert">
              {error}
            </Callout>
          )}
        </form>
        <div className="flex items-center justify-between gap-3 border-t px-5 py-3">
          <span className="bb-faint text-xs">Saved in this browser.</span>
          <div className="flex gap-2">
            <Btn variant="ghost" onClick={onClose}>
              Cancel
            </Btn>
            <Btn variant="primary" onClick={save}>
              Save case
            </Btn>
          </div>
        </div>
      </div>
    </div>
  );
}

export function EvaluationsPage() {
  const [data, setData] = useState<EvalData | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [warn, setWarn] = useState(false);

  useEffect(() => {
    queueMicrotask(() => setData(loadEval(window.localStorage)));
  }, []);
  const persist = useCallback((next: EvalData) => {
    setData(next);
    setWarn(!saveEval(window.localStorage, next));
  }, []);

  const cases = useMemo(() => {
    if (!data) return [] as TestCase[];
    return [...BUILT_IN_CASES, ...data.custom].map((c) =>
      data.pins[c.id] ? { ...c, baseline: "pinned" as const, pinnedRunId: data.pins[c.id] } : c,
    );
  }, [data]);
  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    return cases.filter(
      (c) => !n || c.name.toLowerCase().includes(n) || c.tags.some((t) => t.includes(n)),
    );
  }, [cases, q]);

  if (!data)
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading evaluations">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-72" />
      </div>
    );

  const runsOf = (id: string) =>
    data.runs.filter((r) => r.caseId === id).sort((a, b) => b.at - a.at);
  const latest = (id: string) => runsOf(id)[0];
  const sel = cases.find((c) => c.id === selected) ?? null;

  async function run(tc: TestCase) {
    if (!data) return;
    setRunning(tc.id);
    const r = await runCase(tc);
    persist({ ...data, runs: [...data.runs, r].slice(-300) });
    setRunning(null);
  }
  async function runAll() {
    if (!data) return;
    setRunning("all");
    const results: RunResult[] = [];
    for (const tc of cases) results.push(await runCase(tc));
    persist({ ...data, runs: [...data.runs, ...results].slice(-300) });
    setRunning(null);
  }

  const withRuns = cases.filter((c) => latest(c.id));
  const passing = withRuns.filter((c) => latest(c.id)?.passed).length;
  const regressions = cases.filter((c) => compare(c, data.runs).kind === "regressed").length;

  const columns: Column<TestCase>[] = [
    {
      key: "name",
      header: "Case",
      min: 240,
      sortValue: (c) => c.name,
      render: (c) => <span>{c.name}</span>,
    },
    {
      key: "tags",
      header: "Tags",
      min: 150,
      render: (c) => (
        <span className="flex flex-wrap gap-1">
          {c.builtIn && <Badge tone="accent">built-in</Badge>}
          {c.tags.slice(0, 3).map((t) => (
            <Badge key={t}>{t}</Badge>
          ))}
        </span>
      ),
    },
    {
      key: "result",
      header: "Last result",
      min: 120,
      sortValue: (c) => (latest(c.id) ? (latest(c.id)?.passed ? 1 : 0) : -1),
      render: (c) => {
        const r = latest(c.id);
        return r ? (
          <Badge tone={r.passed ? "ok" : "fail"} dot>
            {r.passed ? "Pass" : "Fail"}
          </Badge>
        ) : (
          <Badge>Not run</Badge>
        );
      },
    },
    {
      key: "cmp",
      header: "Vs baseline",
      min: 130,
      render: (c) => {
        const t = compTone(compare(c, data.runs));
        return <Badge tone={t.tone}>{t.label}</Badge>;
      },
    },
    {
      key: "run",
      header: "",
      render: (c) => (
        <Btn
          size="sm"
          loading={running === c.id}
          disabled={running !== null}
          onClick={(e) => {
            e.stopPropagation();
            void run(c);
          }}
          aria-label={`Run ${c.name}`}
        >
          <Play size={12} aria-hidden="true" /> Run
        </Btn>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Evaluations"
        description="Scripted scenarios run through the same rules engine as the console. Define what should happen, assert it, and watch for regressions."
        actions={
          <>
            <Btn onClick={() => setDrawer(true)} disabled={data.custom.length >= MAX_CASES}>
              <Plus size={14} aria-hidden="true" /> New test case
            </Btn>
            <Btn
              variant="primary"
              loading={running === "all"}
              disabled={running !== null}
              onClick={() => void runAll()}
            >
              <Play size={14} aria-hidden="true" /> Run all
            </Btn>
          </>
        }
      />
      <div className="mb-4">
        <Callout tone="info">
          <strong>Sandbox, not production.</strong> Every run happens in this browser: replies are
          scripted, interpretation is the deterministic reader, time is a fixed fake clock, and
          nothing is sent or stored outside this browser. No result here is a production execution.
        </Callout>
      </div>
      {warn && (
        <div className="mb-4">
          <Callout tone="warn" role="alert">
            This browser would not save the results. They are shown for this visit only.
          </Callout>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi
          icon={FlaskConical}
          label="Test cases"
          value={cases.length}
          sub={`${data.custom.length} custom`}
        />
        <Kpi
          icon={Play}
          label="Cases run"
          value={withRuns.length}
          sub={`${data.runs.length} runs recorded`}
        />
        <Kpi
          icon={Shield}
          label="Passing (latest runs)"
          value={withRuns.length ? `${passing}/${withRuns.length}` : "–"}
          tone={withRuns.length && passing === withRuns.length ? "ok" : undefined}
          sub={withRuns.length ? "of cases that have run" : "run a case first"}
        />
        <Kpi
          icon={Trash2}
          label="Regressions"
          value={regressions}
          tone={regressions ? "fail" : undefined}
          sub="vs each case's baseline"
          testId="kpi-regressions"
        />
      </div>

      <div className="mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Panel title="Cases" bodyClassName="">
          <div className="border-b p-3">
            <SearchBox label="cases" value={q} onChange={setQ} placeholder="Search cases or tags" />
          </div>
          <DataTable
            caption="Evaluation cases"
            rows={filtered}
            columns={columns}
            rowKey={(c) => c.id}
            selectedKey={selected}
            onSelect={(c) => setSelected(c.id)}
            pageSize={10}
            empty={
              <EmptyState icon={FlaskConical} title="No cases match">
                Clear the search or create a case.
              </EmptyState>
            }
          />
        </Panel>

        <Panel title={sel ? "Case detail" : "Select a case"} id="case-detail">
          {!sel ? (
            <EmptyState icon={FlaskConical} title="Pick a case">
              Its expected behaviour, scenario, assertion, baseline and run history appear here.
            </EmptyState>
          ) : (
            <div className="space-y-4 text-[13px]">
              <div>
                <h3 className="text-[15px]">{sel.name}</h3>
                <p className="bb-muted mt-1">{sel.expected}</p>
              </div>
              <dl className="bb-dl">
                <div>
                  <dt>Assertion</dt>
                  <dd className="font-medium">{describeAssertion(sel.assertion)}</dd>
                </div>
                <div>
                  <dt>Scenario</dt>
                  <dd>
                    {sel.scenario.guests} guests, capacity {sel.scenario.capacity}
                    {sel.scenario.vipEvery ? `, every ${sel.scenario.vipEvery}th a VIP` : ""}
                  </dd>
                </div>
                <div>
                  <dt>Steps</dt>
                  <dd>
                    <pre
                      className="bb-mono bb-scroll max-h-40 overflow-auto rounded-[3px] border p-2 whitespace-pre-wrap"
                      style={{ background: "var(--bb-bg)" }}
                    >
                      {stepsToText(sel.scenario.steps.slice(0, 30))}
                      {sel.scenario.steps.length > 30
                        ? `\n… ${sel.scenario.steps.length - 30} more steps`
                        : ""}
                    </pre>
                  </dd>
                </div>
                <div>
                  <dt>Baseline</dt>
                  <dd>
                    {sel.baseline === "none"
                      ? "None"
                      : sel.baseline === "previous"
                        ? "Previous run"
                        : sel.pinnedRunId
                          ? "Pinned run"
                          : "Pinned (none chosen yet)"}
                  </dd>
                </div>
                <div>
                  <dt>Environment</dt>
                  <dd>
                    <Badge tone="accent">Sandbox · scripted replies · deterministic reader</Badge>
                  </dd>
                </div>
              </dl>
              <div className="flex flex-wrap gap-2">
                <Btn
                  variant="primary"
                  loading={running === sel.id}
                  disabled={running !== null}
                  onClick={() => void run(sel)}
                >
                  <Play size={13} aria-hidden="true" /> Run now
                </Btn>
                {latest(sel.id) && (
                  <Btn
                    onClick={() =>
                      persist({ ...data, pins: { ...data.pins, [sel.id]: latest(sel.id).id } })
                    }
                  >
                    Pin latest run as baseline
                  </Btn>
                )}
                {!sel.builtIn && (
                  <Btn
                    variant="danger"
                    onClick={() => {
                      persist({
                        ...data,
                        custom: data.custom.filter((c) => c.id !== sel.id),
                        runs: data.runs.filter((r) => r.caseId !== sel.id),
                      });
                      setSelected(null);
                    }}
                  >
                    <Trash2 size={13} aria-hidden="true" /> Delete case
                  </Btn>
                )}
              </div>
              <div>
                <p className="bb-faint mb-1 text-xs">Run history</p>
                {runsOf(sel.id).length === 0 ? (
                  <p className="bb-muted">Not run yet.</p>
                ) : (
                  <ul className="divide-y rounded-[3px] border">
                    {runsOf(sel.id)
                      .slice(0, 8)
                      .map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                          <Badge tone={r.passed ? "ok" : "fail"} dot>
                            {r.passed ? "Pass" : "Fail"}
                          </Badge>
                          <span className="bb-num">
                            observed {r.error ? "error" : String(r.observed)}
                          </span>
                          {sel.pinnedRunId === r.id && <Badge tone="accent">baseline</Badge>}
                          <span className="bb-faint bb-num ml-auto text-xs">
                            {fmtDateTime(r.at)} · {r.durationMs} ms
                          </span>
                          {r.error && (
                            <p className="bb-faint w-full text-xs" role="alert">
                              {r.error}
                            </p>
                          )}
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </Panel>
      </div>

      {drawer && (
        <CaseDrawer
          onClose={() => setDrawer(false)}
          onSave={(tc) => {
            persist({ ...data, custom: [...data.custom, tc] });
            setSelected(tc.id);
            setDrawer(false);
          }}
        />
      )}
    </>
  );
}
