import { describe, expect, it } from "vitest";
import {
  ContextLeakError,
  DatabaseUnavailableError,
  ProvisioningBusyError,
  mapDatabaseError,
} from "@/lib/database/errors";
import {
  createWorkspaceContext,
  serialize,
  withWorkspace,
  type Row,
  type SqlLike,
  type TagFn,
} from "@/lib/database/transaction";
import { provisionWorkspace, resolveWorkspace, summarizeWorkspace } from "@/lib/database/workspace";

const WS = "123e4567-e89b-42d3-a456-426614174000";
const HASH = "a".repeat(64);

interface Call {
  text: string;
  values: unknown[];
}

function fakeSql(handler: (call: Call) => Row[] | Promise<Row[]>, calls: Call[] = []) {
  const sql: SqlLike = {
    async begin(fn) {
      const tx: TagFn = async (strings, ...values) => {
        const call = { text: strings.join("?"), values };
        calls.push(call);
        return handler(call);
      };
      return fn(tx);
    },
  };
  return { sql, calls };
}

describe("workspace context", () => {
  it("is created only from a valid uuid and is frozen", () => {
    expect(() => createWorkspaceContext("nope")).toThrow();
    expect(Object.isFrozen(createWorkspaceContext(WS))).toBe(true);
  });

  it("rejects a forged context object", async () => {
    const { sql } = fakeSql(() => []);
    await expect(withWorkspace(sql, { workspaceId: WS } as never, async () => 1)).rejects.toThrow(
      /validated WorkspaceContext/,
    );
  });
});

describe("withWorkspace", () => {
  it("checks for a leaked context first, then sets the context transaction-locally", async () => {
    const { sql, calls } = fakeSql(({ text }) =>
      text.includes("as leaked") ? [{ leaked: null }] : [],
    );
    const result = await withWorkspace(sql, createWorkspaceContext(WS), async (q) => {
      await q`select 1`;
      return "done";
    });
    expect(result).toBe("done");
    expect(calls[0].text).toContain("current_setting('app.workspace_id', true)");
    expect(calls[1].text).toMatch(/set_config\('app\.workspace_id', \?, true\)/);
    expect(calls[1].values).toEqual([WS]);
    expect(calls[2].text).toBe("select 1");
  });

  it("aborts without running user code when the context was already set (pooled-connection leak)", async () => {
    let ran = false;
    const { sql } = fakeSql(() => [{ leaked: "someone-else" }]);
    await expect(
      withWorkspace(sql, createWorkspaceContext(WS), async () => {
        ran = true;
      }),
    ).rejects.toBeInstanceOf(ContextLeakError);
    expect(ran).toBe(false);
  });

  it("propagates errors from user code", async () => {
    const { sql } = fakeSql(({ text }) => (text.includes("as leaked") ? [{ leaked: null }] : []));
    await expect(
      withWorkspace(sql, createWorkspaceContext(WS), async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
  });
});

describe("serialize (no pipelining inside a transaction)", () => {
  it("never has more than one statement in flight even when callers fire them concurrently", async () => {
    let inFlight = 0;
    let max = 0;
    const tx: TagFn = async (strings) => {
      inFlight += 1;
      max = Math.max(max, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return [{ q: strings[0] }];
    };
    const q = serialize(tx);
    const results = await Promise.all([q`a`, q`b`, q`c`, q`d`, q`e`]);
    expect(max).toBe(1);
    expect(results.map((r) => r[0].q)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("keeps running later statements after an earlier one fails", async () => {
    const tx: TagFn = async (strings) => {
      if (strings[0] === "bad") throw new Error("bad");
      return [{ ok: strings[0] }];
    };
    const q = serialize(tx);
    const [a, b] = await Promise.allSettled([q`bad`, q`good`]);
    expect(a.status).toBe("rejected");
    expect(b.status).toBe("fulfilled");
  });
});

describe("workspace functions", () => {
  it("resolveWorkspace returns null for a malformed hash without touching the database", async () => {
    const { sql, calls } = fakeSql(() => []);
    expect(await resolveWorkspace(sql, "short")).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("resolveWorkspace returns a validated context or null", async () => {
    expect((await resolveWorkspace(fakeSql(() => [{ id: WS }]).sql, HASH))?.workspaceId).toBe(WS);
    expect(await resolveWorkspace(fakeSql(() => [{ id: null }]).sql, HASH)).toBeNull();
  });

  it("provisionWorkspace maps every status and builds a context only for created or existing workspaces", async () => {
    const created = await provisionWorkspace(
      fakeSql(() => [{ provision_status: "CREATED", provisioned_workspace_id: WS }]).sql,
      HASH,
    );
    expect(created.status).toBe("CREATED");
    expect(created.context?.workspaceId).toBe(WS);
    for (const status of ["AT_CAPACITY", "RATE_LIMITED", "NO_TEMPLATE"]) {
      const r = await provisionWorkspace(
        fakeSql(() => [{ provision_status: status, provisioned_workspace_id: null }]).sql,
        HASH,
      );
      expect(r).toEqual({ status, context: null });
    }
  });

  it("provisionWorkspace rejects an unknown status and a malformed hash", async () => {
    await expect(
      provisionWorkspace(
        fakeSql(() => [{ provision_status: "WAT", provisioned_workspace_id: null }]).sql,
        HASH,
      ),
    ).rejects.toThrow();
    await expect(provisionWorkspace(fakeSql(() => []).sql, "nope")).rejects.toThrow(/malformed/);
  });

  it("maps lock timeouts and connection failures to typed errors without leaking details", async () => {
    const busy = {
      sql: {
        begin: async () => Promise.reject(Object.assign(new Error("lock"), { code: "55P03" })),
      },
    } as { sql: SqlLike };
    await expect(provisionWorkspace(busy.sql, HASH)).rejects.toBeInstanceOf(ProvisioningBusyError);
    const down = {
      begin: async () =>
        Promise.reject(
          Object.assign(new Error("postgres://user:pw@host"), { code: "ECONNREFUSED" }),
        ),
    } as SqlLike;
    const error = await resolveWorkspace(down, HASH).catch((e: Error) => e);
    expect(error).toBeInstanceOf(DatabaseUnavailableError);
    expect((error as Error).message).not.toContain("pw");
  });

  it("summarizeWorkspace returns PII-free counts inside a workspace transaction", async () => {
    const { sql, calls } = fakeSql(({ text }) => {
      if (text.includes("as leaked")) return [{ leaked: null }];
      if (text.includes("from bb.events")) return [{ n: 3 }];
      if (text.includes("from bb.guests")) return [{ n: 98 }];
      return [];
    });
    expect(await summarizeWorkspace(sql, createWorkspaceContext(WS))).toEqual({
      events: 3,
      guests: 98,
    });
    expect(calls.some((c) => c.text.includes("name") || c.text.includes("email"))).toBe(false);
  });
});

describe("mapDatabaseError", () => {
  it("passes unknown errors through and never invents connection detail", () => {
    const e = new Error("plain");
    expect(mapDatabaseError(e)).toBe(e);
    expect(mapDatabaseError("x")).toBeInstanceOf(Error);
    expect(mapDatabaseError(Object.assign(new Error("x"), { code: "53300" }))).toBeInstanceOf(
      DatabaseUnavailableError,
    );
  });
});
