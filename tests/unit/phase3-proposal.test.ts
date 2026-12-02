import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Guardrails for the Phase 3 database proposal. It is a design document: it must parse, it must stay out of the executable migration folder,
// and it must not widen the application role's privileges.

const root = path.resolve(import.meta.dirname, "..", "..");
const file = path.join(root, "docs", "production", "phase3", "proposed-migrations-v3.sql");

describe("Phase 3 migration proposal", () => {
  const sql = readFileSync(file, "utf8");

  it("is valid PostgreSQL grammar (parsed offline; nothing is executed)", async () => {
    const { parse } = await import("libpg-query");
    const result = await parse(sql);
    expect(result.stmts.length).toBeGreaterThan(30);
  });
  it("is not inside db/migrations, so no tool can apply it by accident", () => {
    const names = readdirSync(path.join(root, "db", "migrations"));
    expect(names.some((n) => /v3|phase3|apply_event_transition/i.test(n))).toBe(false);
    for (const n of names)
      expect(readFileSync(path.join(root, "db", "migrations", n), "utf8")).not.toContain(
        "apply_event_transition",
      );
    expect(existsSync(file)).toBe(true);
  });
  it("grants the application role no write privilege on any table", () => {
    const grants = sql.split("\n").filter((l) => /^\s*grant\b/i.test(l));
    expect(grants.length).toBeGreaterThan(0);
    for (const g of grants)
      expect(g, g).not.toMatch(/\b(insert|update|delete|truncate|all)\b.*\bon\b/i);
  });
  it("enables row level security on every new table and never creates a write policy", () => {
    const created = [...sql.matchAll(/create table (bb\.\w+)/gi)].map((m) => m[1]);
    for (const t of created)
      expect(sql, t).toMatch(
        new RegExp(`alter table ${t.replace(".", "\\.")}\\s+enable row level security`, "i"),
      );
    expect(sql).not.toMatch(/create policy[^;]*for (insert|update|delete|all)/i);
  });
  it("pins the search_path and revokes public execute on the write function", () => {
    expect(sql).toMatch(/security definer\s+set search_path = pg_catalog, pg_temp/i);
    expect(sql).toMatch(/revoke all on function bb\.apply_event_transition[^;]*from public/i);
  });
  it("stores no credentials and no service-role references", () => {
    expect(sql).not.toMatch(/service_role|password|secret|api[_-]?key/i);
  });
});
