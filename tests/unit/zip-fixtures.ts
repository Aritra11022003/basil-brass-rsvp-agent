import { crc32, deflateRawSync } from "node:zlib";

// A small ZIP writer for building hostile archives. Every lie is explicit and optional.

export interface FixtureEntry {
  name: string;
  data: Buffer;
  method?: 0 | 8 | 12;
  flags?: number;
  /** What the central directory and local header claim (default: the truth). */
  declaredUncompressed?: number;
  declaredCrc?: number;
  /** Local header name, when it should disagree with the central directory. */
  localName?: string;
  /** Point this entry's local header at an earlier offset (overlapping data). */
  reuseOffsetOf?: number;
  /** Emit only a central-directory record pointing at this offset (no local record of its own). */
  pointAt?: { offset: number; compressed: number };
}

export function makeZip(entries: FixtureEntry[], o: { centralOffsetDelta?: number } = {}): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  const offsets: number[] = [];
  const sizes: number[] = [];
  let offset = 0;
  entries.forEach((e, i) => {
    const method = e.method ?? 8;
    const body = method === 8 ? deflateRawSync(e.data) : e.data;
    const name = Buffer.from(e.name);
    const lname = Buffer.from(e.localName ?? e.name);
    const crc = e.declaredCrc ?? crc32(e.data);
    const declared = e.declaredUncompressed ?? e.data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(e.flags ?? 0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(declared, 22);
    local.writeUInt16LE(lname.length, 26);
    const at = e.pointAt
      ? e.pointAt.offset
      : e.reuseOffsetOf !== undefined
        ? offsets[e.reuseOffsetOf]
        : offset;
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(e.flags ?? 0, 8);
    cen.writeUInt16LE(method, 10);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(
      e.pointAt
        ? e.pointAt.compressed
        : e.reuseOffsetOf !== undefined
          ? sizes[e.reuseOffsetOf]
          : body.length,
      20,
    );
    cen.writeUInt32LE(declared, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(at, 42);
    central.push(cen, name);
    offsets.push(at);
    sizes.push(body.length);
    if (e.reuseOffsetOf === undefined && !e.pointAt) {
      parts.push(local, lname, body);
      offset += 30 + lname.length + body.length;
    }
  });
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset + (o.centralOffsetDelta ?? 0), 16);
  return Buffer.concat([...parts, cd, eocd]);
}

/** Memory (ArrayBuffer-backed) high-water mark while a promise runs, relative to the start. */
export async function peakBuffers<T>(
  run: () => Promise<T>,
): Promise<{ value: T; peakMB: number; ms: number }> {
  const base = process.memoryUsage().arrayBuffers;
  let peak = 0;
  const t = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().arrayBuffers - base);
  }, 2);
  const t0 = Date.now();
  try {
    const value = await run();
    peak = Math.max(peak, process.memoryUsage().arrayBuffers - base);
    return { value, peakMB: Math.max(0, peak) / 1048576, ms: Date.now() - t0 };
  } finally {
    clearInterval(t);
  }
}
