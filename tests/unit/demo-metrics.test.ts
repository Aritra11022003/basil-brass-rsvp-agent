import { describe, expect, it } from "vitest";
import { DEMO_EVENTS } from "@/lib/demo/data";
import { ISSUE_LABEL, summarizeEvent } from "@/lib/demo/metrics";
import type { DemoEvent } from "@/lib/demo/types";

describe.each(DEMO_EVENTS.map((e) => [e.id, e] as const))("demo fixture %s", (_id, event) => {
  const s = summarizeEvent(event);

  it("invited equals the sum of the four exclusive guest states", () => {
    expect(s.invited).toBe(event.guests.length);
    expect(s.confirmed + s.pending + s.declined + s.waitlisted).toBe(s.invited);
  });

  it("never exceeds venue capacity and reports remaining seats", () => {
    expect(s.seatsUsed).toBeLessThanOrEqual(event.capacity);
    expect(s.seatsUsed + s.seatsRemaining).toBe(event.capacity);
  });

  it("counts plus-ones separately from invited guests", () => {
    expect(s.seatsUsed).toBe(s.confirmed + s.plusOnes);
    expect(s.invited).toBe(event.guests.length); // plus-ones are not guests
  });

  it("has unique guest ids and synthetic example.com emails", () => {
    expect(new Set(event.guests.map((g) => g.id)).size).toBe(event.guests.length);
    expect(new Set(event.guests.map((g) => g.email)).size).toBe(event.guests.length);
    expect(event.guests.every((g) => g.email.endsWith("@example.com"))).toBe(true);
  });

  it("never leaves a pending VIP unflagged for the host", () => {
    for (const g of event.guests.filter((x) => x.vip && x.status === "PENDING")) {
      expect(g.issue).not.toBeNull();
    }
  });

  it("sorts attention items by priority, highest first", () => {
    const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 } as const;
    for (let i = 1; i < s.attention.length; i++) {
      expect(rank[s.attention[i].priority]).toBeGreaterThanOrEqual(
        rank[s.attention[i - 1].priority],
      );
    }
  });

  it("has a label for every issue present", () => {
    for (const a of s.attention) expect(ISSUE_LABEL[a.issue]).toBeTruthy();
  });
});

describe("summarizeEvent edge cases", () => {
  const empty: DemoEvent = { ...DEMO_EVENTS[0], guests: [] };

  it("handles an event with no guests without dividing by zero", () => {
    const s = summarizeEvent(empty);
    expect(s.invited).toBe(0);
    expect(s.confirmationPercent).toBe(0);
    expect(s.attention).toEqual([]);
    expect(s.seatsRemaining).toBe(empty.capacity);
  });

  it("is deterministic across calls", () => {
    expect(summarizeEvent(DEMO_EVENTS[0])).toEqual(summarizeEvent(DEMO_EVENTS[0]));
  });

  it("fixtures include a dateless event to exercise the empty countdown", () => {
    expect(DEMO_EVENTS.some((e) => e.startsAt === null)).toBe(true);
  });
});
