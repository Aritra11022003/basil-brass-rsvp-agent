import { describe, expect, it } from "vitest";
import { GeminiBreaker, GeminiError, interpretMessage, isRetryable } from "@/lib/rsvp/gemini";

// Retry, backoff, budget and circuit-breaker behaviour of the Gemini adapter. No network: every call goes to a scripted fake fetch.

const MSG = "Yes, count me in";
const good = () =>
  new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  attendance: { value: "yes", confidence: 0.97, evidence: "Yes" },
                  plusOnes: { count: null, confidence: 0.9, evidence: "", ambiguous: false },
                  dietary: [],
                  optOut: { requested: false, confidence: 0.99, evidence: "" },
                  contradictory: false,
                }),
              },
            ],
          },
        },
      ],
    }),
    { status: 200 },
  );
const status = (n: number) => new Response("{}", { status: n });

function script(steps: Array<() => Response | Promise<Response>>) {
  let i = 0;
  const calls = { n: 0 };
  const fetchImpl = (async () => {
    calls.n += 1;
    const step = steps[Math.min(i, steps.length - 1)];
    i += 1;
    return step();
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}
const base = (fetchImpl: typeof fetch) => {
  const sleeps: number[] = [];
  return {
    sleeps,
    deps: {
      apiKey: "test-key-not-real",
      model: "m",
      fetchImpl,
      sleep: async (ms: number) => void sleeps.push(ms),
      random: () => 1,
      breaker: new GeminiBreaker(),
    },
  };
};

describe("retry policy", () => {
  it("classifies which failures are retryable", () => {
    expect(isRetryable(new GeminiError("timeout"))).toBe(true);
    expect(isRetryable(new GeminiError("network"))).toBe(true);
    expect(isRetryable(new GeminiError("http_error", "", 429))).toBe(true);
    expect(isRetryable(new GeminiError("http_error", "", 503))).toBe(true);
    expect(isRetryable(new GeminiError("http_error", "", 400))).toBe(false);
    expect(isRetryable(new GeminiError("http_error", "", 401))).toBe(false);
    expect(isRetryable(new GeminiError("invalid_output"))).toBe(false);
    expect(isRetryable(new GeminiError("bad_json"))).toBe(false);
    expect(isRetryable(new Error("x"))).toBe(false);
  });

  it("retries a transient failure and then succeeds with Gemini", async () => {
    const { fetchImpl, calls } = script([() => status(503), () => status(429), good]);
    const { deps, sleeps } = base(fetchImpl);
    const r = await interpretMessage(MSG, deps);
    expect(r.provider).toBe("gemini");
    expect(calls.n).toBe(3);
    expect(sleeps).toHaveLength(2);
    expect(sleeps[1]).toBeGreaterThan(sleeps[0]); // exponential backoff
  });

  it("gives up after the retry limit and falls back, saying how many attempts were made", async () => {
    const { fetchImpl, calls } = script([() => status(500)]);
    const { deps } = base(fetchImpl);
    const r = await interpretMessage(MSG, deps);
    expect(r.provider).toBe("deterministic-fallback");
    expect(calls.n).toBe(3);
    expect(r.note).toMatch(/after 3 attempts/);
  });

  it("does not retry a permanent failure or invalid model output", async () => {
    for (const first of [() => status(401), () => new Response("not json", { status: 200 })]) {
      const { fetchImpl, calls } = script([first]);
      const { deps, sleeps } = base(fetchImpl);
      const r = await interpretMessage(MSG, deps);
      expect(r.provider).toBe("deterministic-fallback");
      expect(calls.n).toBe(1);
      expect(sleeps).toHaveLength(0);
    }
  });

  it("never lets retries exceed the total time budget", async () => {
    const { fetchImpl, calls } = script([() => status(503)]);
    let t = 0;
    const { deps, sleeps } = base(fetchImpl);
    const r = await interpretMessage(MSG, {
      ...deps,
      clock: () => t,
      sleep: async (ms) => {
        sleeps.push(ms);
        t += ms;
      },
      retry: { totalBudgetMs: 400, baseDelayMs: 300, maxRetries: 5 },
    });
    expect(r.provider).toBe("deterministic-fallback");
    expect(calls.n).toBeLessThan(6);
    expect(t).toBeLessThan(400);
  });

  it("a network error is retried; a timeout (abort) is retried", async () => {
    const boom = () => {
      throw new TypeError("fetch failed");
    };
    const abort = () => {
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    };
    const { fetchImpl, calls } = script([boom, abort, good]);
    const { deps } = base(fetchImpl);
    expect((await interpretMessage(MSG, deps)).provider).toBe("gemini");
    expect(calls.n).toBe(3);
  });

  it("the API key never appears in a fallback note", async () => {
    const { fetchImpl } = script([() => status(500)]);
    const { deps } = base(fetchImpl);
    const r = await interpretMessage(MSG, deps);
    expect(JSON.stringify(r)).not.toContain("test-key-not-real");
  });
});

describe("circuit breaker", () => {
  it("opens after consecutive failures, skips Gemini entirely, then half-opens after the cooldown", async () => {
    let now = 0;
    const breaker = new GeminiBreaker(2, 1000, () => now);
    const { fetchImpl, calls } = script([() => status(500)]);
    const deps = { ...base(fetchImpl).deps, breaker, retry: { maxRetries: 0 } };
    await interpretMessage(MSG, deps);
    await interpretMessage(MSG, deps);
    expect(calls.n).toBe(2);
    expect(breaker.isOpen).toBe(true);
    const r = await interpretMessage(MSG, deps);
    expect(calls.n).toBe(2); // not called
    expect(r.provider).toBe("deterministic-fallback");
    expect(r.note).toMatch(/paused/);
    now = 1500;
    expect(breaker.isOpen).toBe(false); // one trial allowed
    const { fetchImpl: ok } = script([good]);
    expect((await interpretMessage(MSG, { ...deps, fetchImpl: ok })).provider).toBe("gemini");
    expect(breaker.isOpen).toBe(false);
  });

  it("invalid output does not trip the breaker (it is a model problem, not an outage)", async () => {
    const breaker = new GeminiBreaker(2, 1000);
    const { fetchImpl } = script([() => new Response("nope", { status: 200 })]);
    const deps = { ...base(fetchImpl).deps, breaker };
    for (let i = 0; i < 5; i += 1) await interpretMessage(MSG, deps);
    expect(breaker.isOpen).toBe(false);
  });
});
