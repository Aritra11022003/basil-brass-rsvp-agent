import { deflateRawSync, crc32 } from "node:zlib";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as enginePost } from "@/app/api/v1/engine/[action]/route";
import { POST as parsePost } from "@/app/api/v1/workbook/parse/route";
import { POST as interpretPost } from "@/app/api/v1/interpret/route";
import { checkBodyLength } from "@/lib/security/request-limits";
import { resetRateLimits } from "@/lib/security/rate-limit";
import { inspectZip, ZIP_LIMITS } from "@/lib/rsvp/zip-guard";
import { parseWorkbookBuffer, buildSampleWorkbook } from "@/lib/rsvp/workbook";
import { parseEventState } from "@/lib/rsvp/state-validate";
import { activateEvent, closeEvent, processReply } from "@/lib/rsvp/engine";
import { fallbackResult } from "@/lib/rsvp/fallback";
import type { EventConfig, GuestRecord } from "@/lib/rsvp/types";

beforeEach(() => resetRateLimits());

// ---- minimal ZIP writer, to forge hostile archives --------------------------------------------------------------------

interface Entry {
  name: string;
  data: Buffer;
  method?: 0 | 8;
  flags?: number;
  declaredUncompressed?: number;
  declaredCompressed?: number;
}
function zip(entries: Entry[], eocdOverrides: { count?: number } = {}): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const method = e.method ?? 8;
    const body = method === 8 ? deflateRawSync(e.data) : e.data;
    const name = Buffer.from(e.name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(e.flags ?? 0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(e.data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(e.flags ?? 0, 8);
    cen.writeUInt16LE(method, 10);
    cen.writeUInt32LE(crc32(e.data), 16);
    cen.writeUInt32LE(e.declaredCompressed ?? body.length, 20);
    cen.writeUInt32LE(e.declaredUncompressed ?? e.data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    parts.push(local, name, body);
    central.push(cen, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(eocdOverrides.count ?? entries.length, 8);
  eocd.writeUInt16LE(eocdOverrides.count ?? entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, eocd]));
}

describe("zip bomb protection", () => {
  it("refuses a small archive that would inflate to 120 MB, quickly and before the Excel library runs", async () => {
    const bomb = zip([{ name: "xl/worksheets/sheet1.xml", data: Buffer.alloc(120 * 1024 * 1024) }]);
    expect(bomb.byteLength).toBeLessThan(400 * 1024); // a few hundred KB on the wire
    const started = performance.now();
    const r = await parseWorkbookBuffer(bomb);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(r.ok).toBe(false);
    expect(r.issues[0].code).toBe("unsafe_archive");
    expect(r.issues[0].message).toMatch(/cannot be processed safely/);
  });

  it("refuses an implausible compression ratio, ZIP64 markers, encryption and too many files", () => {
    const ratio = zip([{ name: "a.xml", data: Buffer.alloc(30 * 1024 * 1024) }]);
    expect(inspectZip(ratio)).toMatchObject({ ok: false });
    const zip64 = zip([{ name: "a", data: Buffer.from("x"), declaredUncompressed: 0xffffffff }]);
    expect(inspectZip(zip64)).toMatchObject({ ok: false, reason: expect.stringMatching(/ZIP64/) });
    const enc = zip([{ name: "a", data: Buffer.from("x"), flags: 1 }]);
    expect(inspectZip(enc)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/encrypted/),
    });
    const many = zip(
      Array.from({ length: ZIP_LIMITS.maxEntries + 1 }, (_, i) => ({
        name: `f${i}`,
        data: Buffer.from("x"),
      })),
    );
    expect(inspectZip(many)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/more than/),
    });
  });

  it("refuses a lie about the number of entries, truncation and garbage without throwing", () => {
    const real = zip([{ name: "a", data: Buffer.from("hello") }]);
    expect(inspectZip(zip([{ name: "a", data: Buffer.from("x") }], { count: 5 })).ok).toBe(false);
    expect(inspectZip(real.slice(0, real.length - 10)).ok).toBe(false);
    expect(inspectZip(new Uint8Array(10)).ok).toBe(false);
    expect(inspectZip(new Uint8Array(5000).fill(0x50)).ok).toBe(false);
  });

  it("still accepts genuine workbooks, including 5,000 guests", async () => {
    for (const n of [1, 500, 5000]) {
      const r = await parseWorkbookBuffer(new Uint8Array(await buildSampleWorkbook({ guests: n })));
      expect(r.ok, `${n} guests`).toBe(true);
      expect(r.guests).toHaveLength(n);
    }
  }, 60_000);
});

// ---- request size enforcement -----------------------------------------------------------------------------------------

describe("request size enforcement", () => {
  it("requires a declared, bounded Content-Length", () => {
    const h = (v: string | null) => ({ get: () => v });
    expect(checkBodyLength(h(null), 100)).toMatchObject({ status: 411 });
    expect(checkBodyLength(h("abc"), 100)).toMatchObject({ status: 411 });
    expect(checkBodyLength(h("-5"), 100)).toMatchObject({ status: 411 });
    expect(checkBodyLength(h("101"), 100)).toMatchObject({ status: 413 });
    expect(checkBodyLength(h("100"), 100)).toBeNull();
  });

  const url = (p: string) => `http://localhost${p}`;

  it("engine, parse and interpret routes refuse a body that declares no size or too much", async () => {
    const noLen = (p: string, body: string) =>
      new NextRequest(url(p), {
        method: "POST",
        body,
        headers: { "content-type": "application/json" },
      });
    const e = await enginePost(noLen("/api/v1/engine/close", "{}"), {
      params: Promise.resolve({ action: "close" }),
    });
    expect(e.status).toBe(411);
    const p = await parsePost(
      new NextRequest(url("/api/v1/workbook/parse"), {
        method: "POST",
        body: "x",
        headers: {
          "content-type": "multipart/form-data; boundary=x",
          "sec-fetch-site": "same-origin",
        },
      }),
    );
    expect(p.status).toBe(411);
    const i = await interpretPost(
      new NextRequest(url("/api/v1/interpret"), {
        method: "POST",
        body: "{}",
        headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" },
      }),
    );
    expect(i.status).toBe(411);
    const big = await enginePost(
      new NextRequest(url("/api/v1/engine/close"), {
        method: "POST",
        body: "{}",
        headers: { "content-type": "application/json", "content-length": String(50 * 1024 * 1024) },
      }),
      { params: Promise.resolve({ action: "close" }) },
    );
    expect(big.status).toBe(413);
    const bigInterpret = await interpretPost(
      new NextRequest(url("/api/v1/interpret"), {
        method: "POST",
        body: "{}",
        headers: {
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
          "content-length": "99999",
        },
      }),
    );
    expect(bigInterpret.status).toBe(413);
  });

  it("never echoes internals in an error body", async () => {
    const res = await enginePost(
      new NextRequest(url("/api/v1/engine/close"), {
        method: "POST",
        body: "not json",
        headers: { "content-length": "8" },
      }),
      { params: Promise.resolve({ action: "close" }) },
    );
    const text = JSON.stringify(await res.json());
    expect(text).not.toMatch(/at \w+|node_modules|stack|\/Users\//i);
  });
});

// ---- forged or tampered state -----------------------------------------------------------------------------------------

const MIN = 60_000;
const T0 = 1_800_000_000_000;
const EVENT: EventConfig = {
  eventId: "EV-S",
  eventName: "Sec",
  venueCapacity: 3,
  hostEmail: "host@example.com",
  reminderGapMinutes: 15,
  rsvpWindowMinutes: 45,
};
const guests: GuestRecord[] = [1, 2, 3].map((n) => ({
  guestId: `G${n}`,
  name: `Guest ${n}`,
  email: `g${n}@example.com`,
  vip: n === 3,
  rowNumber: n + 1,
}));
const fresh = () => activateEvent(EVENT, guests, T0, "sec");
const interpret = async (m: string) => fallbackResult(m);

describe("forged or tampered state is rejected or harmless", () => {
  it("rejects wrong types, out-of-range numbers, oversized strings and unknown enums", () => {
    const base = JSON.parse(JSON.stringify(fresh()));
    const mutate = (fn: (s: typeof base) => void) => {
      const s = JSON.parse(JSON.stringify(base));
      fn(s);
      return parseEventState(s).ok;
    };
    expect(mutate(() => undefined)).toBe(true);
    expect(mutate((s) => (s.config.venueCapacity = -1))).toBe(false);
    expect(mutate((s) => (s.config.venueCapacity = 1e9))).toBe(false);
    expect(mutate((s) => (s.guests[0].plusOnes = 500))).toBe(false);
    expect(mutate((s) => (s.guests[0].status = "ADMIN"))).toBe(false);
    expect(mutate((s) => (s.guests[0].guest.name = "x".repeat(10_000)))).toBe(false);
    expect(mutate((s) => (s.messages[0].body = "x".repeat(50_000)))).toBe(false);
    expect(mutate((s) => (s.messages[0].kind = "root"))).toBe(false);
    expect(mutate((s) => (s.guests[0].clarificationsSent = 99))).toBe(false);
    expect(mutate((s) => (s.guests[1].guest.guestId = s.guests[0].guest.guestId))).toBe(false);
    expect(mutate((s) => (s.version = 2))).toBe(false);
    expect(mutate((s) => ((s as { guests: unknown }).guests = "no"))).toBe(false);
    expect(mutate((s) => (s.closed = true))).toBe(false);
  });

  it("strips unknown and prototype-polluting keys instead of passing them to the engine", () => {
    const polluted = JSON.parse(
      JSON.stringify(fresh()).replace(
        /^\{/,
        '{"__proto__":{"admin":true},"constructor":{"x":1},"extra":"x",',
      ),
    );
    const r = parseEventState(polluted);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect((r.state as unknown as Record<string, unknown>).extra).toBeUndefined();
      expect(({} as Record<string, unknown>).admin).toBeUndefined();
    }
  });

  it("a tampered state can only change the caller's own result: the engine still enforces capacity and rules", async () => {
    // A caller who forges party sizes up to the schema maximum still cannot exceed capacity in the allocation.
    const s = JSON.parse(JSON.stringify(fresh()));
    for (const g of s.guests) {
      g.status = "CONFIRMED";
      g.plusOnes = 10;
      g.confirmedSeq = 1;
    }
    const checked = parseEventState(s);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    const closed = closeEvent(checked.state, T0 + 50 * MIN).state;
    expect(closed.report!.allocatedHeadcount).toBeLessThanOrEqual(EVENT.venueCapacity);
  });
});

// ---- identity, replay, isolation --------------------------------------------------------------------------------------

describe("sender identity, replay and isolation", () => {
  it("matches the sender address exactly (case-insensitively) and rejects near-misses without changing state", async () => {
    const s = fresh();
    for (const from of [
      "g1@example.com.evil.test",
      "g1@example.co",
      " g1@example.com x",
      "G1@EXAMPLE.COM\u0000",
      "g1+tag@example.com",
      "g1@example.com,g2@example.com",
    ]) {
      const r = await processReply(s, { from, body: "yes" }, interpret, T0 + MIN);
      expect(r.outcome.ok, from).toBe(false);
      expect(r.state.guests).toEqual(s.guests);
    }
    const upper = await processReply(
      s,
      { from: "G1@EXAMPLE.COM", body: "yes" },
      interpret,
      T0 + MIN,
    );
    expect(upper.state.guests[0].status).toBe("CONFIRMED");
  });

  it("an explicit guest_id cannot be combined with another guest's address", async () => {
    const r = await processReply(
      fresh(),
      { from: "g2@example.com", guestId: "G1", body: "yes" },
      interpret,
      T0 + MIN,
    );
    expect(r.outcome.code).toBe("unknown_guest");
    expect(r.state.guests.every((g) => g.status === "INVITED")).toBe(true);
  });

  it("replaying the same reply changes nothing and sends nothing", async () => {
    const first = await processReply(
      fresh(),
      { from: "g1@example.com", body: "Yes, bringing my wife" },
      interpret,
      T0 + MIN,
    );
    const again = await processReply(
      first.state,
      { from: "g1@example.com", body: "  yes, bringing my wife " },
      interpret,
      T0 + 2 * MIN,
    );
    expect(again.outcome.code).toBe("duplicate_reply");
    expect(again.state.guests[0]).toMatchObject({
      status: "CONFIRMED",
      plusOnes: 1,
      confirmedSeq: first.state.guests[0].confirmedSeq,
    });
    expect(again.state.messages.filter((m) => m.direction === "outbound")).toHaveLength(
      first.state.messages.filter((m) => m.direction === "outbound").length,
    );
  });

  it("two events never share data: engine calls are pure and responses contain only the caller's own state", async () => {
    const a = fresh();
    const b = activateEvent(
      { ...EVENT, eventId: "EV-B" },
      guests.map((g) => ({ ...g, email: `b-${g.email}` })),
      T0,
      "b",
    );
    const ra = await processReply(
      a,
      { from: "g1@example.com", body: "Yes, party of 3" },
      interpret,
      T0 + MIN,
    );
    expect(JSON.stringify(ra.state)).not.toContain("b-g1@example.com");
    expect(JSON.stringify(b)).not.toContain("Yes, party of 3");
    expect(ra.state.config.eventId).toBe("EV-S");
    // Frozen inputs: the engine must not mutate what it is given.
    const frozen = JSON.parse(JSON.stringify(a));
    await processReply(a, { from: "g2@example.com", body: "yes" }, interpret, T0 + MIN);
    expect(JSON.parse(JSON.stringify(a))).toEqual(frozen);
  });

  it("closing twice, or replying after close, cannot change the report", async () => {
    const once = closeEvent(fresh(), T0 + 50 * MIN).state;
    const twice = closeEvent(once, T0 + 99 * MIN).state;
    expect(twice).toBe(once);
    const late = await processReply(
      once,
      { from: "g1@example.com", body: "yes" },
      interpret,
      T0 + 60 * MIN,
    );
    expect(late.outcome.code).toBe("event_closed");
    expect(late.state).toBe(once);
  });
});

// ---- resource limits --------------------------------------------------------------------------------------------------

describe("resource limits", () => {
  it("a 5,000-guest event activates, takes a reply and closes within a few seconds", async () => {
    const many: GuestRecord[] = Array.from({ length: 5000 }, (_, i) => ({
      guestId: `G${i + 1}`,
      name: `Guest ${i + 1}`,
      email: `g${i + 1}@example.com`,
      vip: i % 50 === 0,
      rowNumber: i + 2,
    }));
    const started = performance.now();
    let s = activateEvent({ ...EVENT, venueCapacity: 4000 }, many, T0, "big");
    s = (await processReply(s, { from: "g7@example.com", body: "Yes, +2" }, interpret, T0 + MIN))
      .state;
    s = closeEvent(s, T0 + 50 * MIN).state;
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(s.report!.allocatedHeadcount).toBe(3);
  }, 60_000);
});
