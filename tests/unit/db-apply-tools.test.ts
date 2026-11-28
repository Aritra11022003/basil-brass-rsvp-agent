import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  appendFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  deriveAppUrl,
  expandPlans,
  isRehearsalOk,
  parseProbeResult,
  sanitize,
  validateOwnerUrl,
  rehearsalMatchesApply,
  seedRehearsalMatches,
  validateArtifactShape,
} from "../../scripts/db/lib/apply-plan.mjs";
import {
  confirmToken,
  findCliMigrationFiles,
  loadStore,
  parseManifest,
} from "../../scripts/db/lib/artifact-store.mjs";
import { generateAll } from "../../scripts/db/lib/generate-all.mjs";
import { extractUnits, wrapAsFunction } from "../../scripts/db/lib/sql-units.mjs";
import { DEMO_EVENTS } from "@/lib/demo/data";
import { rehearseChain } from "../../scripts/db/lib/rehearse-chain.mjs";
import { runRolledBack } from "../../scripts/db/lib/rollback-runner.mjs";
import postgres from "postgres";
import { generatePassword, scramClientProof, scramVerifier } from "../../scripts/db/lib/scram.mjs";
import { lexCheck } from "../../scripts/db/lib/migration-builder.mjs";

const root = path.resolve(import.meta.dirname, "..", "..");
const REF = "abcdefghijklmnopqrst";
const HOST = "aws-0-ap-south-1.pooler.supabase.com";
const owner = (
  over: Partial<{ user: string; host: string; port: string; pw: string; q: string }> = {},
) =>
  `postgresql://${over.user ?? `postgres.${REF}`}:${over.pw ?? "ownerPassw0rd!"}@${over.host ?? HOST}:${over.port ?? "5432"}/postgres${over.q ?? ""}`;

describe("SCRAM-SHA-256 verifier", () => {
  it("reproduces the RFC 7677 client proof for password 'pencil' (validates the implementation)", () => {
    const salt = Buffer.from("W22ZaJ0SNY7soEsUEjb6gQ==", "base64");
    const authMessage =
      "n=user,r=rOprNGfwEbeRWgbNEkqO," +
      "r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096," +
      "c=biws,r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0";
    expect(scramClientProof("pencil", salt, 4096, authMessage).toString("base64")).toBe(
      "dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ=",
    );
  });

  it("produces PostgreSQL's pre-hashed secret format and never contains the password", () => {
    const pw = generatePassword();
    const v = scramVerifier(pw);
    expect(v).toMatch(
      /^SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]{24}\$[A-Za-z0-9+/=]{44}:[A-Za-z0-9+/=]{44}$/,
    );
    expect(v).not.toContain(pw);
    expect(scramVerifier(pw)).not.toBe(v);
  });

  it("is deterministic for a fixed salt and refuses short passwords", () => {
    const salt = Buffer.alloc(16, 7);
    expect(scramVerifier("x".repeat(30), { salt })).toBe(scramVerifier("x".repeat(30), { salt }));
    expect(() => scramVerifier("short")).toThrow();
  });
});

describe("owner URL validation", () => {
  it("accepts only the owner role on the allow-listed project through the session pooler", () => {
    expect(validateOwnerUrl(owner(), REF)).toMatchObject({ ok: true, projectRef: REF });
  });

  it.each([
    ["transaction pooler port", owner({ port: "6543" })],
    ["the application role", owner({ user: `bb_app.${REF}` })],
    ["service_role", owner({ user: `service_role.${REF}` })],
    ["another project", owner({ user: "postgres.zzzzzzzzzzzzzzzzzzzz" })],
    ["a direct host", owner({ host: `db.${REF}.supabase.co` })],
    ["TLS disabled", owner({ q: "?sslmode=disable" })],
    ["no password", `postgresql://postgres.${REF}@${HOST}:5432/postgres`],
    ["a host override in the query string", owner({ q: "?host=attacker.example" })],
    ["a port override in the query string", owner({ q: "?port=6543" })],
    ["extra startup options", owner({ q: "?options=-c%20role%3Dx&channel_binding=disable" })],
    ["a comma-separated host list", owner({ host: `attacker.example,${HOST}` })],
    ["a lookalike suffix", owner({ host: `evil.pooler.supabase.com.attacker.example` })],
    ["an uppercase or underscore host", owner({ host: "AWS_0.pooler.supabase.com" })],
    ["a duplicated sslmode", owner({ q: "?sslmode=require&ssl=false" })],
    [
      "sslmode=verify-full (not supported, would silently be weaker)",
      owner({ q: "?sslmode=verify-full" }),
    ],
    ["sslmode=verify-ca", owner({ q: "?sslmode=verify-ca" })],
    ["sslrootcert", owner({ q: "?sslrootcert=/etc/passwd" })],
    ["another database", owner().replace("/postgres", "/template1")],
    ["a hyphenated database", owner().replace("/postgres", "/my-db")],
    ["an uppercase scheme", owner().replace("postgresql", "POSTGRESQL")],
    ["an alternate scheme", owner().replace("postgresql", "postgresql+ssh")],
    [
      "userinfo confusion with @ in the password",
      `postgresql://postgres.${REF}:pw@evil.example@${HOST}:5432/postgres`,
    ],
    [
      "a slash in the password",
      `postgresql://postgres.${REF}:pw/evil.example@${HOST}:5432/postgres`,
    ],
    [
      "a fragment in the host",
      `postgresql://postgres.${REF}:pw12345678@evil.example#@${HOST}:5432/postgres`,
    ],
    ["an encoded @ in the user name", owner({ user: `postgres.${REF}%40evil.example` })],
    ["port 65536", owner({ port: "65536" })],
    ["port 0", owner({ port: "0" })],
    ["a trailing dot in the host", owner({ host: `${HOST}.` })],
    ["an IP address host", owner({ host: "127.0.0.1" })],
    ["invalid percent encoding", owner({ pw: "a%zz" })],
  ])("rejects %s", (_n, value) => {
    const r = validateOwnerUrl(value, REF);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("ownerPassw0rd");
  });

  it("hands the driver the validated host and port, never anything from the string's tail", () => {
    const r = validateOwnerUrl(owner({ q: "?sslmode=require" }), REF);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const sql = postgres({ ...r.connection, max: 1, ssl: "require", prepare: false });
    try {
      expect(sql.options.host).toEqual([HOST]);
      expect(sql.options.port).toEqual([5432]);
      expect(sql.options.user).toBe(`postgres.${REF}`);
    } finally {
      void sql.end({ timeout: 0 });
    }
  });

  it("rejects a missing or malformed allow-list and a missing URL", () => {
    expect(validateOwnerUrl(owner(), undefined).ok).toBe(false);
    expect(validateOwnerUrl(owner(), "short").ok).toBe(false);
    expect(validateOwnerUrl(undefined, REF).ok).toBe(false);
  });
});

describe("apply helpers", () => {
  it("derives the restricted transaction-pooler URL from the owner host", () => {
    const u = deriveAppUrl(owner(), REF, "p@ss/word+1");
    expect(u).toBe(`postgresql://bb_app.${REF}:p%40ss%2Fword%2B1@${HOST}:6543/postgres`);
  });

  it("sanitizes connection strings and listed secrets from any text", () => {
    const text = `failed postgresql://u:topSecretPw@host:5432/db and also topSecretPw again`;
    const out = sanitize(text, ["topSecretPw"]);
    expect(out).not.toContain("topSecretPw");
    expect(out).toContain("<redacted-url>");
  });

  it("parses probe results and rehearsal markers", () => {
    expect(parseProbeResult("BB_PROBE_RESULT pass=29 failures=[]")).toEqual({
      pass: 29,
      failures: [],
    });
    expect(parseProbeResult("BB_PROBE_RESULT pass=27 failures=[a:accepted b:23505]")).toEqual({
      pass: 27,
      failures: ["a:accepted", "b:23505"],
    });
    expect(parseProbeResult("something else")).toBeNull();
    expect(isRehearsalOk("BB_REHEARSAL_OK: x")).toBe(true);
    expect(isRehearsalOk("syntax error")).toBe(false);
  });

  it("always orders plans bootstrap, migrate, label, seed, probes, audit (before login), login and rejects unknown plans", () => {
    expect(expandPlans(["all"])).toEqual([
      "bootstrap",
      "migrate",
      "label",
      "seed",
      "probes",
      "audit",
      "login",
    ]);
    expect(expandPlans(["login", "audit", "migrate"])).toEqual(["migrate", "audit", "login"]);
    expect(expandPlans(["diagnostic", "migrate"])).toEqual(["diagnostic", "migrate"]);
    expect(expandPlans([])).toEqual(["status"]);
    expect(() => expandPlans(["drop"])).toThrow(/unknown plan/);
  });
});

describe("apply tool gating (real process runs, no database involved)", () => {
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(
      process.execPath,
      ["--no-warnings", path.join(root, "scripts/db/apply.mjs"), ...args],
      {
        env: {
          PATH: process.env.PATH ?? "",
          BB_SKIP_ENV_FILE: "1",
          ...env,
        } as unknown as NodeJS.ProcessEnv,
        encoding: "utf8",
        cwd: root,
      },
    );

  const token = confirmToken(readFileSync(path.join(root, "supabase/apply/CHECKSUMS.txt"), "utf8"));
  const good = { BB_OWNER_DATABASE_URL: owner(), BB_ALLOWED_PROJECT_REF: REF };

  it("a dry run prints the plan and the token, connects to nothing and exits 0", () => {
    const r = run(["all"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/DRY RUN: nothing is connected to or changed/);
    expect(r.stdout).toMatch(
      /plans, in order: bootstrap, migrate, label, seed, probes, audit, login/,
    );
    expect(r.stdout).toContain(`confirmation token for this exact artifact set: ${token}`);
    expect(r.stdout).toMatch(/artifact integrity \(manifest, hashes, structure\): ok/);
  });

  it("--execute without a confirmation token is refused before any connection", () => {
    const r = run(["migrate", "--execute"], good);
    expect(r.status).toBe(3);
    expect(r.stderr).toMatch(/--confirm=<token> is missing or does not match/);
  });

  it("a wrong token is refused", () => {
    expect(run(["migrate", "--execute", "--confirm=000000000000"], good).status).toBe(3);
  });

  it("BB_APPLY_APPROVED in the environment is not an approval", () => {
    const r = run(["migrate", "--execute"], { ...good, BB_APPLY_APPROVED: "yes" });
    expect(r.status).toBe(3);
    const loose = run(["migrate", "--execute", "--confirm=yes"], {
      ...good,
      BB_APPLY_APPROVED: "yes",
    });
    expect(loose.status).toBe(3);
  });

  it("a correct token with an invalid owner URL is refused without echoing it", () => {
    const r = run(["migrate", "--execute", `--confirm=${token}`], {
      BB_OWNER_DATABASE_URL: owner({ user: "service_role.x" }),
      BB_ALLOWED_PROJECT_REF: REF,
    });
    expect(r.status).toBe(2);
    expect(r.stderr + r.stdout).not.toContain("ownerPassw0rd");
  });

  it("a host-override URL is refused even with a correct token", () => {
    const r = run(["migrate", "--execute", `--confirm=${token}`], {
      BB_OWNER_DATABASE_URL: owner({ q: "?host=attacker.example" }),
      BB_ALLOWED_PROJECT_REF: REF,
    });
    expect(r.status).toBe(2);
    expect(r.stderr + r.stdout).not.toContain("ownerPassw0rd");
  });

  it("never prints the owner URL even in the dry run", () => {
    const r = run(["status"], good);
    expect(r.stdout).not.toContain("ownerPassw0rd");
    expect(r.stdout).toMatch(/owner connection configured and valid: yes/);
  });

  it("an unknown single-dash flag cannot turn into an execute", () => {
    const r = run(["migrate", "-execute"], good);
    expect(r.stdout).toMatch(/DRY RUN/);
  });
});

describe("artifact store and confirmation token", () => {
  const sandbox = () => {
    const dir = mkdtempSync(path.join(tmpdir(), "bb-store-"));
    cpSync(path.join(root, "supabase"), path.join(dir, "supabase"), { recursive: true });
    cpSync(path.join(root, "db"), path.join(dir, "db"), { recursive: true });
    return dir;
  };
  const withSandbox = (fn: (dir: string) => void) => {
    const dir = sandbox();
    try {
      fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("the committed manifest covers and verifies every executable file", () => {
    const store = loadStore(root);
    expect(store.problems).toEqual([]);
    expect(store.token).toMatch(/^[0-9a-f]{12}$/);
    expect(store.get("supabase/audit/catalog-audit.sql")).toContain("select");
    expect(store.get("supabase/seed.sql")).toBeDefined();
    expect(store.get("supabase/apply/bootstrap-roles.apply.sql")).toBeDefined();
  });

  it("a modified artifact fails closed and serves nothing", () => {
    withSandbox((dir) => {
      appendFileSync(
        path.join(dir, "supabase/apply/20261128000100_bb_foundation.apply.sql"),
        "\n-- x\n",
      );
      const store = loadStore(dir);
      expect(store.problems.join()).toMatch(/hash mismatch: supabase\/apply\/20261128000100/);
      expect(store.get("supabase/seed.sql")).toBeUndefined();
    });
  });

  it("a modified audit file, seed or probe fails closed", () => {
    for (const rel of [
      "supabase/audit/catalog-audit.sql",
      "supabase/seed.sql",
      "supabase/probes/template.probe.sql",
    ]) {
      withSandbox((dir) => {
        appendFileSync(path.join(dir, rel), "\n-- x\n");
        expect(loadStore(dir).problems.join()).toContain(`hash mismatch: ${rel}`);
      });
    }
  });

  it("a missing file fails closed", () => {
    withSandbox((dir) => {
      unlinkSync(path.join(dir, "supabase/apply/seed.rehearsal.sql"));
      expect(loadStore(dir).problems.join()).toMatch(/seed\.rehearsal\.sql/);
    });
  });

  it("a new migration source with no artifacts or manifest entry fails closed", () => {
    withSandbox((dir) => {
      writeFileSync(path.join(dir, "db/migrations/20261128000600_extra.sql"), "-- extra\n");
      expect(loadStore(dir).problems.join()).toMatch(
        /not covered by the manifest: db\/migrations\/20261128000600_extra/,
      );
    });
  });

  it("a symbolic link substituted for an artifact is refused even when the content hashes match", () => {
    withSandbox((dir) => {
      const target = path.join(dir, "supabase/apply/seed.rehearsal.sql");
      const copy = path.join(dir, "elsewhere.sql");
      writeFileSync(copy, readFileSync(target));
      unlinkSync(target);
      symlinkSync(copy, target);
      expect(loadStore(dir).problems.join()).toMatch(/symbolic links are not allowed/);
    });
  });

  it("a symbolic-linked directory component is refused", () => {
    withSandbox((dir) => {
      cpSync(path.join(dir, "supabase/probes"), path.join(dir, "probes-real"), { recursive: true });
      rmSync(path.join(dir, "supabase/probes"), { recursive: true });
      symlinkSync(path.join(dir, "probes-real"), path.join(dir, "supabase/probes"));
      expect(loadStore(dir).problems.join()).toMatch(/symbolic links are not allowed/);
    });
  });

  it("a tampered manifest is rejected (traversal, absolute paths, duplicates, order, junk)", () => {
    const h = "a".repeat(64);
    const bad = [
      `${h}  ../../etc/passwd\n`,
      `${h}  /etc/passwd\n`,
      `${h}  supabase/apply/../seed.sql\n`,
      `${h}  supabase/seed.sql\n${h}  supabase/seed.sql\n`,
      `${h}  supabase/seed.sql\n${h}  supabase/apply/a.sql\n`,
      `junk\n`,
      `${h}  supabase/seed.sql`,
    ];
    for (const text of bad) expect(parseManifest(text).problems.length, text).toBeGreaterThan(0);
    expect(parseManifest(`${h}  supabase/apply/a.sql\n${h}  supabase/seed.sql\n`).problems).toEqual(
      [],
    );
  });

  it("a token from a previous artifact state cannot authorise a changed state", () => {
    const before = loadStore(root).token;
    withSandbox((dir) => {
      const manifest = path.join(dir, "supabase/apply/CHECKSUMS.txt");
      const regenerated = readFileSync(manifest, "utf8").replace(/^[0-9a-f]{64}/, "f".repeat(64));
      writeFileSync(manifest, regenerated);
      expect(loadStore(dir).token).not.toBe(before);
    });
    expect(confirmToken("a")).not.toBe(confirmToken("b"));
  });
});

describe("tool-side artifact structure checks (independent of the generator)", () => {
  const apply = readFileSync(
    path.join(root, "supabase/apply/20261128000100_bb_foundation.apply.sql"),
    "utf8",
  );
  const rehearsal = readFileSync(
    path.join(root, "supabase/apply/20261128000100_bb_foundation.rehearsal.sql"),
    "utf8",
  );

  it("accepts the real artifacts", () => {
    expect(validateArtifactShape(apply, "apply")).toEqual([]);
    expect(validateArtifactShape(rehearsal, "rehearsal")).toEqual([]);
    expect(rehearsalMatchesApply(apply, rehearsal)).toBe(true);
  });

  it("rejects a rehearsal that lost its exception, and an apply artifact that gained one", () => {
    const noMarker = rehearsal.replace(/raise exception 'BB_REHEARSAL_OK[^']*';/, "null;");
    expect(validateArtifactShape(noMarker, "rehearsal").join()).toMatch(/no BB_REHEARSAL_OK/);
    expect(rehearsalMatchesApply(apply, noMarker)).toBe(false);
    expect(validateArtifactShape(rehearsal, "apply").join()).toMatch(
      /contains a rehearsal exception/,
    );
  });

  it("rejects extra statements, transaction control and non-DO text", () => {
    expect(validateArtifactShape(`${rehearsal}\ncommit;\n`, "rehearsal").join()).toMatch(
      /top-level statement|transaction-control/,
    );
    expect(
      validateArtifactShape(
        rehearsal.replace("end\n$bb_apply$;", "commit;\nend\n$bb_apply$;"),
        "rehearsal",
      ).join(),
    ).toMatch(/transaction-control/);
    expect(validateArtifactShape("create table x (a int);", "apply").join()).toMatch(
      /single DO statement/,
    );
    expect(validateArtifactShape(`${apply}\ncreate table x (a int);`, "apply").join()).toMatch(
      /top-level statement/,
    );
    expect(validateArtifactShape("do $bb_apply$ begin", "apply").join()).toMatch(/quoting/);
  });

  it("rejects a rehearsal that differs from its apply artifact beyond the one exception", () => {
    const extra = rehearsal.replace(
      "execute $bb_c03$",
      "execute $bb_c03$\n    create schema evil;\n  $bb_c99$;\n  execute $bb_c03$",
    );
    expect(rehearsalMatchesApply(apply, extra)).toBe(false);
    const twoMarkers = rehearsal.replace(
      "end\n$bb_apply$;",
      "raise exception 'BB_REHEARSAL_OK: again';\nend\n$bb_apply$;",
    );
    expect(rehearsalMatchesApply(apply, twoMarkers)).toBe(false);
  });

  it("every committed artifact passes the tool-side shape checks", () => {
    const names = [
      ["supabase/seed.sql", "apply"],
      ["supabase/apply/seed.rehearsal.sql", "rehearsal"],
      ["supabase/apply/bootstrap-roles.apply.sql", "apply"],
      ["supabase/apply/bootstrap-roles.rehearsal.sql", "rehearsal"],
      ["supabase/probes/constraints.probe.sql", "probe"],
      ["supabase/probes/template.probe.sql", "probe"],
    ] as const;
    for (const [rel, kind] of names)
      expect(validateArtifactShape(readFileSync(path.join(root, rel), "utf8"), kind), rel).toEqual(
        [],
      );
  });
});

describe("rollback wrapper (the tool, not the artifact, guarantees zero persistence)", () => {
  const fake = (behaviour: "complete" | "raise" | "connection") => {
    const log: string[] = [];
    const sql = {
      async begin(fn: (tx: unknown) => Promise<unknown>) {
        log.push("BEGIN");
        const tx = {
          unsafe: (text: string) => ({
            simple: async () => {
              log.push(`RUN ${text.slice(0, 5)}`);
              if (behaviour === "raise") throw new Error("BB_REHEARSAL_OK: x");
              return [];
            },
          }),
        };
        try {
          if (behaviour === "connection") throw new Error("ECONNRESET");
          const out = await fn(tx);
          log.push("COMMIT");
          return out;
        } catch (error) {
          log.push("ROLLBACK");
          throw error;
        }
      },
    };
    return { sql, log };
  };

  it("rolls back even when the SQL completes without raising (omitted exception)", async () => {
    const { sql, log } = fake("complete");
    const r = await runRolledBack(sql, "do $$ begin end $$;");
    expect(r).toEqual({ message: null, completed: true });
    expect(log).toEqual(["BEGIN", "RUN do $$", "ROLLBACK"]);
  });

  it("reports the server's error text and rolls back when the SQL raises", async () => {
    const { sql, log } = fake("raise");
    expect(await runRolledBack(sql, "do $$ begin end $$;")).toEqual({
      message: "BB_REHEARSAL_OK: x",
      completed: false,
    });
    expect(log.at(-1)).toBe("ROLLBACK");
    expect(log).not.toContain("COMMIT");
  });

  it("never reports a connection failure as a SQL outcome", async () => {
    await expect(runRolledBack(fake("connection").sql, "do $$ begin end $$;")).rejects.toThrow(
      "ECONNRESET",
    );
  });
});

describe("platform diagnostic SQL", () => {
  const text = readFileSync(path.join(root, "supabase/audit/platform-diagnostic.sql"), "utf8");
  const code = text
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
    .replace(/'(?:[^']|'')*'/g, "''");

  it("is a single read-only SELECT with no write or session keywords", () => {
    const lex = lexCheck(text);
    expect(lex.ok).toBe(true);
    expect(lex.topLevelStatements).toBe(1);
    expect(code).not.toMatch(
      /\b(insert|update|delete|drop|create|alter|grant|revoke|truncate|copy|call|execute|do|set|vacuum|commit|begin|rollback)\b/i,
    );
    expect(text).not.toMatch(/pg_authid|pg_shadow|rolpassword/i);
  });
});

describe("migration path guard (Supabase CLI / Branching auto-discovery)", () => {
  it("no file exists under supabase/migrations in the repository", () => {
    expect(findCliMigrationFiles(root)).toEqual([]);
    expect(existsSync(path.join(root, "supabase", "migrations"))).toBe(false);
  });

  it("sources live in db/migrations and the apply tool discovers all five in order", () => {
    const files = readdirSync(path.join(root, "db", "migrations"))
      .filter((f) => f !== ".gitkeep")
      .sort();
    expect(files).toEqual([
      "20261128000100_bb_foundation.sql",
      "20261128000200_bb_core_tables.sql",
      "20261128000300_bb_audit_config.sql",
      "20261128000400_bb_app_access.sql",
      "20261128000500_bb_provisioning.sql",
    ]);
    const r = spawnSync(
      process.execPath,
      ["--no-warnings", path.join(root, "scripts/db/apply.mjs"), "status"],
      {
        env: {
          PATH: process.env.PATH ?? "",
          BB_SKIP_ENV_FILE: "1",
        } as unknown as NodeJS.ProcessEnv,
        encoding: "utf8",
        cwd: root,
      },
    );
    const line = r.stdout.split("\n").find((l) => l.startsWith("migrations: ")) ?? "";
    expect(line).toBe(`migrations: ${files.map((f) => f.slice(0, -4)).join(", ")}`);
  });

  it("a migration file placed under supabase/migrations makes the store and the generator fail closed", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "bb-guard-"));
    try {
      cpSync(path.join(root, "supabase"), path.join(dir, "supabase"), { recursive: true });
      cpSync(path.join(root, "db"), path.join(dir, "db"), { recursive: true });
      mkdirSync(path.join(dir, "supabase", "migrations", "nested"), { recursive: true });
      writeFileSync(path.join(dir, "supabase/migrations/20990101000000_x.sql"), "select 1;\n");
      writeFileSync(path.join(dir, "supabase/migrations/nested/y.sql"), "select 2;\n");
      expect(findCliMigrationFiles(dir)).toEqual([
        "supabase/migrations/20990101000000_x.sql",
        "supabase/migrations/nested/y.sql",
      ]);
      const store = loadStore(dir);
      expect(store.problems.join()).toMatch(/auto-discovered by the Supabase CLI/);
      expect(store.get("supabase/seed.sql")).toBeUndefined();
      const out = generateAll({ root: dir, demoEvents: DEMO_EVENTS });
      expect(out.problems.join()).toMatch(/files under supabase\/migrations are auto-discovered/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the manifest pins the sources at db/migrations and nothing at the old path", () => {
    const manifest = readFileSync(path.join(root, "supabase/apply/CHECKSUMS.txt"), "utf8");
    expect(manifest.match(/ db\/migrations\/\S+\.sql$/gm)).toHaveLength(5);
    expect(manifest).not.toContain("supabase/migrations");
  });
});

describe("SQL unit extraction for an offline parser (text processing only, parses nothing)", () => {
  const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

  it("separates the outer DO, the PL/pgSQL block, each EXECUTE statement and function bodies", () => {
    const u = extractUnits(read("supabase/apply/20261128000100_bb_foundation.apply.sql"));
    expect(u.outer.startsWith("do $bb_apply$")).toBe(true);
    expect(u.outer.endsWith("$bb_apply$;")).toBe(true);
    expect(u.block).toContain("revoke all on all tables in schema bb from public");
    expect(u.executes).toHaveLength(9);
    expect(u.executes.filter((e) => e.bodies.length > 0)).toHaveLength(2);
    expect(u.executes.every((e) => !e.sql.includes("$bb_"))).toBe(true);
    expect(u.executes.at(-1)?.tag).toBe("bb_ledger");
  });

  it("covers every committed artifact and never yields an empty unit", () => {
    for (const rel of [
      "supabase/apply/20261128000500_bb_provisioning.apply.sql",
      "supabase/apply/bootstrap-roles.apply.sql",
      "supabase/seed.sql",
      "supabase/probes/constraints.probe.sql",
      "supabase/probes/template.probe.sql",
    ]) {
      const u = extractUnits(read(rel));
      expect(u.block.trim().length, rel).toBeGreaterThan(0);
      for (const e of u.executes) expect(e.sql.trim().length, rel).toBeGreaterThan(0);
    }
    expect(wrapAsFunction("begin null; end")).toContain("language plpgsql");
  });
});

describe("chain rehearsal (one transaction, always rolled back, applies nothing)", () => {
  const plan = {
    statements: [
      { label: "bootstrap", text: "do $x$ begin end $x$;" },
      { label: "migration 1", text: "do $y$ begin end $y$;" },
      { label: "seed", text: "do $z$ begin end $z$;" },
    ],
    audit: "select 'A01' as check_id, 'PASS' as status, '' as detail",
    probes: [
      { name: "constraints", text: "probe-1" },
      { name: "template", text: "probe-2" },
    ],
    loginStatement: "alter role bb_app login password 'verifier'",
  };

  const fake = (opts: { failAt?: string; probeError?: string } = {}) => {
    const log: string[] = [];
    const sql = {
      async begin(fn: (tx: unknown) => Promise<unknown>) {
        log.push("BEGIN");
        const run = (prefix: string) => (text: string) => ({
          simple: async () => {
            const label = text.slice(0, 12);
            log.push(`${prefix}${label}`);
            if (opts.failAt && text.includes(opts.failAt))
              throw new Error(`failed at ${opts.failAt}`);
            if (text.startsWith("select 'A01'"))
              return [{ check_id: "A01", status: "PASS", detail: "" }];
            return [];
          },
        });
        const tx = {
          unsafe: run(""),
          savepoint: async (inner: (sp: unknown) => Promise<unknown>) => {
            log.push("SAVEPOINT");
            try {
              await inner({
                unsafe: (text: string) => ({
                  simple: async () => {
                    log.push(`probe:${text}`);
                    throw new Error(opts.probeError ?? "BB_PROBE_RESULT pass=3 failures=[]");
                  },
                }),
              });
              log.push("RELEASE");
            } catch (error) {
              log.push("ROLLBACK TO SAVEPOINT");
              throw error;
            }
          },
        };
        try {
          const out = await fn(tx);
          log.push("COMMIT");
          return out;
        } catch (error) {
          log.push("ROLLBACK");
          throw error;
        }
      },
    };
    return { sql, log };
  };

  it("runs bootstrap, migrations, seed, audit, probes in savepoints and the login check in order, then rolls back", async () => {
    const { sql, log } = fake();
    const report = await rehearseChain(sql, plan);
    expect(report.steps).toEqual([
      "bootstrap",
      "migration 1",
      "seed",
      "catalog audit",
      "probe constraints",
      "probe template",
      "login verifier accepted (rolled back)",
    ]);
    expect(report.audit).toEqual([{ check_id: "A01", status: "PASS", detail: "" }]);
    expect(report.probes.map((p) => p.message)).toEqual([
      "BB_PROBE_RESULT pass=3 failures=[]",
      "BB_PROBE_RESULT pass=3 failures=[]",
    ]);
    expect(log[0]).toBe("BEGIN");
    expect(log.at(-1)).toBe("ROLLBACK");
    expect(log).not.toContain("COMMIT");
    expect(log.filter((l) => l === "SAVEPOINT")).toHaveLength(2);
    expect(log.filter((l) => l === "ROLLBACK TO SAVEPOINT")).toHaveLength(2);
    expect(log.indexOf("SAVEPOINT")).toBeGreaterThan(
      log.findIndex((l) => l.startsWith("select 'A01'")),
    );
  });

  it("rolls back and reports the failing stage when a step errors, never committing", async () => {
    const { sql, log } = fake({ failAt: "do $y$" });
    const error = await rehearseChain(sql, plan).catch((e) => e);
    expect(error.stage).toBe("migration 1");
    expect(error.message).toMatch(/failed at/);
    expect(log.at(-1)).toBe("ROLLBACK");
    expect(log).not.toContain("COMMIT");
    expect(log.some((l) => l.startsWith("do $z$"))).toBe(false);
  });

  it("rolls back even when a probe raises something unexpected, leaving the decision to the caller", async () => {
    const { sql, log } = fake({ probeError: "something else" });
    const report = await rehearseChain(sql, plan);
    expect(report.probes[0].message).toBe("something else");
    expect(log.at(-1)).toBe("ROLLBACK");
  });

  it("is a plan of its own: it cannot be combined with plans that apply", () => {
    expect(expandPlans(["rehearse"])).toEqual(["rehearse"]);
    expect(expandPlans(["diagnostic", "rehearse"])).toEqual(["diagnostic", "rehearse"]);
    for (const other of ["bootstrap", "migrate", "seed", "login", "all"])
      expect(() => expandPlans(["rehearse", other])).toThrow(/on its own/);
  });

  it("still requires --execute with the matching token before it connects", () => {
    const r = spawnSync(
      process.execPath,
      ["--no-warnings", path.join(root, "scripts/db/apply.mjs"), "rehearse", "--execute"],
      {
        env: {
          PATH: process.env.PATH ?? "",
          BB_SKIP_ENV_FILE: "1",
          BB_OWNER_DATABASE_URL: owner(),
          BB_ALLOWED_PROJECT_REF: REF,
        } as unknown as NodeJS.ProcessEnv,
        encoding: "utf8",
        cwd: root,
      },
    );
    expect(r.status).toBe(3);
    expect(r.stderr).toMatch(/--confirm=<token> is missing/);
  });
});

describe("seed rehearsal equality (tool-side)", () => {
  const seed = readFileSync(path.join(root, "supabase/seed.sql"), "utf8");
  const rehearsal = readFileSync(path.join(root, "supabase/apply/seed.rehearsal.sql"), "utf8");

  it("accepts the real pair and rejects any other difference", () => {
    expect(seedRehearsalMatches(seed, rehearsal)).toBe(true);
    expect(seedRehearsalMatches(seed, rehearsal.replace("'EV-01'", "'EV-0X'"))).toBe(false);
    expect(
      seedRehearsalMatches(
        seed,
        rehearsal.replace(/raise exception 'BB_REHEARSAL_OK[^']*';/, "null;"),
      ),
    ).toBe(false);
    expect(seedRehearsalMatches(seed, seed)).toBe(false);
  });
});
