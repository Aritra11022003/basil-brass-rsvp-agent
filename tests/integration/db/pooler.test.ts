import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  createWorkspaceContext,
  serialize,
  withWorkspace,
  type TagFn,
} from "@/lib/database/transaction";
import { asSqlLike, dbEnabled, newClient, type Sql } from "./support";

describe.skipIf(!dbEnabled)(
  "pooler compatibility (shared pooler, prepare:false, sequential queries)",
  () => {
    const sql: Sql = dbEnabled ? newClient(1) : (undefined as never);
    const adapter = dbEnabled ? asSqlLike(sql) : (undefined as never);
    afterAll(async () => {
      await sql?.end({ timeout: 5 });
    });

    it("connects as the restricted role with no privileged attributes", async () => {
      const [me] = await sql`
      select current_user as u, r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolbypassrls
      from pg_roles r where r.rolname = current_user`;
      expect(me.u).toBe("bb_app");
      expect([
        me.rolsuper,
        me.rolcreatedb,
        me.rolcreaterole,
        me.rolreplication,
        me.rolbypassrls,
      ]).toEqual([false, false, false, false, false]);
    });

    it("P1 runs basic statements without prepared statements", async () => {
      const rows = await sql`select 1 as one`;
      expect(rows[0].one).toBe(1);
    });

    it("P2 a transaction-local setting is visible inside its transaction", async () => {
      const id = randomUUID();
      const rows = await sql.begin(async (tx) => {
        const q = serialize(tx as unknown as TagFn);
        await q`select pg_catalog.set_config('app.workspace_id', ${id}, true)`;
        return q`select current_setting('app.workspace_id', true) as v`;
      });
      expect(rows[0].v).toBe(id);
    });

    it("P3 no context leaks across 200 alternating transactions on one client", async () => {
      const ids = [randomUUID(), randomUUID()];
      for (let i = 0; i < 200; i += 1) {
        const id = ids[i % 2];
        // withWorkspace aborts with ContextLeakError if the setting is not empty at transaction start.
        const seen = await withWorkspace(adapter, createWorkspaceContext(id), async (q) => {
          const r = await q`select current_setting('app.workspace_id', true) as v`;
          return r[0].v;
        });
        expect(seen).toBe(id);
      }
    });

    it("P3b no leakage across 5 concurrent clients sharing the pooler", async () => {
      const clients = Array.from({ length: 5 }, () => newClient(1));
      try {
        await Promise.all(
          clients.map(async (c, n) => {
            const a = asSqlLike(c);
            for (let i = 0; i < 40; i += 1) {
              const id = randomUUID();
              const seen = await withWorkspace(a, createWorkspaceContext(id), async (q) => {
                const r = await q`select current_setting('app.workspace_id', true) as v`;
                return r[0].v;
              });
              expect(seen, `client ${n} iteration ${i}`).toBe(id);
            }
          }),
        );
      } finally {
        await Promise.all(clients.map((c) => c.end({ timeout: 5 })));
      }
    });

    it("P4 sequential statements inside a transaction return the rows they asked for", async () => {
      for (let i = 0; i < 300; i += 1) {
        const rows = await sql.begin(async (tx) => {
          const q = serialize(tx as unknown as TagFn);
          const a = await q`select ${i}::int as n`;
          const b = await q`select ${i + 1}::int as n`;
          return [a[0].n, b[0].n];
        });
        expect(rows).toEqual([i, i + 1]);
      }
    });

    it("P5 CHARACTERIZATION ONLY: pipelined statements in one transaction (informational, never asserts safety)", async () => {
      const c = newClient(1);
      let outcome = "ok";
      try {
        const result = await Promise.race([
          c.begin(async (tx) =>
            Promise.all([
              tx`select 1 as v`,
              tx`select 2 as v`,
              tx`select 3 as v`,
              tx`select 4 as v`,
              tx`select 5 as v`,
            ]),
          ),
          new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 5000)),
        ]);
        if (result === "timeout") outcome = "timeout";
        else if (JSON.stringify(result.map((r) => r[0].v)) !== "[1,2,3,4,5]") outcome = "mismatch";
      } catch {
        outcome = "error";
      } finally {
        await c.end({ timeout: 2 }).catch(() => undefined);
      }
      console.info(
        `P5 pipelining characterization: ${outcome}. The data layer serialises statements regardless.`,
      );
      expect(["ok", "mismatch", "timeout", "error"]).toContain(outcome);
    });

    it("P6 connection reuse keeps the role and search_path stable across 200 calls", async () => {
      const first = await sql`select current_user as u, current_setting('search_path') as sp`;
      for (let i = 0; i < 200; i += 1) {
        const r = await sql`select current_user as u, current_setting('search_path') as sp`;
        expect(r[0]).toEqual(first[0]);
      }
    });

    it("P7 a failed statement aborts only its own transaction and the next one is clean", async () => {
      await expect(sql.begin((tx) => tx`select 1/0`)).rejects.toMatchObject({ code: "22012" });
      const rows = await sql`select 7 as n`;
      expect(rows[0].n).toBe(7);
    });

    it("P8 CHARACTERIZATION ONLY: whether an unencrypted client connection is refused (informational)", async () => {
      const c = (await import("postgres")).default(process.env.TEST_DATABASE_URL as string, {
        prepare: false,
        max: 1,
        ssl: false,
        connect_timeout: 8,
        fetch_types: false,
      });
      let outcome = "accepted";
      try {
        await c`select 1`;
      } catch {
        outcome = "refused";
      } finally {
        await c.end({ timeout: 2 }).catch(() => undefined);
      }
      console.info(
        `P8 plaintext connection: ${outcome}. The application always sets ssl: "require".`,
      );
      expect(["accepted", "refused"]).toContain(outcome);
    });
  },
);
