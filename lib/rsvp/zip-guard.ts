// Inspects a ZIP archive's central directory WITHOUT decompressing anything, so a "zip bomb" (a few kilobytes that inflate to gigabytes)
// is refused before the Excel library sees it. An .xlsx file is a ZIP archive.
//
// Limits are far above any real workbook (a 5,000-guest sheet is a few megabytes uncompressed) and far below what could exhaust memory.
// Residual risk: the sizes are the ones the archive declares. The Excel library's own ZIP reader verifies declared against actual
// sizes while inflating and aborts on a mismatch, so a forged small number does not bypass it, but that is the library's behaviour, not
// something this guard proves.

export const ZIP_LIMITS = {
  maxEntries: 300,
  maxEntryUncompressed: 40 * 1024 * 1024,
  maxTotalUncompressed: 80 * 1024 * 1024,
  maxRatio: 300,
} as const;

export type ZipCheck =
  | { ok: true; entries: number; totalUncompressed: number }
  | { ok: false; reason: string; corrupt?: boolean };

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;

export function inspectZip(bytes: Uint8Array): ZipCheck {
  if (bytes.byteLength < 22)
    return { ok: false, reason: "the archive is too short to be valid", corrupt: true };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // End-of-central-directory record: search backwards (it may be followed by a comment of up to 65,535 bytes).
  let eocd = -1;
  const stop = Math.max(0, bytes.byteLength - 22 - 65535);
  for (let i = bytes.byteLength - 22; i >= stop; i -= 1) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return { ok: false, reason: "no central directory was found", corrupt: true };
  const entries = view.getUint16(eocd + 10, true);
  const cenSize = view.getUint32(eocd + 12, true);
  const cenOffset = view.getUint32(eocd + 16, true);
  if (entries === 0xffff || cenSize === 0xffffffff || cenOffset === 0xffffffff)
    return { ok: false, reason: "ZIP64 archives are not supported" };
  if (entries > ZIP_LIMITS.maxEntries)
    return { ok: false, reason: `the archive has more than ${ZIP_LIMITS.maxEntries} files` };
  if (cenOffset + cenSize > bytes.byteLength)
    return { ok: false, reason: "the central directory is out of bounds", corrupt: true };

  let pos = cenOffset;
  let total = 0;
  for (let n = 0; n < entries; n += 1) {
    if (pos + 46 > bytes.byteLength || view.getUint32(pos, true) !== CEN_SIG)
      return { ok: false, reason: "the central directory is malformed", corrupt: true };
    const flags = view.getUint16(pos + 8, true);
    const compressed = view.getUint32(pos + 20, true);
    const uncompressed = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    if (flags & 1) return { ok: false, reason: "encrypted archives are not supported" };
    if (compressed === 0xffffffff || uncompressed === 0xffffffff)
      return { ok: false, reason: "ZIP64 entries are not supported" };
    if (uncompressed > ZIP_LIMITS.maxEntryUncompressed)
      return {
        ok: false,
        reason: "a file inside the archive would expand to an unreasonable size",
      };
    if (
      uncompressed > 1024 * 1024 &&
      compressed > 0 &&
      uncompressed / compressed > ZIP_LIMITS.maxRatio
    )
      return {
        ok: false,
        reason: "a file inside the archive has an implausible compression ratio",
      };
    if (uncompressed > 1024 * 1024 && compressed === 0)
      return {
        ok: false,
        reason: "a file inside the archive has an implausible compression ratio",
      };
    total += uncompressed;
    if (total > ZIP_LIMITS.maxTotalUncompressed)
      return { ok: false, reason: "the archive would expand to an unreasonable total size" };
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return { ok: true, entries, totalUncompressed: total };
}
