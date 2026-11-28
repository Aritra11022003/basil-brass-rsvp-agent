export type Countdown =
  | { state: "empty" }
  | { state: "past" }
  | { state: "upcoming"; days: number; hours: number; minutes: number; seconds: number };

/** Events are hosted in Pune: all event times are interpreted as IST (UTC+05:30). */
export const EVENT_TZ = "Asia/Kolkata";
const IST_OFFSET_MINUTES = 330;

export function getCountdown(startsAt: string | null, now: Date): Countdown {
  if (!startsAt) return { state: "empty" };
  const target = Date.parse(startsAt);
  if (Number.isNaN(target)) return { state: "empty" };
  const diff = target - now.getTime();
  if (diff <= 0) return { state: "past" };
  const totalSeconds = Math.floor(diff / 1000);
  return {
    state: "upcoming",
    days: Math.floor(totalSeconds / 86400),
    hours: Math.floor((totalSeconds % 86400) / 3600),
    minutes: Math.floor((totalSeconds % 3600) / 60),
    seconds: totalSeconds % 60,
  };
}

/** Builds an ISO string (IST offset) from <input type=date|time> values; null if date missing/invalid. */
export function fromIstParts(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const t = /^\d{2}:\d{2}$/.test(time) ? time : "00:00";
  const iso = `${date}T${t}:00+05:30`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/** Splits an ISO instant into IST `date` and `time` strings for form inputs. */
export function toIstParts(startsAt: string | null): { date: string; time: string } {
  if (!startsAt || Number.isNaN(Date.parse(startsAt))) return { date: "", time: "" };
  const shifted = new Date(Date.parse(startsAt) + IST_OFFSET_MINUTES * 60_000).toISOString();
  return { date: shifted.slice(0, 10), time: shifted.slice(11, 16) };
}

export function formatEventDate(startsAt: string | null): string | null {
  if (!startsAt || Number.isNaN(Date.parse(startsAt))) return null;
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: EVENT_TZ,
  }).format(new Date(startsAt));
}

export function formatEventTime(startsAt: string | null): string | null {
  if (!startsAt || Number.isNaN(Date.parse(startsAt))) return null;
  return `${new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: EVENT_TZ,
  }).format(new Date(startsAt))} IST`;
}
