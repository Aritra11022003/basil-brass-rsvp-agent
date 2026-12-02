import { describe, expect, it } from "vitest";
import { activateEvent, closeEvent, processReply } from "@/lib/rsvp/engine";
import { fallbackResult } from "@/lib/rsvp/fallback";
import type { EventConfig, GuestRecord } from "@/lib/rsvp/types";
import {
  AllowlistProvider,
  ResendEmailProvider,
  SIMULATED_FROM,
  SimulatedEmailProvider,
  createEmailProvider,
} from "@/lib/email/providers";
import {
  InMemoryDeliveryStore,
  backoffMs,
  enqueueOutbound,
  optedOutGuestIds,
  processDue,
} from "@/lib/email/outbox";
import type { EmailProvider, EmailRequest, SendResult } from "@/lib/email/types";

// Email delivery: provider selection, the Resend adapter, the outbox state machine, idempotency, retries and opt-out enforcement.
// NOTHING here reaches a network: Resend is exercised only through a scripted fake fetch, and every other provider is a fake.

const config: EventConfig = {
  eventId: "EV-E",
  eventName: "Mail Test",
  venueCapacity: 5,
  hostEmail: "host@example.com",
  reminderGapMinutes: 30,
  rsvpWindowMinutes: 120,
};
const guests: GuestRecord[] = [1, 2, 3].map((n) => ({
  guestId: `G${n}`,
  name: `Guest ${n}`,
  email: `g${n}@example.com`,
  vip: false,
  rowNumber: n + 1,
}));
const T0 = 1_800_000_000_000;
const fresh = () => activateEvent(config, guests, T0, "t");

class Recorder implements EmailProvider {
  readonly name = "simulated" as const;
  readonly live = false;
  sent: EmailRequest[] = [];
  constructor(private script: Array<SendResult> = []) {}
  async send(r: EmailRequest): Promise<SendResult> {
    this.sent.push(r);
    return (
      this.script.shift() ?? {
        ok: true,
        status: "simulated",
        providerMessageId: `rec:${r.idempotencyKey}`,
      }
    );
  }
}
const ctx = (
  provider: EmailProvider,
  now: number,
  over: Partial<Parameters<typeof processDue>[1]> = {},
) => ({
  provider,
  from: "from@example.com",
  now,
  suppressed: () => false,
  random: () => 1,
  ...over,
});
const noFetch = (() => {
  throw new Error("network must not be used");
}) as unknown as typeof fetch;

describe("provider selection: simulated unless every live condition holds", () => {
  it("defaults to simulated with no environment at all", () => {
    const c = createEmailProvider({});
    expect(c.mode).toBe("simulated");
    expect(c.provider.live).toBe(false);
    expect(c.from).toBe(SIMULATED_FROM);
  });
  it("EMAIL_SEND_MODE=live with anything missing stays simulated and says why (never a secret)", () => {
    for (const env of [
      { EMAIL_SEND_MODE: "live" },
      { EMAIL_SEND_MODE: "live", RESEND_API_KEY: "re_secret_123" },
      {
        EMAIL_SEND_MODE: "live",
        RESEND_API_KEY: "re_secret_123",
        EMAIL_ALLOWLIST: "a@example.com",
      },
      { EMAIL_SEND_MODE: "live", RESEND_API_KEY: "re_secret_123", EMAIL_FROM: "x@example.com" },
      {
        EMAIL_SEND_MODE: "live",
        RESEND_API_KEY: "  ",
        EMAIL_ALLOWLIST: "a@example.com",
        EMAIL_FROM: "x@example.com",
      },
      {
        EMAIL_SEND_MODE: "LIVE",
        RESEND_API_KEY: "re_secret_123",
        EMAIL_ALLOWLIST: "a@example.com",
        EMAIL_FROM: "x@example.com",
      },
    ]) {
      const c = createEmailProvider(env, noFetch);
      expect(c.mode, JSON.stringify(env)).toBe("simulated");
      expect(c.provider.live).toBe(false);
      expect(JSON.stringify(c.reasons)).not.toContain("re_secret_123");
    }
  });
  it("a key alone, without the mode switch, never enables live sending", () => {
    expect(
      createEmailProvider({
        RESEND_API_KEY: "re_x",
        EMAIL_ALLOWLIST: "a@example.com",
        EMAIL_FROM: "f@example.com",
      }).mode,
    ).toBe("simulated");
  });
  it("live mode is chosen only when all conditions hold, and is wrapped in the allowlist", async () => {
    const calls: unknown[] = [];
    const fetchImpl = (async (...a: unknown[]) => {
      calls.push(a);
      return new Response(JSON.stringify({ id: "re_msg_1" }), { status: 200 });
    }) as unknown as typeof fetch;
    const c = createEmailProvider(
      {
        EMAIL_SEND_MODE: "live",
        RESEND_API_KEY: "re_k",
        EMAIL_ALLOWLIST: "ok@example.com",
        EMAIL_FROM: "f@example.com",
      },
      fetchImpl,
    );
    expect(c.mode).toBe("live");
    expect(c.provider.live).toBe(true);
    const blocked = await c.provider.send({
      to: "stranger@example.com",
      from: c.from,
      subject: "s",
      body: "b",
      idempotencyKey: "k1",
      kind: "invitation",
    });
    expect(blocked).toMatchObject({ ok: false, retryable: false, code: "NOT_ALLOWLISTED" });
    expect(calls).toHaveLength(0); // the allowlist stopped it before any request
    const ok = await c.provider.send({
      to: "OK@example.com",
      from: c.from,
      subject: "s",
      body: "b",
      idempotencyKey: "k2",
      kind: "invitation",
    });
    expect(ok).toMatchObject({ ok: true, status: "sent", providerMessageId: "re_msg_1" });
    expect(calls).toHaveLength(1);
  });
});

describe("simulated provider", () => {
  it("makes no network call and never reports a message as sent", async () => {
    const r = await new SimulatedEmailProvider().send({
      to: "a@example.com",
      from: "f",
      subject: "s",
      body: "b",
      idempotencyKey: "k",
      kind: "invitation",
    });
    expect(r).toEqual({ ok: true, status: "simulated", providerMessageId: "sim:k" });
  });
});

describe("Resend adapter (fake fetch only)", () => {
  const req: EmailRequest = {
    to: "a@example.com",
    from: "f@example.com",
    subject: "Subj",
    body: "Body",
    idempotencyKey: "EV:1",
    kind: "invitation",
  };
  const run = async (res: Response | Error) => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      if (res instanceof Error) throw res;
      return res;
    }) as unknown as typeof fetch;
    const result = await new ResendEmailProvider("re_key", fetchImpl).send(req);
    return { result, seen: seen as unknown as { url: string; init: RequestInit } | null };
  };
  it("sends the documented request with the idempotency key, plain text only, and the key in a header", async () => {
    const { result, seen } = await run(
      new Response(JSON.stringify({ id: "re_1" }), { status: 200 }),
    );
    expect(result).toMatchObject({ ok: true, status: "sent", providerMessageId: "re_1" });
    expect(seen?.url).toBe("https://api.resend.com/emails");
    const h = seen?.init.headers as Record<string, string>;
    expect(h["idempotency-key"]).toBe("EV:1");
    expect(h.authorization).toBe("Bearer re_key");
    expect(JSON.parse(String(seen?.init.body))).toEqual({
      from: "f@example.com",
      to: ["a@example.com"],
      subject: "Subj",
      text: "Body",
    });
    expect(String(seen?.url)).not.toContain("re_key");
  });
  it.each([
    [429, true],
    [409, true],
    [500, true],
    [503, true],
    [400, false],
    [401, false],
    [403, false],
    [422, false],
  ])("status %i retryable=%s", async (status, retryable) => {
    const { result } = await run(new Response("{}", { status }));
    expect(result).toMatchObject({ ok: false, retryable, code: `HTTP_${status}` });
  });
  it("network errors and timeouts are retryable; a success without an id is not trusted", async () => {
    expect((await run(new TypeError("fetch failed"))).result).toMatchObject({
      ok: false,
      retryable: true,
      code: "NETWORK",
    });
    expect((await run(Object.assign(new Error("a"), { name: "AbortError" }))).result).toMatchObject(
      { ok: false, retryable: true, code: "TIMEOUT" },
    );
    expect((await run(new Response("{}", { status: 200 }))).result).toMatchObject({
      ok: false,
      code: "BAD_PROVIDER_RESPONSE",
    });
  });
});

describe("outbox: idempotency", () => {
  it("creates exactly one record per outbound message however often it is enqueued", async () => {
    const state = fresh();
    const store = new InMemoryDeliveryStore();
    const first = await enqueueOutbound(state, store, T0);
    expect(first).toBe(guests.length);
    expect(await enqueueOutbound(state, store, T0 + 1000)).toBe(0);
    expect(await store.list("EV-E")).toHaveLength(guests.length);
  });
  it("delivers each message once even if processing runs twice", async () => {
    const store = new InMemoryDeliveryStore();
    await enqueueOutbound(fresh(), store, T0);
    const p = new Recorder();
    const a = await processDue(store, ctx(p, T0));
    const b = await processDue(store, ctx(p, T0 + 1));
    expect(a.simulated).toBe(3);
    expect(b.attempted).toBe(0);
    expect(p.sent).toHaveLength(3);
    expect(new Set(p.sent.map((s) => s.idempotencyKey)).size).toBe(3);
  });
  it("a crash after claiming leaves a lease that expires and is retried with the SAME idempotency key", async () => {
    const store = new InMemoryDeliveryStore();
    await enqueueOutbound(fresh(), store, T0);
    const [r] = await store.listDue(T0, 1);
    await store.put({ ...r, state: "sending", attempts: 1, dueAt: T0 + 60_000 }); // a worker claimed it, then died
    const p = new Recorder();
    expect((await processDue(store, ctx(p, T0 + 30_000, { limit: 1 }))).attempted).toBe(1); // another message, not the leased one
    expect(p.sent.some((s) => s.idempotencyKey === r.key)).toBe(false);
    await processDue(store, ctx(p, T0 + 61_000));
    expect(p.sent.filter((s) => s.idempotencyKey === r.key)).toHaveLength(1);
    expect((await store.get(r.key))?.attempts).toBe(2);
  });
});

describe("outbox: retries and failure tracking", () => {
  it("backs off exponentially with jitter and caps at one hour", () => {
    expect(backoffMs(1, () => 1)).toBe(30_000);
    expect(backoffMs(2, () => 1)).toBe(60_000);
    expect(backoffMs(3, () => 1)).toBe(120_000);
    expect(backoffMs(20, () => 1)).toBe(3_600_000);
    expect(backoffMs(2, () => 0)).toBe(30_000);
  });
  it("retries a transient failure later, then succeeds", async () => {
    const store = new InMemoryDeliveryStore();
    await enqueueOutbound(fresh(), store, T0);
    const p = new Recorder([
      { ok: false, retryable: true, code: "HTTP_503", message: "down" },
      { ok: false, retryable: true, code: "HTTP_503", message: "down" },
      { ok: false, retryable: true, code: "HTTP_503", message: "down" },
    ]);
    const first = await processDue(store, ctx(p, T0, { limit: 3 }));
    expect(first.retried).toBe(3);
    const rec = (await store.list("EV-E")).find((r) => r.attempts === 1)!;
    expect(rec.state).toBe("queued");
    expect(rec.dueAt).toBeGreaterThan(T0);
    expect(rec.lastError).toMatch(/HTTP_503/);
    expect((await processDue(store, ctx(p, T0 + 1000))).attempted).toBe(0); // not due yet
    const later = await processDue(store, ctx(p, T0 + 31_000));
    expect(later.simulated).toBe(3);
  });
  it("gives up after the attempt limit and records the error; permanent errors fail at once", async () => {
    const store = new InMemoryDeliveryStore();
    await enqueueOutbound(fresh(), store, T0);
    const always = new Recorder(
      Array(40).fill({ ok: false, retryable: true, code: "TIMEOUT", message: "slow" }),
    );
    let t = T0;
    for (let i = 0; i < 8; i += 1) {
      await processDue(store, ctx(always, t, { maxAttempts: 3 }));
      t += 3_600_000;
    }
    const rows = await store.list("EV-E");
    expect(rows.every((r) => r.state === "failed" && r.attempts === 3)).toBe(true);
    expect(always.sent).toHaveLength(9);

    const store2 = new InMemoryDeliveryStore();
    await enqueueOutbound(fresh(), store2, T0);
    const perm = new Recorder(
      Array(3).fill({ ok: false, retryable: false, code: "HTTP_422", message: "bad address" }),
    );
    const s = await processDue(store2, ctx(perm, T0));
    expect(s.failed).toBe(3);
    expect((await store2.list("EV-E"))[0].attempts).toBe(1);
  });
  it("an allowlist refusal is recorded as suppressed, not failed or retried", async () => {
    const store = new InMemoryDeliveryStore();
    await enqueueOutbound(fresh(), store, T0);
    const p = new AllowlistProvider(new Recorder(), ["nobody@example.com"]);
    const s = await processDue(store, ctx(p, T0));
    expect(s.suppressed).toBe(3);
    expect(
      (await store.list("EV-E")).every(
        (r) => r.state === "suppressed" && r.lastError === "NOT_ALLOWLISTED",
      ),
    ).toBe(true);
  });
});

describe("opt-out enforcement (defence in depth on top of the engine)", () => {
  it("a guest who opts out while messages are queued receives none of them; the host still does", async () => {
    let state = fresh();
    const store = new InMemoryDeliveryStore();
    await enqueueOutbound(state, store, T0);
    const r = await processReply(
      state,
      { from: "g1@example.com", body: "Please stop emailing me" },
      async (m) => fallbackResult(m),
      T0 + 1000,
    );
    state = r.state;
    expect(optedOutGuestIds(state).has("G1")).toBe(true);
    const closed = closeEvent(state, T0 + 3_600_000).state;
    await enqueueOutbound(closed, store, T0 + 3_600_000);
    const out = optedOutGuestIds(closed);
    const p = new Recorder();
    await processDue(
      store,
      ctx(p, T0 + 3_600_000, { suppressed: (rec) => rec.guestId !== null && out.has(rec.guestId) }),
    );
    expect(p.sent.some((s) => s.to === "g1@example.com")).toBe(false);
    expect(p.sent.some((s) => s.to === "g2@example.com")).toBe(true);
    expect(p.sent.some((s) => s.to === "host@example.com")).toBe(true); // closure report to the host
    expect((await store.list("EV-E")).find((x) => x.to === "g1@example.com")?.state).toBe(
      "suppressed",
    );
  });
});

describe("real sending is impossible from this test file", () => {
  it("the simulated default never touches fetch", async () => {
    const choice = createEmailProvider({ EMAIL_SEND_MODE: "live" }, noFetch);
    const store = new InMemoryDeliveryStore();
    await enqueueOutbound(fresh(), store, T0);
    const s = await processDue(store, ctx(choice.provider, T0));
    expect(s.simulated).toBe(3);
    expect(s.sent).toBe(0);
  });
});
