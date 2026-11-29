import { NextRequest } from "next/server";
import { beforeEach, describe, it } from "vitest";
import { POST as enginePost } from "@/app/api/v1/engine/[action]/route";
import { GET as healthGet } from "@/app/api/v1/health/route";
import { POST as interpretPost } from "@/app/api/v1/interpret/route";
import { POST as parsePost } from "@/app/api/v1/workbook/parse/route";
import { GET as sampleGet } from "@/app/api/v1/workbook/sample/route";
import { activateEvent } from "@/lib/rsvp/engine";
import { resetRateLimits } from "@/lib/security/rate-limit";
import { buildSampleWorkbook } from "@/lib/rsvp/workbook";
import { check, mkConfig, mkGuests, writeResultsAfterAll, T0 } from "./harness";

// Category G (API side): invalid requests, missing fields, malformed JSON, oversized bodies, wrong types, rate limiting, no-login access. Every case
// must answer with a plain, safe error (never a 500 and never a stack trace) and change nothing.

writeResultsAfterAll("g-api");
beforeEach(() => resetRateLimits());

const url = (p: string) => `http://localhost${p}`;
const state = () => activateEvent(mkConfig(), mkGuests(3), T0, "g");
const json = (body: unknown) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const engine = (action: string, init: RequestInit) =>
  enginePost(new NextRequest(url(`/api/v1/engine/${action}`), init as never), {
    params: Promise.resolve({ action }),
  });
const same = { "sec-fetch-site": "same-origin" };
const leaks = (t: string) =>
  /at \w+ \(|node_modules|\/Users\/|stack|TypeError|SyntaxError/i.test(t);

describe("G: API exceptions", () => {
  const cases: Array<{
    id: string;
    desc: string;
    run: () => Promise<Response>;
    status: number | number[];
    code?: string;
  }> = [
    {
      id: "G01",
      desc: "engine reply with malformed JSON",
      run: () => engine("reply", json("{not json")),
      status: 400,
      code: "INVALID_JSON",
    },
    {
      id: "G02",
      desc: "engine reply with an empty body",
      run: () =>
        engine("reply", { method: "POST", headers: { "content-type": "application/json" } }),
      status: 400,
    },
    {
      id: "G03",
      desc: "engine reply without state",
      run: () => engine("reply", json({ from: "a@example.com", body: "yes" })),
      status: 400,
      code: "INVALID_STATE",
    },
    {
      id: "G04",
      desc: "engine reply with state of the wrong type",
      run: () => engine("reply", json({ state: "nope", from: "a", body: "yes" })),
      status: 400,
      code: "INVALID_STATE",
    },
    {
      id: "G05",
      desc: "engine reply with a null body field",
      run: () => engine("reply", json({ state: state(), from: null, body: null })),
      status: [400, 422],
    },
    {
      id: "G06",
      desc: "engine reply with numbers instead of strings",
      run: () => engine("reply", json({ state: state(), from: 123, body: 456 })),
      status: [400, 422],
    },
    {
      id: "G07",
      desc: "engine reply with an unknown sender",
      run: () =>
        engine("reply", json({ state: state(), from: "stranger@example.net", body: "yes" })),
      status: 422,
    },
    {
      id: "G08",
      desc: "engine reply with an empty message",
      run: () => engine("reply", json({ state: state(), from: "guest1@example.com", body: "   " })),
      status: 422,
    },
    {
      id: "G09",
      desc: "engine reply with a 100,000-character message",
      run: () =>
        engine(
          "reply",
          json({ state: state(), from: "guest1@example.com", body: "y".repeat(100_000) }),
        ),
      status: [413, 422],
    },
    {
      id: "G10",
      desc: "engine with an unknown action",
      run: () => engine("explode", json({ state: state() })),
      status: 404,
    },
    {
      id: "G11",
      desc: "engine activate with JSON instead of a file",
      run: () => engine("activate", json({})),
      status: 415,
    },
    {
      id: "G12",
      desc: "engine activate with no file field",
      run: () => {
        const f = new FormData();
        f.set("note", "x");
        return engine("activate", { method: "POST", body: f });
      },
      status: 400,
      code: "MISSING_FILE",
    },
    {
      id: "G13",
      desc: "engine activate with a non-xlsx name",
      run: () => {
        const f = new FormData();
        f.set("file", new File(["x"], "list.csv"));
        return engine("activate", { method: "POST", body: f });
      },
      status: 415,
    },
    {
      id: "G14",
      desc: "engine close with a body over the limit (declared)",
      run: () =>
        engine("close", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "content-length": String(50 * 1024 * 1024),
          },
          body: "{}",
        }),
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
    },
    {
      id: "G15",
      desc: "engine close with an array instead of an object",
      run: () => engine("close", json([1, 2, 3])),
      status: 400,
    },
    {
      id: "G16",
      desc: "engine state with an unknown guest status (forged)",
      run: () => {
        const s = state();
        (s.guests[0] as { status: string }).status = "SUPER_CONFIRMED";
        return engine("reply", json({ state: s, from: "guest1@example.com", body: "yes" }));
      },
      status: 400,
      code: "INVALID_STATE",
    },
    {
      id: "G17",
      desc: "parse with no multipart body",
      run: () =>
        parsePost(
          new NextRequest(url("/api/v1/workbook/parse"), {
            method: "POST",
            headers: { ...same, "content-type": "application/json" },
            body: "{}",
          }),
        ),
      status: 415,
    },
    {
      id: "G18",
      desc: "parse with no file",
      run: () => {
        const f = new FormData();
        f.set("x", "y");
        return parsePost(
          new NextRequest(url("/api/v1/workbook/parse"), {
            method: "POST",
            headers: same,
            body: f,
          }),
        );
      },
      status: 400,
      code: "MISSING_FILE",
    },
    {
      id: "G19",
      desc: "parse from another origin",
      run: () => {
        const f = new FormData();
        f.set("file", new File(["x"], "a.xlsx"));
        return parsePost(
          new NextRequest(url("/api/v1/workbook/parse"), {
            method: "POST",
            headers: { "sec-fetch-site": "cross-site" },
            body: f,
          }),
        );
      },
      status: 403,
    },
    {
      id: "G20",
      desc: "interpret with an empty message",
      run: () =>
        interpretPost(
          new NextRequest(url("/api/v1/interpret"), {
            ...json({ message: "" }),
            headers: { ...same, "content-type": "application/json" },
          } as never),
        ),
      status: 400,
      code: "EMPTY_MESSAGE",
    },
    {
      id: "G21",
      desc: "interpret with a message over 2,000 characters",
      run: () =>
        interpretPost(
          new NextRequest(url("/api/v1/interpret"), {
            ...json({ message: "a".repeat(2500) }),
            headers: { ...same, "content-type": "application/json" },
          } as never),
        ),
      status: 413,
      code: "MESSAGE_TOO_LONG",
    },
    {
      id: "G22",
      desc: "interpret with malformed JSON",
      run: () =>
        interpretPost(
          new NextRequest(url("/api/v1/interpret"), {
            ...json("{oops"),
            headers: { ...same, "content-type": "application/json" },
          } as never),
        ),
      status: 400,
      code: "INVALID_JSON",
    },
    {
      id: "G23",
      desc: "interpret from another origin",
      run: () =>
        interpretPost(
          new NextRequest(url("/api/v1/interpret"), {
            ...json({ message: "yes" }),
            headers: { "sec-fetch-site": "cross-site", "content-type": "application/json" },
          } as never),
        ),
      status: 403,
    },
  ];
  for (const c of cases) {
    it(`${c.id}: ${c.desc}`, async () => {
      const res = await c.run();
      const text = await res.text();
      let code: string | undefined;
      try {
        code = JSON.parse(text)?.error?.code;
      } catch {
        /* not JSON */
      }
      const want = Array.isArray(c.status) ? c.status : [c.status];
      const pass =
        want.includes(res.status) &&
        !leaks(text) &&
        res.status !== 500 &&
        (c.code === undefined || code === c.code);
      check({
        id: c.id,
        category: "G",
        description: c.desc,
        traces: "E16/robustness",
        expected: `status ${want.join("/")}${c.code ? ` code ${c.code}` : ""}, no stack trace`,
        actual: `status ${res.status} code ${code} leak=${leaks(text)}`,
        pass,
      });
    });
  }

  it("G30 repeated identical engine requests give identical answers (stateless, no hidden state)", async () => {
    const s = state();
    const body = json({ state: s, from: "guest1@example.com", body: "Yes, bringing 2 guests" });
    const a = await (await engine("reply", { ...body })).json();
    const b = await (await engine("reply", { ...body })).json();
    check({
      id: "G30",
      category: "G",
      description: "repeat request",
      traces: "idempotency",
      expected: "same guest result both times",
      actual: `${a.data.state.guests[0].plusOnes}/${b.data.state.guests[0].plusOnes}`,
      pass: a.data.state.guests[0].plusOnes === 2 && b.data.state.guests[0].plusOnes === 2,
    });
  });

  it("G31 a flood of requests from one client is rate limited, not crashed", async () => {
    let last = 0;
    for (let i = 0; i < 130; i += 1)
      last = (await engine("close", json({ state: state() }))).status;
    check({
      id: "G31",
      category: "G",
      description: "rate limit",
      traces: "robustness",
      expected: "429 eventually",
      actual: String(last),
      pass: last === 429,
    });
  });

  it("G32 the sample workbook route and the demo workbook route answer without login, and the file is valid", async () => {
    const a = await sampleGet(new NextRequest(url("/api/v1/workbook/sample?guests=5")));
    const d = await sampleGet(
      new NextRequest(url("/api/v1/workbook/sample?scenario=assignment-demo")),
    );
    const bad = await sampleGet(
      new NextRequest(url("/api/v1/workbook/sample?guests=abc&capacity=-3")),
    );
    check({
      id: "G32",
      category: "G",
      description: "sample routes",
      traces: "no-login",
      expected: "200, 200, 200 with sane defaults",
      actual: `${a.status} ${d.status} ${bad.status}`,
      pass:
        a.status === 200 &&
        d.status === 200 &&
        bad.status === 200 &&
        (await a.arrayBuffer()).byteLength > 1000,
    });
  });

  it("G33 health answers without login and without secrets", async () => {
    const res = await healthGet(new NextRequest(url("/api/v1/health")));
    const t = await res.text();
    check({
      id: "G33",
      category: "G",
      description: "health",
      traces: "no-login",
      expected: "200, simulation, no secrets",
      actual: t.slice(0, 80),
      pass:
        res.status === 200 && t.includes('"email":"simulated"') && !/key|secret|password/i.test(t),
    });
  });

  it("G34 a valid sample workbook uploaded through the parse route is accepted", async () => {
    const f = new FormData();
    f.set("file", new File([new Uint8Array(await buildSampleWorkbook({ guests: 5 }))], "s.xlsx"));
    const res = await parsePost(
      new NextRequest(url("/api/v1/workbook/parse"), { method: "POST", headers: same, body: f }),
    );
    const j = await res.json();
    check({
      id: "G34",
      category: "G",
      description: "valid upload through the route",
      traces: "E1",
      expected: "200, 5 guests",
      actual: `${res.status} guests=${j?.data?.guests?.length}`,
      pass: res.status === 200 && j.data.guests.length === 5,
    });
  });
});
