import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWorkspaceContext, withWorkspace } from "@/lib/database/transaction";
import { resolveWorkspace, summarizeWorkspace } from "@/lib/database/workspace";
import {
  asSqlLike,
  dbEnabled,
  newClient,
  newWorkspace,
  readRepoFile,
  type Sql,
  type TestWorkspace,
} from "./support";

const TABLES = [
  "events",
  "guests",
  "workspaces",
  "audit_log",
  "audit_action",
  "audit_entity_type",
  "provisioning_config",
  "schema_migrations",
];
const NO_SELECT = [
  "workspaces",
  "audit_log",
  "audit_action",
  "audit_entity_type",
  "provisioning_config",
  "schema_migrations",
];

describe.skipIf(!dbEnabled)("restricted role security (as bb_app through the pooler)", () => {
  const sql: Sql = dbEnabled ? newClient(1) : (undefined as never);
  const adapter = dbEnabled ? asSqlLike(sql) : (undefined as never);
  let a: TestWorkspace;
  let b: TestWorkspace;
  let templateId: string;

  beforeAll(async () => {
    a = await newWorkspace(sql);
    b = await newWorkspace(sql);
    const rows = await sql`select bb.template_workspace_id() as id`;
    templateId = rows[0].id as string;
    expect(templateId).toBeTruthy();
  });
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it("the catalog audit reports PASS on every check", async () => {
    const rows = await sql.unsafe(readRepoFile("supabase/audit/catalog-audit.sql"));
    const failing = rows.filter((r) => r.status !== "PASS").map((r) => r.check_id);
    expect(failing).toEqual([]);
    expect(rows.length).toBeGreaterThanOrEqual(15);
  });

  it("a workspace sees exactly its own copy of the template (3 events, 98 guests)", async () => {
    expect(await summarizeWorkspace(adapter, a.context)).toEqual({ events: 3, guests: 98 });
    expect(await summarizeWorkspace(adapter, b.context)).toEqual({ events: 3, guests: 98 });
  });

  it("workspace A cannot read workspace B by scan or by exact id", async () => {
    const bEvent = await withWorkspace(
      adapter,
      b.context,
      async (q) => (await q`select id from bb.events limit 1`)[0].id as string,
    );
    await withWorkspace(adapter, a.context, async (q) => {
      const foreign =
        await q`select count(*)::int as n from bb.events where workspace_id <> bb.current_workspace_id()`;
      const foreignGuests =
        await q`select count(*)::int as n from bb.guests where workspace_id <> bb.current_workspace_id()`;
      const byId = await q`select count(*)::int as n from bb.events where id = ${bEvent}`;
      expect([foreign[0].n, foreignGuests[0].n, byId[0].n]).toEqual([0, 0, 0]);
    });
  });

  it("KNOWN LIMITATION (documented): the role can set the context itself and then read another workspace", async () => {
    const bId = b.context.workspaceId;
    const rows = await sql.begin(async (tx) => {
      await tx`select pg_catalog.set_config('app.workspace_id', ${bId}, true)`;
      return tx`select count(*)::int as n from bb.events`;
    });
    // RLS keyed to a settable value guards against query mistakes, not against arbitrary SQL as bb_app.
    expect(rows[0].n).toBeGreaterThan(0);
  });

  it.each(TABLES)("direct writes to bb.%s are denied", async (table) => {
    for (const statement of [
      `insert into bb.${table} default values`,
      `update bb.${table} set ctid = ctid where false`,
      `delete from bb.${table} where false`,
    ]) {
      await expect(sql.unsafe(statement), statement).rejects.toMatchObject({ code: "42501" });
    }
  });

  it.each(NO_SELECT)("bb.%s cannot even be read", async (table) => {
    await expect(sql.unsafe(`select 1 from bb.${table} limit 1`)).rejects.toMatchObject({
      code: "42501",
    });
  });

  it("DDL, role switching and disabling row security are all denied", async () => {
    await expect(sql.unsafe("create table bb.zz_probe (id int)")).rejects.toMatchObject({
      code: "42501",
    });
    await expect(sql.unsafe("create table public.zz_probe (id int)")).rejects.toMatchObject({
      code: "42501",
    });
    await expect(sql.unsafe("create schema zz_probe")).rejects.toMatchObject({ code: "42501" });
    await expect(sql.unsafe("set role postgres")).rejects.toMatchObject({ code: "42501" });
    await expect(
      sql.begin(async (tx) => {
        await tx`set local row_security = off`;
        return tx`select count(*) from bb.events`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("the template is readable through its context but not writable", async () => {
    const t = createWorkspaceContext(templateId);
    expect(await summarizeWorkspace(adapter, t)).toEqual({ events: 3, guests: 98 });
    await expect(sql.unsafe("update bb.events set name = name where false")).rejects.toMatchObject({
      code: "42501",
    });
  });

  it("tokens: unknown, malformed and valid hashes resolve correctly", async () => {
    expect(await resolveWorkspace(adapter, "f".repeat(64))).toBeNull();
    expect(await resolveWorkspace(adapter, "not-a-hash")).toBeNull();
    expect((await resolveWorkspace(adapter, a.tokenHash))?.workspaceId).toBe(a.context.workspaceId);
  });

  it("provisioning is idempotent for the same token and rejects malformed hashes", async () => {
    const again = await sql.begin(
      (tx) =>
        tx`select provision_status, provisioned_workspace_id from bb.create_workspace_from_template(${a.tokenHash})`,
    );
    expect(again[0].provision_status).toBe("EXISTING");
    expect(again[0].provisioned_workspace_id).toBe(a.context.workspaceId);
    await expect(sql`select * from bb.create_workspace_from_template('zzz')`).rejects.toMatchObject(
      { code: "22023" },
    );
  });

  it("a search_path attack with a shadowing temp function cannot change security-definer behaviour", async () => {
    await sql.unsafe(
      "create function pg_temp.clock_timestamp() returns timestamptz language sql as $$ select 'epoch'::timestamptz $$",
    );
    try {
      const ctx = await resolveWorkspace(adapter, a.tokenHash);
      expect(ctx?.workspaceId).toBe(a.context.workspaceId);
    } finally {
      await sql.unsafe("drop function pg_temp.clock_timestamp()");
    }
  });

  // Limited or deferred without the removed test-only functions (see docs/database/testing.md):
  it.todo(
    "cap exactness under a 25-way burst (needs profile CAP and a verified zero-live baseline)",
  );
  it.todo("creation-rate exactness (needs profile RATE and a full rate window between runs)");
  it.todo("token expiry and sliding-extension limits (needs profile EXPIRY, minutes of waiting)");
  it.todo(
    "template triggers against the owner, purge, mid-clone rollback (owner-run probes, manual)",
  );
});
