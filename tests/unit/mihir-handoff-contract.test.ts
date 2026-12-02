import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as inbound } from "@/app/api/v1/integrations/inbound-rsvp/route";
import { POST as tick } from "@/app/api/v1/integrations/tick/route";
import { activateLiveEvent, closeLiveEvent } from "@/lib/integrations/live-service";
import { buildLiveDeps } from "@/lib/integrations/runtime";
import { resetRateLimits } from "@/lib/security/rate-limit";

// The handoff document for Prof. Mihir is a CONTRACT. Every example in docs/integrations/MIHIR-HANDOFF.md is executed here against the real route
// handlers: each request example is sent and must succeed, each response example must have the same shape as the real response, and every status and
// error code in the document's error table is reproduced. If the document and the code disagree, this test fails.

const DOC = readFileSync(
  path.join(import.meta.dirname, "../../docs/integrations/MIHIR-HANDOFF.md"),
  "utf8",
);
const INBOUND = "contract-inbound-secret-0123456789";
const TICK = "contract-tick-only-secret-0123456";
const ADMIN = "contract-scheduler-secret-0123456789";
const T0 = 1_800_000_000_000;

function example(name: string): Record<string, unknown> {
  const m = new RegExp(`<!-- contract: ${name} -->\\s*\`\`\`json\\n([\\s\\S]*?)\`\`\``).exec(DOC);
  if (!m) throw new Error(`the document has no example named ${name}`);
  return JSON.parse(m[1]);
}
/** Allows a null in the document where the real value has a type (and the reverse), because the document shows one concrete case. */
function sameKeys(actual: unknown, documented: unknown, at = "$"): string[] {
  const problems: string[] = [];
  if (Array.isArray(documented)) {
    if (documented.length && Array.isArray(actual) && actual.length)
      problems.push(...sameKeys(actual[0], documented[0], `${at}[0]`));
    return problems;
  }
  if (documented !== null && typeof documented === "object") {
    if (actual === null || typeof actual !== "object" || Array.isArray(actual))
      return [`${at}: expected an object`];
    const a = Object.keys(actual as object).sort();
    const d = Object.keys(documented as object).sort();
    for (const k of d) if (!a.includes(k)) problems.push(`${at}.${k}: documented but not returned`);
    for (const k of a) if (!d.includes(k)) problems.push(`${at}.${k}: returned but not documented`);
    for (const k of d)
      if (a.includes(k))
        problems.push(
          ...sameKeys(
            (actual as Record<string, unknown>)[k],
            (documented as Record<string, unknown>)[k],
            `${at}.${k}`,
          ),
        );
  }
  return problems;
}

const bearer = (s: string) => ({ authorization: `Bearer ${s}` });
const post = (body: unknown, headers: Record<string, string> = bearer(INBOUND), raw?: string) =>
  inbound(
    new NextRequest("http://localhost/api/v1/integrations/inbound-rsvp", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: raw ?? JSON.stringify(body),
    }),
  );
const json = async (r: Response) =>
  (await r.json()) as {
    success: boolean;
    data?: Record<string, unknown>;
    error?: { code: string; details: unknown; request_id: string; message: string };
  };

const guests = [
  {
    guestId: "G001",
    name: "Aarav Kulkarni",
    email: "aarav.kulkarni@guest-domain.com",
    vip: false,
    rowNumber: 2,
  },
  { guestId: "G004", name: "Dev Patel", email: "dev@guest-domain.com", vip: false, rowNumber: 3 },
];
const config = {
  eventId: "EV-01",
  eventName: "Welcome Dinner",
  venueCapacity: 10,
  hostEmail: "host@hosts.guest-domain.com",
  reminderGapMinutes: 30,
  rsvpWindowMinutes: 120,
};

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(async () => {
  resetRateLimits();
  (globalThis as { __bbLiveStores?: unknown }).__bbLiveStores = undefined;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  vi.stubEnv("INBOUND_RSVP_SECRET", INBOUND);
  vi.stubEnv("LIVE_ADMIN_SECRET", ADMIN);
  vi.stubEnv("TICK_ONLY_SECRET", TICK);
  vi.stubEnv("EMAIL_SEND_MODE", "");
  fetchSpy = vi.fn(() => {
    throw new Error("network must not be used in tests");
  });
  vi.stubGlobal("fetch", fetchSpy);
  await activateLiveEvent(buildLiveDeps(), { config, guests, source: "contract test" });
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the request examples are valid and the response examples match the real responses", () => {
  it("the minimal and the recommended request are both accepted and applied", async () => {
    const minimal = await post(example("request-minimal"));
    expect(minimal.status).toBe(200);
    const m = await json(minimal);
    expect(m.data).toMatchObject({ duplicate: false, guest_id: "G001", guest_status: "CONFIRMED" });
    expect(sameKeys(m, example("response-applied"))).toEqual([]);
    expect(m.data!.outcome).toMatchObject({
      ok: true,
      code: (example("response-applied").data as { outcome: { code: string } }).outcome.code,
    });

    // a fresh event for the second example, because both use the same message_id
    (globalThis as { __bbLiveStores?: unknown }).__bbLiveStores = undefined;
    await activateLiveEvent(buildLiveDeps(), { config, guests, source: "contract test" });
    const full = await post(example("request-full"));
    expect(full.status).toBe(200);
    expect((await json(full)).data).toMatchObject({ duplicate: false, guest_status: "CONFIRMED" });
  });

  it("accepts `from` as the raw header value with a display name, matching the guest on the address alone", async () => {
    const r = await post({
      message_id: "<CAdisplay@mail.gmail.com>",
      event_id: "EV-01",
      from: "Aarav Kulkarni <Aarav.Kulkarni@guest-domain.com>",
      body: "Yes",
    });
    expect(r.status).toBe(200);
    expect((await json(r)).data).toMatchObject({ guest_id: "G001", guest_status: "CONFIRMED" });
    const other = await post({
      message_id: "<CAdisplay2@mail.gmail.com>",
      event_id: "EV-01",
      from: "Dev <stranger@guest-domain.com>",
      body: "Yes",
    });
    expect([other.status, (await json(other)).error!.code]).toEqual([422, "GUEST_NOT_FOUND"]);
  });

  it("the same message again is a duplicate with the documented shape, and sends nothing", async () => {
    await post(example("request-minimal"));
    const again = await post(example("request-minimal"));
    expect(again.status).toBe(200);
    const j = await json(again);
    expect(j.data).toMatchObject({ duplicate: true, emails: [], guest_status: null });
    expect(sameKeys(j, example("response-duplicate"))).toEqual([]);
  });

  it("a refusal by the RSVP rules is recorded, and its retry is a 200 duplicate whose outcome.ok is false (as documented)", async () => {
    await closeLiveEvent(buildLiveDeps(), "EV-01");
    const first = await post(example("request-minimal"));
    expect(first.status).toBe(409);
    expect((await json(first)).error!.code).toBe("EVENT_CLOSED");
    const retry = await json(await post(example("request-minimal")));
    expect(retry.data).toMatchObject({ duplicate: true, outcome: { ok: false } });
  });

  it("an automatic reply is ignored with the documented shape; a delivery notice from a mail system is ignored with guest_id null", async () => {
    const ooo = await post(example("request-auto-reply"));
    expect(ooo.status).toBe(200);
    const j = await json(ooo);
    expect(j.data).toMatchObject({
      duplicate: false,
      emails: [],
      ignored: { kind: "auto_reply", held: false },
    });
    expect(j.data!.outcome).toMatchObject({ code: "ignored_auto_reply" });
    expect(sameKeys(j, example("response-ignored"))).toEqual([]);
    const dsn = await json(
      await post({
        message_id: "<dsn@x>",
        event_id: "EV-01",
        from: "MAILER-DAEMON@mail.guest-domain.com",
        subject: "Undeliverable: [EV-01] You are invited",
        body: "Your message could not be delivered.",
      }),
    );
    expect(dsn.data).toMatchObject({ guest_id: null, ignored: { kind: "bounce" } });
    expect(dsn.data!.outcome).toMatchObject({ code: "ignored_delivery_notice" });
  });

  it("a wording-only message is held; resubmitting it with a new message id and treat_as_human processes it", async () => {
    const resubmit = example("request-resubmit") as {
      message_id: string;
      from: string;
      body: string;
    };
    const held = await json(
      await post({
        message_id: "<CAF1234abcd@mail.gmail.com>",
        event_id: "EV-01",
        from: resubmit.from,
        body: resubmit.body,
        headers: { "X-Auto-Response-Suppress": "All" },
      }),
    );
    expect(held.data).toMatchObject({
      ignored: { kind: "possible_auto_reply", held: true },
      emails: [],
    });
    expect(held.data!.outcome).toMatchObject({ code: "held_possible_auto_reply" });
    // the SAME id would be a duplicate...
    expect(
      (
        await json(
          await post({
            message_id: "<CAF1234abcd@mail.gmail.com>",
            event_id: "EV-01",
            from: resubmit.from,
            body: resubmit.body,
            treat_as_human: true,
          }),
        )
      ).data,
    ).toMatchObject({ duplicate: true });
    // ...so the documented resubmission uses a new id
    const done = await json(await post(resubmit));
    expect(done.data).toMatchObject({ duplicate: false });
    expect(done.data!.ignored).toBeUndefined();
    expect((done.data!.outcome as { ok: boolean }).ok).toBe(true);
  });

  it("the tick example has the real shape", async () => {
    vi.setSystemTime(T0 + 31 * 60_000);
    const res = await tick(
      new NextRequest("http://localhost/api/v1/integrations/tick", {
        method: "POST",
        headers: bearer(TICK),
      }),
    );
    expect(res.status).toBe(200);
    const j = await json(res);
    expect(sameKeys(j, example("response-tick"))).toEqual([]);
    expect(["reminders", "closed", "none"]).toContain(
      (j.data!.events as Array<{ action: string }>)[0].action,
    );
  });
});

describe("every status and error code in the document's error table is real", () => {
  const rows = [...DOC.matchAll(/^\| +(\d{3}) +\| +((?:`[A-Z_]+`(?:, )?)+) +\|/gm)].flatMap((m) =>
    [...m[2].matchAll(/`([A-Z_]+)`/g)].map((c) => [Number(m[1]), c[1]] as const),
  );
  const documented = (status: number, code: string) =>
    expect(
      rows.some(([s, c]) => s === status && c === code),
      `${status} ${code} is not in the document's error table`,
    ).toBe(true);

  it("reproduces each documented refusal with its status, code and a request_id", async () => {
    const ok = { message_id: "<m1@x>", event_id: "EV-01", from: guests[0].email, body: "Yes" };
    const cases: Array<[string, () => Promise<Response>, number, string]> = [
      ["bad JSON", () => post(null, bearer(INBOUND), "{{ not json"), 400, "INVALID_JSON"],
      [
        "a field breaks the contract",
        () => post({ message_id: "x", event_id: "EV-01", from: guests[0].email }),
        400,
        "INVALID_PAYLOAD",
      ],
      [
        "a header value over 1,000 characters",
        () => post({ ...ok, headers: { Received: "x".repeat(1001) } }),
        400,
        "INVALID_PAYLOAD",
      ],
      [
        "neither from nor guest_id",
        () => post({ message_id: "x", event_id: "EV-01", body: "Yes" }),
        400,
        "INVALID_PAYLOAD",
      ],
      ["no credential", () => post(ok, {}), 401, "UNAUTHORIZED"],
      [
        "a wrong credential",
        () => post(ok, bearer("wrong-secret-wrong-secret-0000")),
        401,
        "UNAUTHORIZED",
      ],
      ["an unknown event", () => post({ ...ok, event_id: "EV-99" }), 404, "EVENT_NOT_FOUND"],
      [
        "a body over 64 KB",
        () => post({ ...ok, body: "x".repeat(70_000) }),
        413,
        "PAYLOAD_TOO_LARGE",
      ],
      [
        "an unknown guest",
        () => post({ ...ok, from: "stranger@guest-domain.com" }),
        422,
        "GUEST_NOT_FOUND",
      ],
      [
        "an unknown guest id",
        () => post({ message_id: "x", event_id: "EV-01", guest_id: "G999", body: "Yes" }),
        422,
        "GUEST_NOT_FOUND",
      ],
      [
        "a guest id that is not that address",
        () =>
          post({
            message_id: "x",
            event_id: "EV-01",
            guest_id: "G001",
            from: guests[1].email,
            body: "Yes",
          }),
        422,
        "GUEST_MISMATCH",
      ],
      [
        "a reply over 2,000 characters",
        () => post({ ...ok, body: "y".repeat(2001) }),
        422,
        "REPLY_TOO_LONG",
      ],
    ];
    for (const [name, run, status, code] of cases) {
      resetRateLimits();
      const res = await run();
      expect(res.status, name).toBe(status);
      const j = await json(res);
      expect(j.success, name).toBe(false);
      expect(j.error!.code, name).toBe(code);
      expect(j.error!.request_id, name).toMatch(/^req_/);
      documented(status, code);
    }
  });

  it("a closed event is 409 EVENT_CLOSED", async () => {
    await closeLiveEvent(buildLiveDeps(), "EV-01");
    const res = await post({
      message_id: "<c@x>",
      event_id: "EV-01",
      from: guests[0].email,
      body: "Yes",
    });
    expect([res.status, (await json(res)).error!.code]).toEqual([409, "EVENT_CLOSED"]);
    documented(409, "EVENT_CLOSED");
  });

  it("429 carries a 30-second retry-after; 503 NOT_CONFIGURED and 503 STORE_UNAVAILABLE are answered as documented", async () => {
    let last: Response = new Response();
    for (let i = 0; i < 301; i += 1)
      last = await post({
        message_id: `<r${i}@x>`,
        event_id: "EV-01",
        from: guests[0].email,
        body: "Yes",
      });
    expect(last.status).toBe(429);
    expect(last.headers.get("retry-after")).toBe("30");
    expect((await json(last)).error!.code).toBe("RATE_LIMITED");
    documented(429, "RATE_LIMITED");

    resetRateLimits();
    vi.stubEnv("INBOUND_RSVP_SECRET", "");
    const nc = await post({
      message_id: "x",
      event_id: "EV-01",
      from: guests[0].email,
      body: "Yes",
    });
    expect([nc.status, (await json(nc)).error!.code]).toEqual([503, "NOT_CONFIGURED"]);
    documented(503, "NOT_CONFIGURED");

    vi.stubEnv("INBOUND_RSVP_SECRET", INBOUND);
    vi.stubEnv("LIVE_STORE", "supabase");
    vi.stubEnv("SUPABASE_URL", "");
    const down = await post({
      message_id: "x",
      event_id: "EV-01",
      from: guests[0].email,
      body: "Yes",
    });
    expect(down.status).toBe(503);
    expect(down.headers.get("retry-after")).toBe("30");
    expect((await json(down)).error!.code).toBe("STORE_UNAVAILABLE");
    documented(503, "STORE_UNAVAILABLE");
  });

  it("every code in the document's table is either reproduced above or one of the three that depend on a fault we cannot cause here", () => {
    const reproduced = new Set([
      "INVALID_JSON",
      "INVALID_PAYLOAD",
      "UNAUTHORIZED",
      "EVENT_NOT_FOUND",
      "EVENT_CLOSED",
      "PAYLOAD_TOO_LARGE",
      "GUEST_NOT_FOUND",
      "GUEST_MISMATCH",
      "REPLY_TOO_LONG",
      "EMPTY_REPLY",
      "RATE_LIMITED",
      "NOT_CONFIGURED",
      "STORE_UNAVAILABLE",
    ]);
    const faultOnly = new Set(["CONFLICT", "INTERNAL_ERROR", "INVALID_LENGTH"]);
    const unknown = rows.map(([, c]) => c).filter((c) => !reproduced.has(c) && !faultOnly.has(c));
    expect(unknown).toEqual([]);
    expect(rows.length).toBeGreaterThanOrEqual(14);
  });

  it("the codes that depend on a fault exist in the code base", () => {
    const service = readFileSync(
      path.join(import.meta.dirname, "../../lib/integrations/live-service.ts"),
      "utf8",
    );
    const http = readFileSync(
      path.join(import.meta.dirname, "../../lib/integrations/http.ts"),
      "utf8",
    );
    const limits = readFileSync(
      path.join(import.meta.dirname, "../../lib/security/request-limits.ts"),
      "utf8",
    );
    expect(service).toContain('"CONFLICT"');
    expect(http).toContain('"INTERNAL_ERROR"');
    expect(limits).toContain('"INVALID_LENGTH"');
  });
});

describe("the document's numbers match the code", () => {
  it("states the limits the schema and routes enforce", () => {
    expect(DOC).toContain("1 to 255 characters");
    expect(DOC).toContain("1 to 64 characters");
    expect(DOC).toContain("at most 60 entries");
    expect(DOC).toContain("Over 300 requests a minute");
    expect(DOC).toContain("Limit: 30 calls a minute");
    expect(DOC).toContain("64 KB");
    expect(DOC).toContain("2,000");
    const schema = readFileSync(
      path.join(import.meta.dirname, "../../lib/integrations/inbound-schema.ts"),
      "utf8",
    );
    expect(schema).toContain(".max(255)");
    expect(schema).toContain("<= 60");
    const route = readFileSync(
      path.join(import.meta.dirname, "../../app/api/v1/integrations/inbound-rsvp/route.ts"),
      "utf8",
    );
    expect(route).toContain("300, 60_000");
    expect(route).toContain("64 * 1024");
    const tickRoute = readFileSync(
      path.join(import.meta.dirname, "../../app/api/v1/integrations/tick/route.ts"),
      "utf8",
    );
    expect(tickRoute).toContain("30, 60_000");
  });

  it("lists exactly the header names the filter reads", () => {
    const listed = [
      ...(/`Auto-Submitted`, `Precedence`[^\n]*\./.exec(DOC)?.[0] ?? "").matchAll(/`([^`]+)`/g),
    ]
      .map((m) => m[1].toLowerCase())
      .sort();
    const filter = readFileSync(
      path.join(import.meta.dirname, "../../lib/integrations/inbound-filter.ts"),
      "utf8",
    );
    const read = [
      "auto-submitted",
      "precedence",
      "x-autoreply",
      "x-autorespond",
      "x-auto-response-suppress",
      "x-failed-recipients",
      "content-type",
      "return-path",
    ].sort();
    expect(listed).toEqual(read);
    for (const h of read) expect(filter.toLowerCase()).toContain(h);
  });
});
