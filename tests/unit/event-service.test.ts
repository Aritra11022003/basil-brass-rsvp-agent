import { describe, expect, it } from "vitest";
import { fallbackResult } from "@/lib/rsvp/fallback";
import { BrowserEventRepository } from "@/lib/service/browser-repository";
import { EventService } from "@/lib/service/event-service";
import { InMemoryEventRepository, MAX_ACTIVITY } from "@/lib/service/memory-repository";
import { ResilientEventRepository } from "@/lib/service/resilient-repository";
import { attentionItems } from "@/lib/service/attention";
import type { EventRepository } from "@/lib/service/types";
import type { EventConfig, GuestRecord } from "@/lib/rsvp/types";

const config: EventConfig = {
  eventId: "EV-T",
  eventName: "Test Dinner",
  venueCapacity: 3,
  hostEmail: "host@example.com",
  reminderGapMinutes: 30,
  rsvpWindowMinutes: 120,
};
const guests: GuestRecord[] = Array.from({ length: 6 }, (_, i) => ({
  guestId: `G${i + 1}`,
  name: `Guest ${i + 1}`,
  email: `guest${i + 1}@example.com`,
  vip: i === 5,
  rowNumber: i + 2,
}));

class FakeStorage {
  data = new Map<string, string>();
  full = false;
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.full) throw new Error("quota");
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

const adapters: Array<[string, () => EventRepository]> = [
  ["in-memory", () => new InMemoryEventRepository()],
  ["browser storage", () => new BrowserEventRepository(new FakeStorage())],
];

function service(repo: EventRepository, t = 1_000_000) {
  let tick = 0;
  return new EventService({
    repository: repo,
    interpret: async (m) => fallbackResult(m),
    now: () => t,
    timer: () => (tick += 0.5),
  });
}

describe.each(adapters)("EventRepository contract: %s", (_n, make) => {
  it("starts empty, saves, loads, and clears everything", async () => {
    const repo = make();
    expect(await repo.load()).toBeNull();
    const svc = service(repo);
    await svc.activate(config, guests, "test");
    const snap = await repo.load();
    expect(snap?.state.guests).toHaveLength(6);
    expect(await repo.listActivity()).toHaveLength(1);
    await repo.clear();
    expect(await repo.load()).toBeNull();
    expect(await repo.listActivity()).toEqual([]);
  });

  it("returns copies, so callers cannot mutate stored state", async () => {
    const repo = make();
    await service(repo).activate(config, guests, "test");
    const a = await repo.load();
    if (!a) throw new Error("expected a snapshot");
    a.state.guests[0].status = "CONFIRMED";
    const b = await repo.load();
    expect(b?.state.guests[0].status).toBe("INVITED");
  });

  it(`keeps at most ${MAX_ACTIVITY} activity records, newest last`, async () => {
    const repo = make();
    const svc = service(repo);
    await svc.activate(config, guests, "test");
    const rec = (await repo.listActivity())[0];
    for (let i = 0; i < MAX_ACTIVITY + 20; i += 1)
      await repo.appendActivity({ ...rec, id: `x${i}` });
    const all = await repo.listActivity();
    expect(all).toHaveLength(MAX_ACTIVITY);
    expect(all.at(-1)?.id).toBe(`x${MAX_ACTIVITY + 19}`);
  });
});

describe("browser storage adapter robustness", () => {
  it("treats corrupt, tampered or wrongly shaped storage as empty", async () => {
    const st = new FakeStorage();
    const repo = new BrowserEventRepository(st);
    st.setItem("bb-lab-state-v1", "{not json");
    expect(await repo.load()).toBeNull();
    st.setItem("bb-lab-state-v1", JSON.stringify({ state: { version: 1, guests: "x" } }));
    expect(await repo.load()).toBeNull();
    st.setItem("bb-lab-activity-v1", "42");
    expect(await repo.listActivity()).toEqual([]);
  });

  it("surfaces a full or blocked storage as a rejected save (the UI shows a warning)", async () => {
    const st = new FakeStorage();
    const repo = new BrowserEventRepository(st);
    const svc = service(new InMemoryEventRepository());
    await svc.activate(config, guests, "t");
    const snap = await svc.getSnapshot();
    st.full = true;
    await expect(repo.save(snap!)).rejects.toThrow();
  });
});

describe("EventService", () => {
  it("records a trace for a confirmed reply with interpretation, decision, seats and communication", async () => {
    const svc = service(new InMemoryEventRepository());
    await svc.activate(config, guests, "t");
    const r = await svc.reply({
      from: "guest1@example.com",
      body: "Yes, count me in, bringing my wife, she is vegetarian",
    });
    expect(r.outcome.ok).toBe(true);
    const a = r.activity!;
    expect(a.kind).toBe("reply");
    expect(a.guestId).toBe("G1");
    expect(a.environment).toBe("simulation");
    expect(a.interpretation?.provider).toBe("deterministic-fallback");
    expect(a.interpretation?.interpretation.attendance.value).toBe("yes");
    expect(a.decision?.attendance).toBe("confirmed");
    expect(a.before?.status).toBe("INVITED");
    expect(a.after?.status).toBe("CONFIRMED");
    expect(a.headcountBefore).toBe(0);
    expect(a.headcountAfter).toBe(2);
    expect(a.steps.map((s) => s.id)).toEqual([
      "received",
      "sender",
      "interpretation",
      "rules",
      "allocation",
      "communication",
      "final",
    ]);
    expect(a.steps.every((s) => s.durationMs >= 0 && s.startMs >= 0)).toBe(true);
    expect(a.totalMs).toBeGreaterThan(0);
  });

  it("records a rejected reply as an error trace and makes no interpretation call", async () => {
    let calls = 0;
    const svc = new EventService({
      repository: new InMemoryEventRepository(),
      interpret: async (m) => {
        calls += 1;
        return fallbackResult(m);
      },
      now: () => 1_000_000,
    });
    await svc.activate(config, guests, "t");
    const r = await svc.reply({ from: "stranger@example.net", body: "Yes" });
    expect(r.outcome.ok).toBe(false);
    expect(r.activity?.kind).toBe("rejected_reply");
    expect(r.activity?.steps.find((s) => s.id === "sender")?.status).toBe("error");
    expect(r.activity?.steps.find((s) => s.id === "interpretation")?.status).toBe("skipped");
    expect(calls).toBe(0);
  });

  it("returns a clear outcome and no activity when no event is loaded", async () => {
    const svc = service(new InMemoryEventRepository());
    for (const r of [
      await svc.reply({ from: "a@b.c", body: "yes" }),
      await svc.reminders(),
      await svc.close(),
    ]) {
      expect(r.outcome).toMatchObject({ ok: false, code: "no_event" });
      expect(r.activity).toBeNull();
    }
  });

  it("closes once, is idempotent, and records one closure trace", async () => {
    const repo = new InMemoryEventRepository();
    const svc = service(repo);
    await svc.activate(config, guests, "t");
    const first = await svc.close();
    expect(first.snapshot?.state.closed).toBe(true);
    expect(first.snapshot?.state.report).not.toBeNull();
    const second = await svc.close();
    expect(second.activity).toBeNull();
    expect(JSON.stringify(second.snapshot?.state.report)).toBe(
      JSON.stringify(first.snapshot?.state.report),
    );
    const kinds = (await repo.listActivity()).map((a) => a.kind);
    expect(kinds.filter((k) => k === "close")).toHaveLength(1);
  });

  it("closes automatically only when the simulated window has passed", async () => {
    const repo = new InMemoryEventRepository();
    const svc = service(repo);
    await svc.activate(config, guests, "t");
    expect(await svc.closeIfDue()).toBeNull();
    await svc.jumpToWindowEnd();
    const r = await svc.closeIfDue();
    expect(r?.snapshot?.state.closed).toBe(true);
    expect(r?.activity?.kind).toBe("auto_close");
    expect(await svc.closeIfDue()).toBeNull();
  });

  it("waitlists a whole party that does not fit and keeps headcount within capacity", async () => {
    const svc = service(new InMemoryEventRepository());
    await svc.activate(config, guests, "t");
    await svc.reply({ from: "guest1@example.com", body: "Yes, party of 3" });
    const r = await svc.reply({ from: "guest2@example.com", body: "Yes" });
    expect(r.activity?.after?.seat).toBe("WAITLISTED");
    expect(r.activity?.headcountAfter).toBeLessThanOrEqual(config.venueCapacity);
  });

  it("reminders and clock operations persist through the repository", async () => {
    const repo = new InMemoryEventRepository();
    const svc = service(repo);
    await svc.activate(config, guests, "t");
    await svc.advanceClock(config.reminderGapMinutes);
    expect((await repo.load())?.clockOffsetMs).toBe(30 * 60_000);
    const r = await svc.reminders();
    expect(r.activity?.kind).toBe("reminders");
    expect(r.snapshot?.state.messages.some((m) => m.kind === "reminder")).toBe(true);
  });

  it("reset removes the event and its activity", async () => {
    const repo = new InMemoryEventRepository();
    const svc = service(repo);
    await svc.activate(config, guests, "t");
    await svc.reset();
    expect(await svc.getSnapshot()).toBeNull();
    expect(await svc.listActivity()).toEqual([]);
  });
});

describe("ResilientEventRepository", () => {
  it("keeps working in memory when storage fails, and reports the failure once", async () => {
    const st = new FakeStorage();
    st.full = true;
    const flags: boolean[] = [];
    const repo = new ResilientEventRepository(new BrowserEventRepository(st), (f) => flags.push(f));
    const svc = service(repo);
    await svc.activate(config, guests, "t");
    await svc.reply({ from: "guest1@example.com", body: "Yes" });
    expect(flags).toEqual([true]);
    expect((await repo.load())?.state.guests[0].status).toBe("CONFIRMED");
    expect((await repo.listActivity()).length).toBe(2);
  });
  it("recovers when storage works again", async () => {
    const st = new FakeStorage();
    const flags: boolean[] = [];
    const repo = new ResilientEventRepository(new BrowserEventRepository(st), (f) => flags.push(f));
    st.full = true;
    await service(repo).activate(config, guests, "t");
    st.full = false;
    await service(repo).reminders();
    expect(flags).toEqual([true, false]);
  });
});

describe("attentionItems", () => {
  it("lists unsure replies, unresolved plus-ones and silent VIPs from the real state", async () => {
    const svc = service(new InMemoryEventRepository());
    await svc.activate(config, guests, "t");
    await svc.reply({ from: "guest1@example.com", body: "maybe, not sure yet" });
    const snap = await svc.getSnapshot();
    const items = attentionItems(snap!.state);
    expect(items.map((i) => i.kind)).toContain("unsure");
    expect(items.map((i) => i.kind)).toContain("vip_silent");
    expect(items.find((i) => i.kind === "unsure")?.guest.guest.guestId).toBe("G1");
  });
});
