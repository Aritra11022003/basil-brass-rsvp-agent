// Time zones are for display only. Every schedule is absolute UTC epoch time and every window is a duration, so a daylight-saving change can never
// move a deadline or shorten a window.

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function formatInZone(ms: number, tz: string): string {
  if (!isValidTimeZone(tz)) throw new RangeError("unknown time zone");
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  }).format(new Date(ms));
}

/** UTC offset in minutes at an instant (positive east of UTC). */
export function offsetMinutes(ms: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Math.round(
    (Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) -
      Math.floor(ms / 1000) * 1000) /
      60000,
  );
}
