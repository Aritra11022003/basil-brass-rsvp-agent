import type { RunResult, TestCase } from "./types";

export const EVAL_KEY = "bb-lab-eval-v1";
export const MAX_RUNS = 300;
export const MAX_CASES = 60;

export interface EvalData {
  custom: TestCase[];
  runs: RunResult[];
  /** Pinned baselines edited on built-in cases. */
  pins: Record<string, string>;
}

type Store = Pick<Storage, "getItem" | "setItem">;

const clean = (x: unknown): x is TestCase =>
  !!x &&
  typeof x === "object" &&
  typeof (x as TestCase).id === "string" &&
  typeof (x as TestCase).name === "string" &&
  typeof (x as TestCase).scenario === "object" &&
  Array.isArray((x as TestCase).scenario.steps) &&
  typeof (x as TestCase).assertion === "object";

export function loadEval(store: Store): EvalData {
  try {
    const raw = store.getItem(EVAL_KEY);
    const p = raw ? (JSON.parse(raw) as Partial<EvalData>) : {};
    return {
      custom: Array.isArray(p.custom) ? p.custom.filter(clean).slice(0, MAX_CASES) : [],
      runs: Array.isArray(p.runs) ? p.runs.slice(-MAX_RUNS) : [],
      pins: p.pins && typeof p.pins === "object" ? p.pins : {},
    };
  } catch {
    return { custom: [], runs: [], pins: {} };
  }
}

export function saveEval(store: Store, data: EvalData): boolean {
  try {
    store.setItem(
      EVAL_KEY,
      JSON.stringify({
        custom: data.custom.slice(0, MAX_CASES),
        runs: data.runs.slice(-MAX_RUNS),
        pins: data.pins,
      }),
    );
    return true;
  } catch {
    return false;
  }
}
