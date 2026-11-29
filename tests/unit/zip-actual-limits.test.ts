import { randomBytes } from "node:crypto";
import ExcelJS from "exceljs";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as enginePost } from "@/app/api/v1/engine/[action]/route";
import { POST as parsePost } from "@/app/api/v1/workbook/parse/route";
import { buildSampleWorkbook, MAX_UPLOAD_BYTES, parseWorkbookBuffer } from "@/lib/rsvp/workbook";
import { ZIP_LIMITS, inspectZip, safeUnzip } from "@/lib/rsvp/zip-guard";
import { resetRateLimits } from "@/lib/security/rate-limit";
import { makeZip, peakBuffers } from "./zip-fixtures";

// Adversarial tests for the real decompression path. They build real hostile archives and run the real inflate, the real parser and the
// real route handlers; nothing here mocks archive metadata away from the code under test.

beforeEach(() => resetRateLimits());
const MB = 1024 * 1024;
const zeros = (n: number) => Buffer.alloc(n, 0x61);

const issueCode = (r: Awaited<ReturnType<typeof parseWorkbookBuffer>>) =>
  r.issues.find((i) => i.severity === "error")?.code;

describe("1. declared uncompressed size understates the real size", () => {
  const lying = () =>
    makeZip([{ name: "xl/sharedStrings.xml", data: zeros(200 * MB), declaredUncompressed: 1000 }]);

  it("passes the declared-value prefilter (which is why declared values alone are not a defence)", () => {
    const bytes = lying();
    expect(bytes.length).toBeLessThan(300 * 1024);
    expect(inspectZip(bytes).ok).toBe(true);
  });

  it("is refused by real, capped inflation without allocating the real size or burning time", async () => {
    const bytes = lying();
    const { value, peakMB, ms } = await peakBuffers(() => safeUnzip(bytes));
    expect(value).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/beyond its declared/),
    });
    expect(peakMB).toBeLessThan(10); // the real size is 200 MB
    expect(ms).toBeLessThan(2000);
  });

  it("also holds when the lie is larger than the entry limit allows with the prefilter off", async () => {
    const bytes = makeZip([{ name: "a", data: zeros(80 * MB), declaredUncompressed: 40 * MB }]);
    const { value, peakMB } = await peakBuffers(() => safeUnzip(bytes, { prefilter: false }));
    expect(value.ok).toBe(false);
    expect(peakMB).toBeLessThan(40);
  });

  it("through the real parser it is reported as an unsafe archive, not a crash", async () => {
    const r = await parseWorkbookBuffer(lying());
    expect(r.ok).toBe(false);
    expect(issueCode(r)).toBe("unsafe_archive");
  });

  it("through the real upload route it is a 422 with a plain message", async () => {
    const form = new FormData();
    form.set("file", new File([new Uint8Array(lying())], "bomb.xlsx"));
    const res = await parsePost(
      new NextRequest("http://localhost/api/v1/workbook/parse", {
        method: "POST",
        body: form,
        headers: { "sec-fetch-site": "same-origin" },
      }),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toMatch(/cannot be processed safely/);
  });

  it("through the stateless engine route as well", async () => {
    const form = new FormData();
    form.set("file", new File([new Uint8Array(lying())], "bomb.xlsx"));
    const res = await enginePost(
      new NextRequest("http://localhost/api/v1/engine/activate", { method: "POST", body: form }),
      {
        params: Promise.resolve({ action: "activate" }),
      },
    );
    expect(res.status).toBe(422);
  });
});

describe("2. excessive compression ratio", () => {
  it("is refused by the declared prefilter", () => {
    const bytes = makeZip([{ name: "a", data: zeros(12 * MB) }]);
    expect(inspectZip(bytes)).toMatchObject({ ok: false, reason: expect.stringMatching(/ratio/) });
  });
  it("is refused by the REAL ratio even when the prefilter is off", async () => {
    const bytes = makeZip([{ name: "a", data: zeros(8 * MB) }]);
    const r = await safeUnzip(bytes, { prefilter: false });
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/ratio/) });
  });
  it("small repetitive entries below the floor are fine", async () => {
    const r = await safeUnzip(makeZip([{ name: "a", data: zeros(200 * 1024) }]));
    expect(r.ok).toBe(true);
  });
});

describe("3. too many entries", () => {
  const many = (n: number) =>
    makeZip(
      Array.from({ length: n }, (_, i) => ({
        name: `f${i}.xml`,
        data: Buffer.from(`<a>${i}</a>`),
      })),
    );
  it(`refuses more than ${ZIP_LIMITS.maxEntries} entries, with and without the prefilter`, async () => {
    const bytes = many(ZIP_LIMITS.maxEntries + 1);
    expect(inspectZip(bytes)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/more than/),
    });
    expect(await safeUnzip(bytes, { prefilter: false })).toMatchObject({ ok: false });
  });
  it("accepts exactly the maximum", async () => {
    const r = await safeUnzip(many(ZIP_LIMITS.maxEntries));
    expect(r).toMatchObject({ ok: true, entries: ZIP_LIMITS.maxEntries });
  });
  it("a 10,000-entry archive is refused quickly", async () => {
    const t0 = Date.now();
    const r = await safeUnzip(many(10_000));
    expect(r.ok).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1500);
  });
});

describe("4. real decompressed bytes exceed the limit", () => {
  const three = () =>
    makeZip(
      Array.from({ length: 3 }, (_, i) => ({ name: `part${i}.bin`, data: randomBytes(12 * MB) })),
    );
  it("honest sizes: refused by the prefilter on the declared total", async () => {
    expect(await safeUnzip(three())).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/total size/),
    });
  }, 30_000);
  it("prefilter off: real inflation stops at the total limit and never exceeds it", async () => {
    const r = await safeUnzip(three(), { prefilter: false });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toMatch(/beyond its declared or allowed size/);
      expect(r.inflatedBytes).toBeLessThanOrEqual(ZIP_LIMITS.maxTotalUncompressed + 1);
    }
  }, 30_000);
  it("a single entry over the per-entry limit is refused", async () => {
    const bytes = makeZip([{ name: "big.bin", data: randomBytes(17 * MB) }]);
    expect(await safeUnzip(bytes, { prefilter: false })).toMatchObject({ ok: false });
    expect(await safeUnzip(bytes)).toMatchObject({ ok: false });
  }, 30_000);
});

describe("5. corrupt and misleading archives never throw and are classified", () => {
  const good = async () => Buffer.from(await buildSampleWorkbook({ guests: 5 }));
  const flip = (b: Buffer, at: number) => {
    const c = Buffer.from(b);
    c[at] ^= 0xff;
    return c;
  };
  it("covers structural corruption", async () => {
    const real = await good();
    const cases: Array<[string, Uint8Array, "corrupt" | "unsafe" | "either"]> = [
      ["truncated", real.subarray(0, real.length - 12), "corrupt"],
      [
        "garbage after PK",
        Buffer.concat([Buffer.from("PK\u0003\u0004"), randomBytes(5000)]),
        "corrupt",
      ],
      [
        "central directory offset out of bounds",
        makeZip([{ name: "a", data: Buffer.from("x") }], { centralOffsetDelta: 5000 }),
        "corrupt",
      ],
      [
        "local header names another file",
        makeZip([{ name: "a", data: Buffer.from("x"), localName: "b" }]),
        "corrupt",
      ],
      ["zero bytes", new Uint8Array(0), "corrupt"],
    ];
    for (const [label, bytes, kind] of cases) {
      const r = await safeUnzip(bytes);
      expect(r.ok, label).toBe(false);
      if (!r.ok && kind === "corrupt") expect(r.corrupt, label).toBe(true);
    }
  });
  it("covers damaged compressed data and checksums", async () => {
    const real = await good();
    // Damage a byte well inside the first entry's compressed data.
    for (const at of [60, 90, 120, 200]) {
      const r = await safeUnzip(flip(real, at));
      expect(r.ok, `flip at ${at}`).toBe(false);
    }
    const crc = makeZip([{ name: "a", data: Buffer.from("hello world"), declaredCrc: 12345 }]);
    expect(await safeUnzip(crc)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/checksum/),
      corrupt: true,
    });
  });
  it("covers misleading metadata in both directions", async () => {
    const over = makeZip([{ name: "a", data: Buffer.from("tiny"), declaredUncompressed: 100 }]);
    expect(await safeUnzip(over)).toMatchObject({ ok: false });
    const under = makeZip([
      { name: "a", data: Buffer.from("x".repeat(500)), declaredUncompressed: 10 },
    ]);
    expect(await safeUnzip(under)).toMatchObject({ ok: false });
  });
  it("covers overlapping entries, duplicate names, unsafe names, unsupported methods and encryption", async () => {
    const body = Buffer.from("<a>shared</a>".repeat(50));
    // Entry b's local record is nested inside entry a's stored data, so their data ranges overlap (the classic "overlapping files" bomb layout).
    const bData = Buffer.from("<b>nested</b>");
    const bRecord = makeZip([{ name: "b.xml", data: bData, method: 0 }]).subarray(
      0,
      30 + 5 + bData.length,
    );
    const overlapping = makeZip([
      { name: "a.xml", data: bRecord, method: 0 },
      {
        name: "b.xml",
        data: bData,
        method: 0,
        pointAt: { offset: 30 + 5, compressed: bData.length },
      },
    ]);
    expect(await safeUnzip(overlapping)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/overlapping/),
    });
    // A second central record reusing another entry's data under a different name is also refused (its local header names the other file).
    expect(
      await safeUnzip(
        makeZip([
          { name: "a.xml", data: body },
          { name: "b.xml", data: body, reuseOffsetOf: 0 },
        ]),
      ),
    ).toMatchObject({ ok: false });
    expect(
      await safeUnzip(
        makeZip([
          { name: "a", data: body },
          { name: "a", data: body },
        ]),
      ),
    ).toMatchObject({ ok: false, reason: expect.stringMatching(/twice/) });
    for (const name of ["../evil", "/abs", "a\\b"])
      expect(await safeUnzip(makeZip([{ name, data: body }])), name).toMatchObject({
        ok: false,
        reason: expect.stringMatching(/unsafe name/),
      });
    expect(await safeUnzip(makeZip([{ name: "a", data: body, method: 12 }]))).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/unsupported/),
    });
    expect(await safeUnzip(makeZip([{ name: "a", data: body, flags: 1 }]))).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/encrypted/),
    });
  });
  it("the real parser maps every one of them to a plain error code, never an exception", async () => {
    const real = await good();
    const inputs = [
      real.subarray(0, real.length - 12),
      flip(real, 90),
      Buffer.concat([Buffer.from("PK\u0003\u0004"), randomBytes(3000)]),
      makeZip([{ name: "a", data: Buffer.from("x".repeat(500)), declaredUncompressed: 10 }]),
    ];
    for (const b of inputs) {
      const r = await parseWorkbookBuffer(b);
      expect(r.ok).toBe(false);
      expect(["corrupt_workbook", "unsafe_archive"]).toContain(issueCode(r));
    }
  });
  it("fuzz: 200 random single-byte corruptions of a real workbook never throw and never return a partial success", async () => {
    const real = await good();
    for (let i = 0; i < 200; i += 1) {
      const c = Buffer.from(real);
      c[Math.floor(Math.random() * c.length)] ^= 1 + Math.floor(Math.random() * 255);
      const r = await parseWorkbookBuffer(c);
      if (r.ok) expect(r.guests).toHaveLength(5); // a harmless change (for example a timestamp byte) may still parse; it must then be complete
    }
  }, 60_000);
});

describe("6. legitimate workbooks, including near the limits, still work through the real path", () => {
  it("a 5,000-guest workbook parses completely", async () => {
    const r = await parseWorkbookBuffer(await buildSampleWorkbook({ guests: 5000 }));
    expect(r.ok).toBe(true);
    expect(r.guests).toHaveLength(5000);
    expect(r.event?.eventId).toBe("EV-DEMO");
  }, 60_000);

  it("a valid workbook whose file size is near the accepted upload limit parses", async () => {
    const wb = new ExcelJS.Workbook();
    const g = wb.addWorksheet("Guests");
    g.addRow(["guest_id", "name", "email", "vip"]);
    for (let i = 1; i <= 40; i += 1) g.addRow([`G${i}`, `Guest ${i}`, `g${i}@example.com`, false]);
    const e = wb.addWorksheet("Event");
    e.addRow([
      "event_id",
      "event_name",
      "venue_capacity",
      "host_email",
      "reminder_gap_minutes",
      "rsvp_window_minutes",
    ]);
    e.addRow(["EV-BIG", "Large file", 30, "host@example.com", 30, 120]);
    const notes = wb.addWorksheet("Notes");
    for (let i = 0; i < 17_000; i += 1) notes.addRow([randomBytes(190).toString("hex")]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    expect(buf.length).toBeGreaterThan(MAX_UPLOAD_BYTES * 0.8);
    expect(buf.length).toBeLessThanOrEqual(MAX_UPLOAD_BYTES);
    const r = await parseWorkbookBuffer(buf);
    expect(r.ok).toBe(true);
    expect(r.guests).toHaveLength(40);
    expect(r.event?.venueCapacity).toBe(30);
  }, 120_000);

  it("entries near the decompressed limits are accepted and returned byte for byte", async () => {
    const words = [
      "alpha",
      "bravo",
      "charlie",
      "delta",
      "echo",
      "foxtrot",
      "golf",
      "hotel",
      "india",
      "juliet",
      "kilo",
      "lima",
    ];
    const text = (n: number) => {
      const out: string[] = [];
      let len = 0;
      while (len < n) {
        const w = words[randomBytes(1)[0] % words.length] + (randomBytes(1)[0] % 7);
        out.push(w);
        len += w.length + 1;
      }
      return Buffer.from(out.join(" ").slice(0, n));
    };
    const a = text(ZIP_LIMITS.maxEntryUncompressed - 1024);
    const b = text(ZIP_LIMITS.maxEntryUncompressed - 1024);
    const r = await safeUnzip(
      makeZip([
        { name: "xl/a.xml", data: a },
        { name: "xl/b.xml", data: b },
      ]),
    );
    expect(r).toMatchObject({ ok: true, entries: 2 });
    if (r.ok) {
      expect(r.totalUncompressed).toBe(a.length + b.length);
      expect(r.totalUncompressed).toBeGreaterThan(ZIP_LIMITS.maxTotalUncompressed * 0.9);
    }
  }, 60_000);

  it("the rebuilt archive is a valid workbook the Excel library reads identically", async () => {
    const original = await buildSampleWorkbook({ guests: 30, capacity: 20 });
    const unzipped = await safeUnzip(original);
    expect(unzipped.ok).toBe(true);
    if (!unzipped.ok) return;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(unzipped.bytes) as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((w) => w.name).sort()).toEqual(["Event", "Guests"]);
    expect(wb.getWorksheet("Guests")?.rowCount).toBe(31);
  });
});
