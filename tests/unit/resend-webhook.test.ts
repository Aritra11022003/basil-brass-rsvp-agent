import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as webhook } from "@/app/api/v1/integrations/resend-webhook/route";
import { parseResendEvent } from "@/lib/integrations/provider-webhook";
import { buildLiveDeps } from "@/lib/integrations/runtime";
import { resetRateLimits } from "@/lib/security/rate-limit";

// Resend's bounce / complaint webhook: signature verification, the mapping from event types to the suppression policy, and exactly-once application.
// Signatures are computed here the way Svix does. No network, no provider.

const KEY = Buffer.from("fixture-webhook-signing-key-0123456789").toString("base64");
const SECRET = `whsec_${KEY}`;
const NOW = 1_800_000_000_000;
const URL_ = "http://localhost/api/v1/integrations/resend-webhook";

function sign(id: string, ts: number, body: string, secret = SECRET) {
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  return `v1,${createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64")}`;
}
async function send(
  payload: unknown,
  opts: {
    id?: string;
    ts?: number;
    secret?: string;
    raw?: string;
    skip?: Array<"id" | "ts" | "sig">;
  } = {},
) {
  const id = opts.id ?? `msg_${Math.random().toString(36).slice(2)}`;
  const ts = opts.ts ?? Math.floor(NOW / 1000);
  const body = opts.raw ?? JSON.stringify(payload);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (!opts.skip?.includes("id")) headers["svix-id"] = id;
  if (!opts.skip?.includes("ts")) headers["svix-timestamp"] = String(ts);
  if (!opts.skip?.includes("sig"))
    headers["svix-signature"] = sign(id, ts, body, opts.secret ?? SECRET);
  return webhook(new NextRequest(URL_, { method: "POST", body, headers }));
}
const bounced = (to: string | string[], type: string, extra: Record<string, unknown> = {}) => ({
  type: "email.bounced",
  created_at: new Date(NOW).toISOString(),
  data: {
    email_id: "re_123",
    to,
    bounce: {
      type,
      subType: "General",
      message: `The recipient ${Array.isArray(to) ? to[0] : to} bounced`,
    },
    ...extra,
  },
});
const ops = () => buildLiveDeps().ops;
const suppressed = async (a: string) => (await ops().checkSuppressed([a], NOW))[0];

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetRateLimits();
  (globalThis as { __bbLiveStores?: unknown }).__bbLiveStores = undefined;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("RESEND_WEBHOOK_SECRET", SECRET);
  fetchSpy = vi.fn(() => {
    throw new Error("network must not be used in tests");
  });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("authentication", () => {
  it("answers 503 when no signing secret (or one of the wrong shape) is configured, and nothing is applied", async () => {
    for (const v of ["", "not-a-whsec-secret", "whsec_"]) {
      vi.stubEnv("RESEND_WEBHOOK_SECRET", v);
      const res = await send(bounced("a@guests.example-guest.dev", "Permanent"));
      expect(res.status).toBe(503);
    }
    expect(await suppressed("a@guests.example-guest.dev")).toBeUndefined();
  });

  it.each([
    ["a missing signature", { skip: ["sig"] as Array<"sig"> }],
    ["a missing id", { skip: ["id"] as Array<"id"> }],
    ["a missing timestamp", { skip: ["ts"] as Array<"ts"> }],
    [
      "a signature made with another secret",
      { secret: `whsec_${Buffer.from("another-secret-another-secret-1234").toString("base64")}` },
    ],
    ["a stale timestamp (older than five minutes)", { ts: Math.floor(NOW / 1000) - 3600 }],
    ["a timestamp from the future", { ts: Math.floor(NOW / 1000) + 3600 }],
  ])("rejects %s with 401 and applies nothing", async (_n, opts) => {
    const res = await send(bounced("victim@guests.example-guest.dev", "Permanent"), opts);
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHORIZED");
    expect(await suppressed("victim@guests.example-guest.dev")).toBeUndefined();
  });

  it("rejects a body that was changed after signing", async () => {
    const original = JSON.stringify(bounced("victim@guests.example-guest.dev", "Permanent"));
    const id = "msg_tamper";
    const sig = sign(id, Math.floor(NOW / 1000), original);
    const res = await webhook(
      new NextRequest(URL_, {
        method: "POST",
        body: original.replace("victim", "someone-else"),
        headers: {
          "svix-id": id,
          "svix-timestamp": String(Math.floor(NOW / 1000)),
          "svix-signature": sig,
        },
      }),
    );
    expect(res.status).toBe(401);
  });

  it("accepts a header listing several signatures when one is valid, and bounds the body size", async () => {
    const body = JSON.stringify(bounced("multi@guests.example-guest.dev", "Permanent"));
    const id = "msg_multi";
    const ts = Math.floor(NOW / 1000);
    const res = await webhook(
      new NextRequest(URL_, {
        method: "POST",
        body,
        headers: {
          "svix-id": id,
          "svix-timestamp": String(ts),
          "svix-signature": `v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= ${sign(id, ts, body)}`,
        },
      }),
    );
    expect(res.status).toBe(200);
    const big = await send(null, { raw: JSON.stringify({ pad: "x".repeat(300_000) }) });
    expect(big.status).toBe(413);
  });
});

describe("the suppression policy", () => {
  it("a permanent bounce suppresses the address for good, matched case-insensitively", async () => {
    const res = await send(bounced(["Hard.Bounce@Guests.Example-Guest.dev"], "Permanent"));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({
      applied: true,
      duplicate: false,
      type: "hard_bounce",
      suppressed_permanent: 1,
    });
    expect(await suppressed("hard.bounce@guests.example-guest.dev")).toMatchObject({
      kind: "hard_bounce",
      untilMs: null,
    });
    expect(
      await ops().checkSuppressed(
        ["hard.bounce@guests.example-guest.dev"],
        NOW + 5 * 365 * 86_400_000,
      ),
    ).toHaveLength(1);
  });

  it("a complaint suppresses permanently and outranks a bounce", async () => {
    await send(bounced("c@guests.example-guest.dev", "Permanent"));
    await send({
      type: "email.complained",
      created_at: new Date(NOW).toISOString(),
      data: { email_id: "re_9", to: ["c@guests.example-guest.dev"] },
    });
    expect(await suppressed("c@guests.example-guest.dev")).toMatchObject({
      kind: "complaint",
      untilMs: null,
    });
    await send(bounced("c@guests.example-guest.dev", "Permanent"));
    expect((await suppressed("c@guests.example-guest.dev"))?.kind).toBe("complaint");
  });

  it("the provider's own suppression event is treated as permanent", async () => {
    await send({
      type: "email.suppressed",
      created_at: new Date(NOW).toISOString(),
      data: { email_id: "re_s", to: "s@guests.example-guest.dev" },
    });
    expect(await suppressed("s@guests.example-guest.dev")).toMatchObject({
      kind: "provider_suppressed",
      untilMs: null,
    });
  });

  it.each(["Transient", "Undetermined", "SomethingNew"])(
    "a %s bounce is a strike, not a permanent suppression; three suppress for 72 hours",
    async (type) => {
      const a = "soft@guests.example-guest.dev";
      for (let i = 1; i <= 2; i += 1) {
        const r = (await (await send(bounced(a, type))).json()).data;
        expect(r).toMatchObject({ type: "soft_bounce", suppressed_permanent: 0, soft_strikes: 1 });
        expect(await suppressed(a)).toBeUndefined();
      }
      const third = (await (await send(bounced(a, type))).json()).data;
      expect(third.suppressed_temporary).toBe(1);
      expect(await suppressed(a)).toMatchObject({
        kind: "soft_bounce_limit",
        untilMs: NOW + 72 * 3_600_000,
      });
      expect(await ops().checkSuppressed([a], NOW + 73 * 3_600_000)).toEqual([]); // expires by itself
    },
  );

  it("a bounce with no classification is treated as soft (it is not proof the mailbox is gone)", async () => {
    const res = await send({
      type: "email.bounced",
      created_at: new Date(NOW).toISOString(),
      data: { to: ["u@guests.example-guest.dev"] },
    });
    expect((await res.json()).data.type).toBe("soft_bounce");
    expect(await suppressed("u@guests.example-guest.dev")).toBeUndefined();
  });

  it("a delayed delivery is noted and changes nothing", async () => {
    const res = await send({
      type: "email.delivery_delayed",
      created_at: new Date(NOW).toISOString(),
      data: { to: ["d@guests.example-guest.dev"] },
    });
    expect((await res.json()).data).toMatchObject({
      type: "note",
      suppressed_permanent: 0,
      soft_strikes: 0,
    });
    expect(await suppressed("d@guests.example-guest.dev")).toBeUndefined();
  });

  it("the same webhook delivered again (same svix-id) is applied once", async () => {
    const payload = bounced("dup@guests.example-guest.dev", "Transient");
    expect((await (await send(payload, { id: "msg_same" })).json()).data).toMatchObject({
      applied: true,
      soft_strikes: 1,
    });
    const again = (await (await send(payload, { id: "msg_same" })).json()).data;
    expect(again).toMatchObject({ applied: false, duplicate: true, soft_strikes: 0 });
    // a third distinct event is only the SECOND strike: the replay did not count
    expect((await (await send(payload)).json()).data.soft_strikes).toBe(1);
    expect(await suppressed("dup@guests.example-guest.dev")).toBeUndefined();
  });

  it("event types we do not act on are acknowledged (so the provider stops retrying), and applying them changes nothing", async () => {
    for (const type of [
      "email.delivered",
      "email.opened",
      "email.clicked",
      "email.sent",
      "contact.created",
    ]) {
      const res = await send({
        type,
        created_at: new Date(NOW).toISOString(),
        data: { to: ["n@guests.example-guest.dev"] },
      });
      expect(res.status).toBe(200);
      expect((await res.json()).data).toMatchObject({ applied: false, reason: "ignored" });
    }
    expect(await suppressed("n@guests.example-guest.dev")).toBeUndefined();
  });

  it("a signed but malformed body is a 400, and a signed body that is not JSON is a 400", async () => {
    expect((await send({ nope: true })).status).toBe(400);
    expect((await send(null, { raw: "{{ not json" })).status).toBe(400);
  });

  it("never echoes an address in its answer", async () => {
    const text = await (
      await send(bounced("private.person@guests.example-guest.dev", "Permanent"))
    ).text();
    expect(text).not.toMatch(/private\.person|@/);
  });
});

describe("parsing", () => {
  it("maps every documented shape, ignores addresses beyond 20, and never keeps the provider's free text", () => {
    const r = parseResendEvent(
      "evt_1",
      bounced(
        Array.from({ length: 30 }, (_, i) => `a${i}@x.dev`),
        "Permanent",
      ),
      NOW,
    );
    expect(r.ok && r.event.addresses).toHaveLength(20);
    expect(r.ok && r.event.detail).toBe("permanent bounce: General");
    expect(r.ok && JSON.stringify(r.event)).not.toContain("bounced");
    expect(parseResendEvent("e", { type: "email.bounced", data: { to: [] } }, NOW)).toMatchObject({
      ok: true,
      event: { type: "soft_bounce", addresses: [], at: NOW },
    });
    expect(parseResendEvent("e", "nope", NOW)).toEqual({ ok: false, reason: "malformed" });
    expect(parseResendEvent("e", { type: "email.opened", data: {} }, NOW)).toEqual({
      ok: false,
      reason: "ignored",
    });
  });
});
