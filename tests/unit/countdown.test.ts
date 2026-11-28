import { describe, expect, it } from "vitest";
import {
  formatEventDate,
  formatEventTime,
  fromIstParts,
  getCountdown,
  toIstParts,
} from "@/lib/demo/countdown";
import { formatMinutes, relativeTime } from "@/lib/demo/format";

const START = "2027-06-12T19:30:00+05:30";

describe("getCountdown", () => {
  it("returns empty when the date is missing or invalid", () => {
    expect(getCountdown(null, new Date()).state).toBe("empty");
    expect(getCountdown("not-a-date", new Date()).state).toBe("empty");
  });

  it("calculates days, hours, minutes and seconds exactly", () => {
    const now = new Date(Date.parse(START) - ((2 * 24 + 3) * 3600 + 4 * 60 + 5) * 1000);
    expect(getCountdown(START, now)).toEqual({
      state: "upcoming",
      days: 2,
      hours: 3,
      minutes: 4,
      seconds: 5,
    });
  });

  it("returns past at and after the start instant", () => {
    expect(getCountdown(START, new Date(Date.parse(START))).state).toBe("past");
    expect(getCountdown(START, new Date(Date.parse(START) + 1000)).state).toBe("past");
  });
});

describe("IST helpers", () => {
  it("round-trips date and time parts", () => {
    expect(toIstParts(START)).toEqual({ date: "2027-06-12", time: "19:30" });
    expect(fromIstParts("2027-06-12", "19:30")).toBe(START);
  });

  it("defaults the time to midnight and rejects bad dates", () => {
    expect(fromIstParts("2027-06-12", "")).toBe("2027-06-12T00:00:00+05:30");
    expect(fromIstParts("", "10:00")).toBeNull();
    expect(fromIstParts("2027-13-45", "10:00")).toBeNull();
  });

  it("formats date and time in IST regardless of the host timezone", () => {
    expect(formatEventDate(START)).toContain("12");
    expect(formatEventTime(START)?.toLowerCase()).toContain("7:30");
    expect(formatEventTime(START)).toContain("IST");
    expect(formatEventDate(null)).toBeNull();
    expect(formatEventTime(null)).toBeNull();
  });
});

describe("format helpers", () => {
  it("formats durations", () => {
    expect(formatMinutes(45)).toBe("45 min");
    expect(formatMinutes(60)).toBe("1 hour");
    expect(formatMinutes(120)).toBe("2 hours");
    expect(formatMinutes(90)).toBe("1 hr 30 min");
  });

  it("formats relative times", () => {
    expect(relativeTime(0)).toBe("just now");
    expect(relativeTime(5)).toBe("5 min ago");
    expect(relativeTime(60)).toBe("1 hr ago");
    expect(relativeTime(180)).toBe("3 hrs ago");
    expect(relativeTime(2880)).toBe("2 days ago");
  });
});
