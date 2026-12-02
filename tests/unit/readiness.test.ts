import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/v1/integrations/readiness/route";
import {
  assessReadiness,
  configChecks,
  dnsChecks,
  senderDomain,
  type ReadinessEnv,
  type StoreStatus,
  type TxtResolver,
} from "@/lib/integrations/readiness";
import { LIVE_STORE_ENV } from "@/lib/integrations/runtime";
import { resetRateLimits } from "@/lib/security/rate-limit";

// Readiness: what the operator is told before live sending is switched on. Config checks are pure; DNS checks use a fake resolver; the route is called
// without ?dns=1 so nothing here touches public DNS. No email is sent and no secret may appear in any report.

const GOOD: ReadinessEnv = {
  EMAIL_SEND_MODE: "live",
  RESEND_API_KEY: "re_fixture_key_0123456789",
  RESEND_FROM_EMAIL: "Basil & Brass <events@sender.basilbrass-fixture.dev>",
  EMAIL_ALLOWLIST: "me@owner.basilbrass-fixture.dev",
  INBOUND_RSVP_SECRET: "fixture-inbound-secret-0123456789",
  LIVE_ADMIN_SECRET: "fixture-admin-secret-9876543210",
  LIVE_VIEW_SECRET: "fixture-view-secret-0123456789ab",
  TICK_ONLY_SECRET: "fixture-tick-only-secret-abcdef01",
  RESEND_WEBHOOK_SECRET: `whsec_${Buffer.from("fixture-webhook-key-0123456789").toString("base64")}`,
  REPLY_TO_EMAIL: "rsvp@replies.basilbrass-fixture.dev",
};
const STORE_OK: StoreStatus = { selected: true, urlOk: true, keyPresent: true };
const status = (env: ReadinessEnv, id: string, store: StoreStatus = STORE_OK) =>
  configChecks(env, store).find((c) => c.id === id)?.status;

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetRateLimits();
  fetchSpy = vi.fn(() => {
    throw new Error("network must not be used in tests");
  });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("configuration checks", () => {
  it("a complete configuration passes every required check, and still reports what is not built or not checked", async () => {
    const r = await assessReadiness(GOOD, { store: STORE_OK });
    expect(r.blockers).toEqual([]);
    expect(r.ready_for_live).toBe(true);
    expect(r.checks.find((c) => c.id === "delivery.bounce_complaint")?.status).toBe("pass");
    expect(r.checks.find((c) => c.id === "delivery.auto_reply_filter")?.status).toBe("pass");
    expect(r.not_checked.join(" ")).toMatch(/webhook_registered/);
    expect(r.not_checked.join(" ")).toMatch(/scheduler\.tick/);
    expect(r.not_checked.join(" ")).toMatch(/automation\.mailbox/);
    expect(r.not_checked.join(" ")).toMatch(/dns\.spf/);
    expect(r.not_checked.join(" ")).toMatch(/Verified in the Resend dashboard/);
    expect(r.not_checked.join(" ")).toMatch(/nothing has been sent/);
  });

  it.each([
    ["no API key", { RESEND_API_KEY: "" }, {}, "resend.api_key"],
    ["a key of the wrong shape", { RESEND_API_KEY: "sk-nope" }, {}, "resend.api_key"],
    ["no sender", { RESEND_FROM_EMAIL: "" }, {}, "resend.sender"],
    ["a placeholder sender", { RESEND_FROM_EMAIL: "events@example.com" }, {}, "resend.sender"],
    ["an empty allowlist", { EMAIL_ALLOWLIST: "" }, {}, "resend.allowlist"],
    ["no webhook signing secret", { RESEND_WEBHOOK_SECRET: "" }, {}, "delivery.bounce_complaint"],
    [
      "a webhook secret of the wrong shape",
      { RESEND_WEBHOOK_SECRET: "not-a-whsec" },
      {},
      "delivery.bounce_complaint",
    ],
    [
      "a placeholder reply address",
      { REPLY_TO_EMAIL: "rsvp@example.com" },
      {},
      "delivery.reply_to",
    ],
    ["no inbound secret", { INBOUND_RSVP_SECRET: "" }, {}, "secrets.inbound"],
    ["a short admin secret", { LIVE_ADMIN_SECRET: "short" }, {}, "secrets.admin"],
    ["memory storage", {}, { selected: false }, "storage.selected"],
    ["a malformed project URL", {}, { urlOk: false }, "storage.url"],
    ["no server-side storage credential", {}, { keyPresent: false }, "storage.service_key"],
  ])("flags %s as a blocker", async (_n, over, storeOver, id) => {
    const r = await assessReadiness({ ...GOOD, ...over }, { store: { ...STORE_OK, ...storeOver } });
    expect(r.blockers).toContain(id);
    expect(r.ready_for_live).toBe(false);
  });

  it("an unset reply address warns but does not block, and a set one names its domain only", async () => {
    const none = await assessReadiness({ ...GOOD, REPLY_TO_EMAIL: "" }, { store: STORE_OK });
    expect(none.checks.find((c) => c.id === "delivery.reply_to")?.status).toBe("warn");
    expect(none.blockers).not.toContain("delivery.reply_to");
    const set = await assessReadiness(GOOD, { store: STORE_OK });
    const detail = set.checks.find((c) => c.id === "delivery.reply_to")!.detail;
    expect(detail).toContain("@replies.basilbrass-fixture.dev");
    expect(detail).not.toContain("rsvp@");
  });

  it("warns, without blocking, about the wildcard allowlist and about simulated mode; a read-only secret equal to the operator secret is a blocker", async () => {
    expect(status({ ...GOOD, EMAIL_ALLOWLIST: "*" }, "resend.allowlist")).toBe("warn");
    const sim = await assessReadiness({ ...GOOD, EMAIL_SEND_MODE: "" }, { store: STORE_OK });
    expect(sim.checks.find((c) => c.id === "resend.mode")?.status).toBe("warn");
    expect(sim.ready_for_live).toBe(false); // not "live"
    const same = await assessReadiness(
      { ...GOOD, LIVE_VIEW_SECRET: GOOD.LIVE_ADMIN_SECRET },
      { store: STORE_OK },
    );
    expect(same.blockers).toContain("secrets.distinct");
  });

  it("never puts a secret or a key in the report", async () => {
    const text = JSON.stringify(
      await assessReadiness(GOOD, {
        store: STORE_OK,
        dns: async () => ["v=spf1 include:example ~all"],
      }),
    );
    for (const v of [
      GOOD.RESEND_API_KEY,
      GOOD.INBOUND_RSVP_SECRET,
      GOOD.LIVE_ADMIN_SECRET,
      GOOD.LIVE_VIEW_SECRET,
      GOOD.TICK_ONLY_SECRET,
    ])
      expect(text).not.toContain(v as string);
  });

  it("reads the sender domain from either sender variable", () => {
    expect(senderDomain(GOOD)).toBe("sender.basilbrass-fixture.dev");
    expect(senderDomain({ EMAIL_FROM: "x@y.dev" })).toBe("y.dev");
    expect(senderDomain({})).toBeNull();
  });
});

describe("DNS checks (fake resolver)", () => {
  const domain = "sender.basilbrass-fixture.dev";
  const records: Record<string, string[]> = {
    [`send.${domain}`]: ["v=spf1 include:amazonses.com ~all"],
    [`resend._domainkey.${domain}`]: ["p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC1234567890abcdef"],
    [`_dmarc.${domain}`]: ["v=DMARC1; p=quarantine; rua=mailto:d@x.dev"],
  };
  const resolver =
    (table: Record<string, string[]>, errors: Record<string, string> = {}): TxtResolver =>
    async (name) => {
      if (errors[name]) throw Object.assign(new Error(errors[name]), { code: errors[name] });
      if (table[name]) return table[name];
      throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
    };

  it("passes when SPF, DKIM and DMARC are published, and says what the DMARC policy is", async () => {
    const c = await dnsChecks(domain, resolver(records));
    expect(c.map((x) => [x.id, x.status])).toEqual([
      ["dns.spf", "pass"],
      ["dns.dkim", "pass"],
      ["dns.dmarc", "pass"],
    ]);
    expect(c[2].detail).toMatch(/quarantine/);
  });

  it("fails each missing record separately, and reports 'unknown' (not 'fail') when DNS itself could not be reached", async () => {
    const missing = await dnsChecks(domain, resolver({}));
    expect(missing.map((x) => x.status)).toEqual(["fail", "fail", "fail"]);
    const flaky = await dnsChecks(
      domain,
      resolver(
        {},
        {
          [domain]: "ETIMEOUT",
          [`send.${domain}`]: "ETIMEOUT",
          [`resend._domainkey.${domain}`]: "ESERVFAIL",
          [`_dmarc.${domain}`]: "ETIMEOUT",
        },
      ),
    );
    expect(flaky.map((x) => x.status)).toEqual(["unknown", "unknown", "unknown"]);
    const partial = await dnsChecks(
      domain,
      resolver({ [`_dmarc.${domain}`]: ["v=spf1 nonsense"] }),
    );
    expect(partial.map((x) => x.status)).toEqual(["fail", "fail", "fail"]); // a record of the wrong kind does not count
  });

  it("is included in the report only when asked, and blocks readiness when a record is missing", async () => {
    const without = await assessReadiness(GOOD, { store: STORE_OK });
    expect(without.checks.some((c) => c.area === "dns")).toBe(false);
    const withDns = await assessReadiness(GOOD, { store: STORE_OK, dns: resolver({}) });
    expect(withDns.blockers).toEqual(expect.arrayContaining(["dns.spf", "dns.dkim", "dns.dmarc"]));
    expect(withDns.ready_for_live).toBe(false);
    expect(
      (await assessReadiness(GOOD, { store: STORE_OK, dns: resolver(records) })).ready_for_live,
    ).toBe(true);
  });
});

describe("the readiness route", () => {
  const ADMIN = "fixture-admin-secret-9876543210";
  const call = (headers: Record<string, string> = {}) =>
    GET(
      new NextRequest("http://localhost/api/v1/integrations/readiness", { method: "GET", headers }),
    );

  it("needs the operator secret, and the read-only secret is not enough", async () => {
    vi.stubEnv("LIVE_ADMIN_SECRET", ADMIN);
    vi.stubEnv("LIVE_VIEW_SECRET", "fixture-view-secret-0123456789ab");
    expect((await call()).status).toBe(401);
    expect((await call({ authorization: "Bearer fixture-view-secret-0123456789ab" })).status).toBe(
      401,
    );
    vi.stubEnv("LIVE_ADMIN_SECRET", "");
    expect((await call({ authorization: "Bearer anything" })).status).toBe(503);
  });

  it("returns the report without looking at DNS by default, and leaks no secret", async () => {
    vi.stubEnv("LIVE_ADMIN_SECRET", ADMIN);
    vi.stubEnv("RESEND_API_KEY", "re_fixture_key_0123456789");
    vi.stubEnv(LIVE_STORE_ENV.key, "service-role-fixture-key-0123456789");
    const res = await call({ authorization: `Bearer ${ADMIN}` });
    expect(res.status).toBe(200);
    const text = await res.text();
    const j = JSON.parse(text);
    expect(j.data.checks.some((c: { area: string }) => c.area === "dns")).toBe(false);
    expect(j.data.checks.find((c: { id: string }) => c.id === "resend.api_key").status).toBe(
      "pass",
    );
    for (const v of [ADMIN, "re_fixture_key_0123456789", "service-role-fixture-key-0123456789"])
      expect(text).not.toContain(v);
  });
});
