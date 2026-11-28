import { describe, expect, it } from "vitest";
import { DEMO_EVENTS } from "@/lib/demo/data";
import { summarizeEvent } from "@/lib/demo/metrics";
import {
  executeStringsWithMultipleStatements,
  lexCheck,
} from "../../scripts/db/lib/migration-builder.mjs";
import {
  TEMPLATE_VERSION,
  buildSeedSql,
  buildTemplateModel,
} from "../../scripts/db/lib/template-builder.mjs";

const model = buildTemplateModel(DEMO_EVENTS);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("template model versus the M1 fixture", () => {
  it("reproduces every event's totals exactly as the M1 dashboard computes them", () => {
    for (const e of DEMO_EVENTS) {
      const s = summarizeEvent(e);
      const t = model.totals[e.id];
      expect(t.invited, e.id).toBe(s.invited);
      expect(t.CONFIRMED, e.id).toBe(s.confirmed);
      expect(t.PENDING, e.id).toBe(s.pending);
      expect(t.DECLINED, e.id).toBe(s.declined);
      expect(t.WAITLISTED, e.id).toBe(s.waitlisted);
      expect(t.plusOnesConfirmed, e.id).toBe(s.plusOnes);
      expect(t.CONFIRMED + t.plusOnesConfirmed, e.id).toBe(s.seatsUsed);
      expect(s.seatsUsed, e.id).toBeLessThanOrEqual(e.capacity);
    }
  });

  it("matches the approved EV-01 figures: 60 invited, 30/17/9/4, 16 plus-ones, 46 of 48 seats", () => {
    const t = model.totals["EV-01"];
    expect([t.invited, t.CONFIRMED, t.PENDING, t.DECLINED, t.WAITLISTED]).toEqual([
      60, 30, 17, 9, 4,
    ]);
    expect(t.plusOnesConfirmed).toBe(16);
    expect(t.CONFIRMED + t.plusOnesConfirmed).toBe(46);
    expect(DEMO_EVENTS.find((e) => e.id === "EV-01")?.capacity).toBe(48);
  });

  it("keeps invited equal to the four exclusive guest states", () => {
    for (const t of Object.values(model.totals) as Array<Record<string, number>>) {
      expect(t.CONFIRMED + t.PENDING + t.DECLINED + t.WAITLISTED).toBe(t.invited);
    }
  });

  it("is deterministic and content-addressed", () => {
    expect(buildTemplateModel(DEMO_EVENTS).sha256).toBe(model.sha256);
    expect(model.sha256).toMatch(/^[0-9a-f]{64}$/);
    const altered = structuredClone(DEMO_EVENTS);
    altered[0].guests[0].name = `${altered[0].guests[0].name}x`;
    expect(buildTemplateModel(altered).sha256).not.toBe(model.sha256);
  });

  it("uses unique, well-formed deterministic ids", () => {
    const ids = [
      model.workspaceId,
      ...model.events.map((e: { id: string }) => e.id),
      ...model.guests.map((g: { id: string }) => g.id),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(UUID);
  });

  it("contains only synthetic example.com addresses and the guest identifiers from the fixture", () => {
    for (const g of model.guests as Array<{
      email: string;
      external_id: string;
      event_id: string;
    }>) {
      expect(g.email.endsWith("@example.com")).toBe(true);
    }
    for (const e of model.events as Array<{ host_email: string }>)
      expect(e.host_email.endsWith("@example.com")).toBe(true);
    expect(model.guests).toHaveLength(DEMO_EVENTS.reduce((n, e) => n + e.guests.length, 0));
  });

  it("satisfies every database constraint it will be inserted under", () => {
    for (const e of model.events as Array<Record<string, unknown>>) {
      expect(String(e.code).trim()).not.toBe("");
      expect(String(e.name).trim()).not.toBe("");
      expect(String(e.host_email).trim()).not.toBe("");
      for (const k of ["capacity", "reminder_gap_minutes", "rsvp_window_minutes"]) {
        expect(Number.isInteger(e[k]) && (e[k] as number) > 0).toBe(true);
      }
    }
    const seen = new Set<string>();
    for (const g of model.guests as Array<Record<string, unknown>>) {
      const key = `${g.event_id}:${g.external_id}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
      for (const k of ["external_id", "name", "email", "rsvp_status"])
        expect(String(g[k]).trim()).not.toBe("");
      expect(typeof g.vip).toBe("boolean");
      expect(
        g.plus_ones === null || (Number.isInteger(g.plus_ones) && (g.plus_ones as number) >= 0),
      ).toBe(true);
    }
  });
});

describe("seed.sql", () => {
  const apply = buildSeedSql(model);
  const rehearsal = buildSeedSql(model, { rehearsal: true });

  it("is one clean statement and inserts every guest exactly once", () => {
    for (const t of [apply, rehearsal]) {
      const lex = lexCheck(t);
      expect(lex.ok).toBe(true);
      expect(lex.topLevelStatements).toBe(1);
      expect(executeStringsWithMultipleStatements(t)).toEqual([]);
    }
    for (const g of model.guests as Array<{ id: string }>)
      expect(apply.split(g.id).length - 1).toBe(1);
  });

  it("never updates, deletes or drops, and only inserts", () => {
    expect(apply).not.toMatch(/\b(update|delete|truncate|drop|alter)\b/i);
    expect((apply.match(/\binsert into\b/gi) ?? []).length).toBe(2 + model.events.length);
  });

  it("is idempotent for identical content and refuses to touch drifted content", () => {
    expect(apply).toContain(`template_sha256 into v_existing`);
    expect(apply).toContain(`if v_existing <> '${model.sha256}' then`);
    expect(apply).toMatch(
      /BB_SEED_DRIFT: template version 1 exists with different content, refusing to modify it/,
    );
    expect(apply).toMatch(/\n {4}return;\n/);
    expect(TEMPLATE_VERSION).toBe(1);
  });

  it("allows template inserts only through the seeding setting and asserts the fixture totals", () => {
    expect(apply).toMatch(/set local bb\.seeding = 'on'/);
    expect(apply).toContain("BB_ASSERT: EV-01 CONFIRMED count mismatch");
    expect(apply).toMatch(/<> 30 then/);
    expect(apply).toMatch(/<> 16 then/);
  });

  it("rehearsal aborts instead of returning, and always ends in the deliberate exception", () => {
    expect(rehearsal).not.toMatch(/\n {4}return;\n/);
    expect(rehearsal.match(/BB_REHEARSAL_OK/g)?.length).toBe(2);
    expect(rehearsal).toMatch(
      /raise exception 'BB_REHEARSAL_OK: template version 1 inserted and asserted[^\n]*\nend\n\$bb_seed\$;\n$/,
    );
    expect(apply).not.toMatch(/BB_REHEARSAL_OK/);
  });
});
