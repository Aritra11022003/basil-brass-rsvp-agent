// Safe handling of an uploaded .xlsx (a ZIP archive) BEFORE the Excel library sees it.
//
// Declared sizes in a ZIP are claims made by the uploader. The Excel library's ZIP reader (JSZip) does not enforce them while inflating: it
// inflates the whole entry and only then notices a mismatch (measured: a 300 KB archive declaring 1 KB and holding 300 MB made it allocate
// about 360 MB before failing). So this module never relies on declared sizes alone. It:
//
//   1. runs a cheap central-directory prefilter on the declared values (entry count, sizes, ratio, ZIP64, encryption);
//   2. locates each entry with the same rules the reader uses (central directory, then local header) and rejects overlapping data,
//      duplicate or unsafe names, unsupported methods and local/central disagreement;
//   3. inflates every entry itself with a hard output cap (zlib `maxOutputLength`): the cap is the declared size, further clamped to the
//      per-entry and remaining-total limits, so inflation stops the moment real output exceeds what was promised or allowed;
//   4. checks the real output against the declared size, the CRC-32 and the real compression ratio;
//   5. returns a rebuilt archive whose entries are stored (not compressed) with the verified bytes, which is what the Excel library loads.
//      It therefore cannot inflate anything this module did not already measure.
//
// Work and memory are bounded by the limits below regardless of what the archive claims. Inflation runs on the zlib thread pool, so it does
// not block the event loop; it cannot be preempted once started, but it is bounded by the cap. A failed inflate, a truncated stream, a bad
// checksum or any malformed structure returns a normal failure result: this module never throws on hostile input.

import { crc32 as nodeCrc32, inflateRaw } from "node:zlib";

export interface ZipLimits {
  maxEntries: number;
  maxEntryUncompressed: number;
  maxTotalUncompressed: number;
  /** Real compression ratio limit, applied to entries larger than ratioFloor bytes. */
  maxRatio: number;
  ratioFloor: number;
}

export const ZIP_LIMITS: ZipLimits = {
  maxEntries: 300,
  maxEntryUncompressed: 16 * 1024 * 1024,
  maxTotalUncompressed: 32 * 1024 * 1024,
  maxRatio: 200,
  ratioFloor: 256 * 1024,
};

export type ZipCheck =
  | { ok: true; entries: number; totalUncompressed: number }
  | { ok: false; reason: string; corrupt?: boolean };

export type SafeUnzip =
  | {
      ok: true;
      /** A rebuilt archive of stored entries holding the verified bytes. Load this, never the original. */
      bytes: Uint8Array;
      entries: number;
      totalUncompressed: number;
    }
  | { ok: false; reason: string; corrupt?: boolean; inflatedBytes: number };

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

interface Entry {
  name: string;
  flags: number;
  method: number;
  crc: number;
  compressed: number;
  uncompressed: number;
  localOffset: number;
}

type Directory =
  | { ok: true; entries: Entry[]; cenOffset: number }
  | { ok: false; reason: string; corrupt?: boolean };

function readDirectory(bytes: Uint8Array, limits: ZipLimits): Directory {
  if (bytes.byteLength < 22)
    return { ok: false, reason: "the archive is too short to be valid", corrupt: true };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  const stop = Math.max(0, bytes.byteLength - 22 - 65535);
  for (let i = bytes.byteLength - 22; i >= stop; i -= 1) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return { ok: false, reason: "no central directory was found", corrupt: true };
  const count = view.getUint16(eocd + 10, true);
  const cenSize = view.getUint32(eocd + 12, true);
  const cenOffset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || cenSize === 0xffffffff || cenOffset === 0xffffffff)
    return { ok: false, reason: "ZIP64 archives are not supported" };
  if (count > limits.maxEntries)
    return { ok: false, reason: `the archive has more than ${limits.maxEntries} files` };
  if (cenOffset + cenSize > bytes.byteLength || cenOffset > eocd)
    return { ok: false, reason: "the central directory is out of bounds", corrupt: true };

  const entries: Entry[] = [];
  let pos = cenOffset;
  for (let n = 0; n < count; n += 1) {
    if (pos + 46 > bytes.byteLength || view.getUint32(pos, true) !== CEN_SIG)
      return { ok: false, reason: "the central directory is malformed", corrupt: true };
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    if (pos + 46 + nameLen + extraLen + commentLen > bytes.byteLength)
      return { ok: false, reason: "the central directory is malformed", corrupt: true };
    const e: Entry = {
      name: new TextDecoder("utf-8").decode(bytes.subarray(pos + 46, pos + 46 + nameLen)),
      flags: view.getUint16(pos + 8, true),
      method: view.getUint16(pos + 10, true),
      crc: view.getUint32(pos + 16, true),
      compressed: view.getUint32(pos + 20, true),
      uncompressed: view.getUint32(pos + 24, true),
      localOffset: view.getUint32(pos + 42, true),
    };
    if (e.flags & 1) return { ok: false, reason: "encrypted archives are not supported" };
    if (e.compressed === 0xffffffff || e.uncompressed === 0xffffffff)
      return { ok: false, reason: "ZIP64 entries are not supported" };
    entries.push(e);
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return { ok: true, entries, cenOffset };
}

/** Prefilter on the DECLARED values only. Cheap and decompresses nothing; it is not, by itself, a defence (see the header). */
export function inspectZip(bytes: Uint8Array, limits: ZipLimits = ZIP_LIMITS): ZipCheck {
  const dir = readDirectory(bytes, limits);
  if (!dir.ok) return dir;
  let total = 0;
  for (const e of dir.entries) {
    if (e.uncompressed > limits.maxEntryUncompressed)
      return {
        ok: false,
        reason: "a file inside the archive would expand to an unreasonable size",
      };
    if (
      e.uncompressed > limits.ratioFloor &&
      (e.compressed === 0 || e.uncompressed / e.compressed > limits.maxRatio)
    )
      return {
        ok: false,
        reason: "a file inside the archive has an implausible compression ratio",
      };
    total += e.uncompressed;
    if (total > limits.maxTotalUncompressed)
      return { ok: false, reason: "the archive would expand to an unreasonable total size" };
  }
  return { ok: true, entries: dir.entries.length, totalUncompressed: total };
}

// ---- CRC-32 -----------------------------------------------------------------------------------------------------------------

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Uint8Array): number {
  if (typeof nodeCrc32 === "function") return nodeCrc32(data) >>> 0;
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) c = TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function inflate(data: Uint8Array, cap: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    inflateRaw(data, { maxOutputLength: Math.max(1, cap) }, (err, out) =>
      err ? reject(err) : resolve(out),
    ),
  );
}

// ---- verified unzip --------------------------------------------------------------------------------------------------------------

function unsafeName(name: string): boolean {
  return (
    name.includes("\0") ||
    name.includes("\\") ||
    name.startsWith("/") ||
    name.split("/").includes("..")
  );
}

export async function safeUnzip(
  bytes: Uint8Array,
  opts: { limits?: Partial<ZipLimits>; prefilter?: boolean } = {},
): Promise<SafeUnzip> {
  const limits: ZipLimits = { ...ZIP_LIMITS, ...opts.limits };
  let inflated = 0;
  const fail = (reason: string, corrupt?: boolean): SafeUnzip => ({
    ok: false,
    reason,
    corrupt,
    inflatedBytes: inflated,
  });
  try {
    if (opts.prefilter !== false) {
      const pre = inspectZip(bytes, limits);
      if (!pre.ok) return fail(pre.reason, pre.corrupt);
    }
    const dir = readDirectory(bytes, limits);
    if (!dir.ok) return fail(dir.reason, dir.corrupt);

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const seen = new Set<string>();
    const ranges: Array<[number, number]> = [];
    const out: Array<{ name: string; data: Uint8Array; crc: number }> = [];
    let total = 0;

    for (const e of dir.entries) {
      if (unsafeName(e.name)) return fail("an entry has an unsafe name");
      if (seen.has(e.name)) return fail("the archive lists the same file name twice");
      seen.add(e.name);
      if (e.method !== 0 && e.method !== 8)
        return fail("an entry uses an unsupported compression method");

      const lo = e.localOffset;
      if (lo + 30 > dir.cenOffset || view.getUint32(lo, true) !== LOC_SIG)
        return fail("an entry's local header is missing or malformed", true);
      const nameLen = view.getUint16(lo + 26, true);
      const extraLen = view.getUint16(lo + 28, true);
      const localName = new TextDecoder("utf-8").decode(bytes.subarray(lo + 30, lo + 30 + nameLen));
      if (localName !== e.name || view.getUint16(lo + 8, true) !== e.method)
        return fail("an entry's local header disagrees with the central directory", true);
      const start = lo + 30 + nameLen + extraLen;
      const end = start + e.compressed;
      if (end > dir.cenOffset || start > end) return fail("an entry's data is out of bounds", true);
      for (const [a, b] of ranges)
        if (start < b && a < end && e.compressed > 0) return fail("entries share overlapping data");
      ranges.push([start, end]);

      const slice = bytes.subarray(start, end);
      const allowed = Math.min(
        e.uncompressed,
        limits.maxEntryUncompressed,
        limits.maxTotalUncompressed - total,
      );
      let data: Uint8Array;
      if (e.method === 0) {
        if (e.compressed !== e.uncompressed) return fail("a stored entry's sizes disagree", true);
        if (e.compressed > allowed) return fail("an entry exceeds the size limit");
        data = slice;
      } else {
        try {
          // The cap is what was promised (and allowed). Anything beyond it aborts the inflate immediately.
          data = await inflate(slice, allowed);
        } catch (err) {
          const code = (err as { code?: string }).code;
          inflated += allowed;
          if (code === "ERR_BUFFER_TOO_LARGE" || code === "ERR_OUT_OF_RANGE")
            return fail("an entry expands beyond its declared or allowed size");
          return fail("an entry's compressed data is damaged", true);
        }
      }
      inflated += data.byteLength;
      if (data.byteLength !== e.uncompressed)
        return fail("an entry's real size differs from its declared size", true);
      if (
        data.byteLength > limits.ratioFloor &&
        data.byteLength / Math.max(1, e.compressed) > limits.maxRatio
      )
        return fail("a file inside the archive has an implausible compression ratio");
      total += data.byteLength;
      if (total > limits.maxTotalUncompressed)
        return fail("the archive would expand to an unreasonable total size");
      const crc = crc32(data);
      if (crc !== e.crc >>> 0) return fail("an entry fails its checksum", true);
      out.push({ name: e.name, data, crc });
    }
    return { ok: true, bytes: rebuild(out), entries: out.length, totalUncompressed: total };
  } catch {
    return fail("the archive could not be read safely", true);
  }
}

/** Builds a plain ZIP of stored entries from verified bytes. */
function rebuild(entries: Array<{ name: string; data: Uint8Array; crc: number }>): Uint8Array {
  const enc = new TextEncoder();
  const names = entries.map((e) => enc.encode(e.name));
  let size = 22;
  entries.forEach((e, i) => (size += 30 + names[i].length + e.data.length + 46 + names[i].length));
  const buf = new Uint8Array(size);
  const v = new DataView(buf.buffer);
  const offsets: number[] = [];
  let p = 0;
  entries.forEach((e, i) => {
    offsets.push(p);
    v.setUint32(p, LOC_SIG, true);
    v.setUint16(p + 4, 20, true);
    v.setUint32(p + 14, e.crc, true);
    v.setUint32(p + 18, e.data.length, true);
    v.setUint32(p + 22, e.data.length, true);
    v.setUint16(p + 26, names[i].length, true);
    buf.set(names[i], p + 30);
    buf.set(e.data, p + 30 + names[i].length);
    p += 30 + names[i].length + e.data.length;
  });
  const cenStart = p;
  entries.forEach((e, i) => {
    v.setUint32(p, CEN_SIG, true);
    v.setUint16(p + 4, 20, true);
    v.setUint16(p + 6, 20, true);
    v.setUint32(p + 16, e.crc, true);
    v.setUint32(p + 20, e.data.length, true);
    v.setUint32(p + 24, e.data.length, true);
    v.setUint16(p + 28, names[i].length, true);
    v.setUint32(p + 42, offsets[i], true);
    buf.set(names[i], p + 46);
    p += 46 + names[i].length;
  });
  v.setUint32(p, EOCD_SIG, true);
  v.setUint16(p + 8, entries.length, true);
  v.setUint16(p + 10, entries.length, true);
  v.setUint32(p + 12, p - cenStart, true);
  v.setUint32(p + 16, cenStart, true);
  return buf;
}
