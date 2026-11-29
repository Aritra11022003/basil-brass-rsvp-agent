import { describe, expect, it } from "vitest";
import { BUILT_IN_CASES } from "@/lib/eval/builtins";
import { parseSteps, stepsToText, MAX_STEPS } from "@/lib/eval/dsl";
import { compare, describeAssertion, evaluate, runCase } from "@/lib/eval/runner";
import { EVAL_KEY, loadEval, saveEval } from "@/lib/eval/storage";
import type { RunResult, TestCase } from "@/lib/eval/types";

describe("built-in evaluation cases run against the real engine", () => {
  it.each(BUILT_IN_CASES.map((c) => [c.name, c] as const))("%s", async (_n, tc) => {
    const r = await runCase(tc);
    expect(r.error).toBeUndefined();
    expect(r.environment).toBe("sandbox");
    expect(r.reader).toBe("deterministic-fallback");
    expect(r.passed, `observed ${String(r.observed)} for ${describeAssertion(tc.assertion)}`).toBe(
      true,
    );
  });
  it("has unique ids and every case is labelled with tags", () => {
    expect(new Set(BUILT_IN_CASES.map((c) => c.id)).size).toBe(BUILT_IN_CASES.length);
    expect(BUILT_IN_CASES.every((c) => c.tags.length > 0 && c.builtIn)).toBe(true);
  });
});

describe("a failing assertion is reported as failed, not hidden", () => {
  it("fails when the observed value does not meet the assertion", async () => {
    const tc: TestCase = {
      ...BUILT_IN_CASES[1],
      assertion: { metric: "allocated_headcount", operator: "equals", value: 99 },
    };
    const r = await runCase(tc);
    expect(r.passed).toBe(false);
    expect(typeof r.observed).toBe("number");
  });
  it("evaluate handles operators and bad numbers", () => {
    expect(evaluate(3, { metric: "allocated_headcount", operator: "at_most", value: 3 })).toBe(
      true,
    );
    expect(evaluate(3, { metric: "allocated_headcount", operator: "at_least", value: 4 })).toBe(
      false,
    );
    expect(evaluate(3, { metric: "allocated_headcount", operator: "equals", value: "abc" })).toBe(
      false,
    );
    expect(
      evaluate("waitlisted", { metric: "guest_seat", operator: "equals", value: " WAITLISTED " }),
    ).toBe(true);
    expect(
      evaluate("CONFIRMED", { metric: "guest_status", operator: "not_equals", value: "DECLINED" }),
    ).toBe(true);
    expect(evaluate("CONFIRMED", { metric: "guest_status", operator: "at_most", value: 1 })).toBe(
      false,
    );
  });
});

describe("scenario text parser", () => {
  it("parses every step type and round-trips", () => {
    const text = "reply 2: Yes, party of 3\nstranger a@b.co: yes\nremind +30\nclose";
    const p = parseSteps(text, 5);
    expect(p.ok && p.steps.map((s) => s.type)).toEqual(["reply", "stranger", "remind", "close"]);
    expect(p.ok && stepsToText(p.steps)).toBe(text);
  });
  it("rejects unknown guests, bad lines, empty input and too many steps", () => {
    expect(parseSteps("reply 9: yes", 5)).toMatchObject({ ok: false });
    expect(parseSteps("reply 0: yes", 5)).toMatchObject({ ok: false });
    expect(parseSteps("do something", 5)).toMatchObject({ ok: false });
    expect(parseSteps("   \n# comment", 5)).toMatchObject({ ok: false });
    expect(
      parseSteps(
        Array(MAX_STEPS + 1)
          .fill("close")
          .join("\n"),
        5,
      ),
    ).toMatchObject({ ok: false });
    expect(parseSteps(`reply 1: ${"x".repeat(2001)}`, 5)).toMatchObject({ ok: false });
  });
});

describe("baseline comparison", () => {
  const tc = (b: TestCase["baseline"], pinned?: string): TestCase => ({
    ...BUILT_IN_CASES[0],
    baseline: b,
    pinnedRunId: pinned,
  });
  const run = (
    id: string,
    at: number,
    passed: boolean,
    observed: string | number = 1,
  ): RunResult => ({
    id,
    caseId: BUILT_IN_CASES[0].id,
    at,
    environment: "sandbox",
    reader: "deterministic-fallback",
    durationMs: 1,
    observed,
    passed,
    summary: { headcount: 0, capacity: 0, waitlisted: 0, messages: 0, rejected: 0 },
  });
  it("detects regressed, fixed, changed, unchanged and missing baselines", () => {
    expect(compare(tc("none"), [run("a", 1, true)])).toEqual({ kind: "none" });
    expect(compare(tc("previous"), [run("a", 1, true)])).toEqual({ kind: "no_baseline" });
    expect(compare(tc("previous"), [run("a", 1, true), run("b", 2, false)]).kind).toBe("regressed");
    expect(compare(tc("previous"), [run("a", 1, false), run("b", 2, true)]).kind).toBe("fixed");
    expect(compare(tc("previous"), [run("a", 1, true, 1), run("b", 2, true, 2)]).kind).toBe(
      "changed",
    );
    expect(compare(tc("previous"), [run("a", 1, true), run("b", 2, true)]).kind).toBe("unchanged");
    expect(
      compare(tc("pinned", "a"), [run("a", 1, true), run("b", 2, true), run("c", 3, false)]).kind,
    ).toBe("regressed");
    expect(compare(tc("pinned", "missing"), [run("a", 1, true), run("b", 2, true)]).kind).toBe(
      "no_baseline",
    );
  });
});

describe("evaluation storage", () => {
  const fake = () => {
    const m = new Map<string, string>();
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      m,
    };
  };
  it("round-trips, tolerates corruption, and caps what it keeps", () => {
    const s = fake();
    expect(loadEval(s)).toEqual({ custom: [], runs: [], pins: {} });
    s.m.set(EVAL_KEY, "{broken");
    expect(loadEval(s).custom).toEqual([]);
    s.m.set(
      EVAL_KEY,
      JSON.stringify({ custom: [{ id: 1 }, BUILT_IN_CASES[0]], runs: "x", pins: [] }),
    );
    const d = loadEval(s);
    expect(d.custom).toHaveLength(1);
    expect(d.runs).toEqual([]);
    expect(saveEval(s, { custom: [], runs: [], pins: {} })).toBe(true);
    expect(
      saveEval(
        {
          getItem: () => null,
          setItem: () => {
            throw new Error("full");
          },
        },
        { custom: [], runs: [], pins: {} },
      ),
    ).toBe(false);
  });
});
