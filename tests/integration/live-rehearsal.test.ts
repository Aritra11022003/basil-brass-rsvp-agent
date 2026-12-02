import { spawnSync } from "node:child_process";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import {
  confirmationToken,
  loadLiveSql,
  runRehearsal,
  EXPECTED_FUNCTIONS,
} from "../../scripts/db/lib/live-rehearsal.mjs";
import { refusal } from "../../scripts/db/live-rehearsal.mjs";

// The rehearsal tooling itself, run against an in-process PostgreSQL. This proves the checks are real: they pass on the migration as written, and they
// FAIL when the migration is weakened. It also proves the command-line gates. Nothing here touches Supabase.

const root = path.resolve(import.meta.dirname, "..", "..");
const { up, down } = loadLiveSql(root);

function executor(db: PGlite) {
  return {
    query: async (text: string, params: unknown[] = []) =>
      (await db.query(text, params as never[])).rows,
    exec: async (text: string) => void (await db.exec(text)),
    transaction: <T>(
      fn: (tx: { query: (t: string, p?: unknown[]) => Promise<unknown[]> }) => Promise<T>,
    ) =>
      db.transaction(async (tx) =>
        fn({ query: async (t, p = []) => (await tx.query(t, p as never[])).rows }),
      ),
    close: async () => {},
  };
}
async function fresh() {
  const db = new PGlite();
  await db.exec(
    "create role anon nologin; create role authenticated nologin; create role service_role nologin;",
  );
  return db;
}

const open: PGlite[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

describe("rehearsal checks", () => {
  it("pass on the migration as written: privileges, behaviour, races, rollback and re-application", async () => {
    const db = await fresh();
    open.push(db);
    const lines: string[] = [];
    const out = await runRehearsal({
      connect: async () => executor(db),
      up,
      down,
      log: (l: string) => lines.push(l),
    });
    expect(out.results.filter((r: { ok: boolean }) => !r.ok)).toEqual([]);
    expect(out.ok).toBe(true);
    expect(out.results.length).toBeGreaterThanOrEqual(20);
    // the final state is "applied and empty"
    expect(
      (
        await db.query<{ n: number }>(
          "select count(*)::int as n from pg_proc where proname like 'bb\\_live\\_%'",
        )
      ).rows[0].n,
    ).toBe(EXPECTED_FUNCTIONS.length);
    expect(lines.join("\n")).not.toMatch(/postgres(ql)?:\/\//i);
  }, 180_000);

  it("can leave the project rolled back instead", async () => {
    const db = await fresh();
    open.push(db);
    const out = await runRehearsal({
      connect: async () => executor(db),
      up,
      down,
      finalState: "rolled-back",
    });
    expect(out.ok).toBe(true);
    expect(
      (await db.query<{ g: boolean }>("select to_regnamespace('bb_live') is null as g")).rows[0].g,
    ).toBe(true);
  }, 180_000);

  it("refuse to run over an existing installation unless asked to reset it", async () => {
    const db = await fresh();
    open.push(db);
    await db.exec(up);
    const refused = await runRehearsal({ connect: async () => executor(db), up, down });
    expect(refused.ok).toBe(false);
    expect(refused.results[0].detail).toMatch(/already applied|bb_live exists/i);
    const reset = await runRehearsal({ connect: async () => executor(db), up, down, reset: true });
    expect(reset.ok).toBe(true);
  }, 180_000);

  it.each([
    [
      "a function left executable by anon and PUBLIC",
      (s: string) =>
        s.replace(
          "revoke all on function public.bb_live_get_event(text) from public, anon, authenticated;\n",
          "",
        ),
      /execute privilege/,
    ],
    [
      "row level security switched off on a table",
      (s: string) => s.replace("alter table bb_live.deliveries enable row level security;\n", ""),
      /row level security/,
    ],
    [
      "the claim rule removed from the delivery write",
      (s: string) =>
        s.replace(
          "and ((v_state = 'sending' and d.attempts = v_attempts - 1) or (v_state <> 'sending' and d.attempts = v_attempts))",
          "",
        ),
      /deliveries|parallel claims/,
    ],
    [
      "the audit trigger removed",
      (s: string) =>
        s.replace(
          "create trigger audit_log_no_change before update or delete on bb_live.audit_log\n  for each row execute function bb_live.audit_log_immutable();",
          "",
        ),
      /audit log is append-only/,
    ],
  ])(
    "FAIL when the migration is weakened: %s",
    async (_name, weaken, failing) => {
      const weak = weaken(up);
      expect(weak).not.toBe(up); // the mutation really changed the script
      const db = await fresh();
      open.push(db);
      const out = await runRehearsal({ connect: async () => executor(db), up: weak, down });
      expect(out.ok).toBe(false);
      expect(
        out.results.some((r: { ok: boolean; name: string }) => !r.ok && failing.test(r.name)),
      ).toBe(true);
    },
    180_000,
  );
});

describe("the command-line gates", () => {
  const token = confirmationToken(up, down);
  const ownerOk = { ok: true as const };
  const ref = "abcdefghijklmnopqrst";
  const base = {
    execute: true,
    confirm: token,
    token,
    owner: ownerOk,
    appRef: undefined as string | undefined,
    allowedRef: ref,
    env: {} as Record<string, string>,
  };

  it("proceeds only with the token, a valid owner connection, a project that is not the application's, and a non-production environment", () => {
    expect(refusal(base)).toBeNull();
    expect(refusal({ ...base, execute: false })).toBeNull(); // a dry run never needs approval
    expect(refusal({ ...base, confirm: undefined })).toMatch(/confirm/);
    expect(refusal({ ...base, confirm: "0".repeat(20) })).toMatch(/confirm/);
    expect(refusal({ ...base, owner: { ok: false, reason: "no url" } as never })).toMatch(
      /owner connection/,
    );
    expect(refusal({ ...base, appRef: ref })).toMatch(/application's own project/);
    expect(refusal({ ...base, env: { VERCEL_ENV: "production" } })).toMatch(/production/);
    expect(refusal({ ...base, env: { NODE_ENV: "production" } })).toMatch(/production/);
  });

  it("the token changes when either script changes", () => {
    expect(confirmationToken(up + " ", down)).not.toBe(token);
    expect(confirmationToken(up, down + " ")).not.toBe(token);
  });

  const run = (args: string[], env: Record<string, string>) =>
    spawnSync(process.execPath, [path.join(root, "scripts/db/live-rehearsal.mjs"), ...args], {
      env: { PATH: process.env.PATH ?? "", ...env } as unknown as NodeJS.ProcessEnv,
      encoding: "utf8",
      timeout: 30_000,
    });

  it("the command line prints a plan and connects to nothing without --execute; refuses without the token or against the application's project", () => {
    const dry = run([], {});
    expect(dry.status).toBe(0);
    expect(dry.stdout).toMatch(/DRY RUN: nothing is connected to or changed/);
    expect(dry.stdout).toContain(token);
    const owner = `postgresql://postgres.${ref}:not-a-real-password@aws-0-eu-west-1.pooler.supabase.com:5432/postgres`;
    const noToken = run(["--execute"], {
      BB_OWNER_DATABASE_URL: owner,
      BB_ALLOWED_PROJECT_REF: ref,
    });
    expect(noToken.status).toBe(3);
    expect(noToken.stderr).toMatch(/Refusing: --confirm/);
    const sameProject = run(["--execute", `--confirm=${token}`], {
      BB_OWNER_DATABASE_URL: owner,
      BB_ALLOWED_PROJECT_REF: ref,
      SUPABASE_URL: `https://${ref}.supabase.co`,
    });
    expect(sameProject.status).toBe(3);
    expect(sameProject.stderr).toMatch(/application's own project/);
    const prod = run(["--execute", `--confirm=${token}`], {
      BB_OWNER_DATABASE_URL: owner,
      BB_ALLOWED_PROJECT_REF: ref,
      VERCEL_ENV: "production",
    });
    expect(prod.status).toBe(3);
    for (const r of [dry, noToken, sameProject, prod])
      expect(r.stdout + r.stderr).not.toContain("not-a-real-password");
  });
});
