import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  OPAQUE_REASON,
  ParserUnavailable,
  collectUnits,
  embeddedStatements,
  initParser,
  parseOne,
  validate,
} from "../../scripts/db/lib/sql-validation.mjs";
import { extractUnits } from "../../scripts/db/lib/sql-units.mjs";
import { FINGERPRINT_SQL } from "../../scripts/db/lib/apply-plan.mjs";

const root = path.resolve(import.meta.dirname, "..", "..");
type Parser = Awaited<ReturnType<typeof initParser>>;
let parser: Parser;

beforeAll(async () => {
  parser = await initParser(
    () => import("libpg-query"),
    () =>
      JSON.parse(readFileSync(path.join(root, "node_modules/libpg-query/package.json"), "utf8"))
        .version,
  );
});

const sandbox = (fn: (dir: string) => void) => {
  const dir = mkdtempSync(path.join(tmpdir(), "bb-sqlv-"));
  try {
    cpSync(path.join(root, "supabase"), path.join(dir, "supabase"), { recursive: true });
    cpSync(path.join(root, "db"), path.join(dir, "db"), { recursive: true });
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe("parser initialisation (fails closed)", () => {
  it("accepts the installed PostgreSQL 17 parser", () => {
    expect(Math.floor(parser.grammarVersion / 10000)).toBe(17);
    expect(parser.packageVersion).toMatch(/^17\./);
  });

  it("reports a missing parser dependency", async () => {
    const error = await initParser(() => Promise.reject(new Error("Cannot find package"))).catch(
      (e) => e,
    );
    expect(error).toBeInstanceOf(ParserUnavailable);
    expect(error.code).toBe("MISSING");
  });

  it("reports an initialisation failure", async () => {
    const error = await initParser(async () => ({
      loadModule: async () => {
        throw new Error("wasm failed");
      },
      parseSync: () => ({}),
    })).catch((e) => e);
    expect(error.code).toBe("INIT_FAILED");
    const selfTest = await initParser(async () => ({
      parseSync: () => {
        throw new Error("boom");
      },
    })).catch((e) => e);
    expect(selfTest.code).toBe("INIT_FAILED");
  });

  it("rejects a module without parseSync, a wrong grammar version and a wrong package version", async () => {
    expect((await initParser(async () => ({})).catch((e) => e)).code).toBe("INCOMPATIBLE");
    const old = await initParser(async () => ({ parseSync: () => ({ version: 160004 }) })).catch(
      (e) => e,
    );
    expect(old.code).toBe("INCOMPATIBLE");
    expect(old.message).toMatch(/160004/);
    const newer = await initParser(async () => ({ parseSync: () => ({ version: 180001 }) })).catch(
      (e) => e,
    );
    expect(newer.code).toBe("INCOMPATIBLE");
    const pkg = await initParser(
      async () => ({ parseSync: () => ({ version: 170007 }) }),
      () => "18.3.0",
    ).catch((e) => e);
    expect(pkg.code).toBe("INCOMPATIBLE");
    expect(pkg.message).toMatch(/18\.3\.0/);
  });
});

describe("PostgreSQL 17 grammar through parseOne", () => {
  const ok = (sql: string) => parseOne(parser.parse, sql);

  it("accepts valid PostgreSQL 17 statements", () => {
    expect(ok("select 1").ok).toBe(true);
    expect(ok("create table bb.t (a int primary key check (a > 0))").ok).toBe(true);
    expect(ok("alter table bb.t enable row level security").ok).toBe(true);
    expect(ok("grant select on bb.t to bb_app").ok).toBe(true);
    expect(
      ok("create policy p on bb.t for select to bb_app using (a = bb.current_workspace_id())").ok,
    ).toBe(true);
  });

  it("rejects invalid syntax with a position", () => {
    const r = ok("selec 1");
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/syntax error/);
    expect(ok("create table (a int)").ok).toBe(false);
    expect(ok("select * from").ok).toBe(false);
  });

  it("requires exactly one statement (multiple statements are rejected)", () => {
    const r = ok("select 1; select 2");
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/exactly one statement, parsed 2/);
  });

  it("rejects empty and whitespace-only units", () => {
    expect(ok("").ok).toBe(false);
    expect(ok("   \n").ok).toBe(false);
    expect(ok(undefined as never).ok).toBe(false);
  });

  it("handles quoted identifiers", () => {
    expect(ok('create table "Weird ""Name""" ("a b" int, "select" text)').ok).toBe(true);
    expect(ok('select "unterminated').ok).toBe(false);
  });

  it("handles dollar-quoted strings, including nested tags and semicolons inside", () => {
    expect(ok("select $$a;b$$").ok).toBe(true);
    expect(ok("select $a$ x $b$ y $b$ $a$").ok).toBe(true);
    expect(ok("select $a$ never closed").ok).toBe(false);
  });

  it("parses nested function definitions, treating the body as opaque", () => {
    const fn = (lang: string, body: string) =>
      `create function bb.f() returns int language ${lang} as $fn$${body}$fn$`;
    expect(ok(fn("plpgsql", "begin return (select 1); end")).ok).toBe(true);
    // OPAQUE: the grammar parser accepts a PL/pgSQL body that is not PL/pgSQL at all. This is exactly why such bodies are
    // reported UNVERIFIED and why parser success is not execution correctness.
    expect(ok(fn("plpgsql", "this is not plpgsql at all")).ok).toBe(true);
    expect(ok(fn("sql", "select 1")).ok).toBe(true);
  });

  it("parses DO blocks, treating the body as opaque, and rejects a malformed DO statement", () => {
    expect(ok("do $x$ begin null; end $x$").ok).toBe(true);
    expect(ok("do $x$ not even close to plpgsql $x$").ok).toBe(true);
    expect(ok("do begin null; end").ok).toBe(false);
  });

  it("parses EXECUTE statements as SQL, while the string inside a PL/pgSQL EXECUTE stays opaque", () => {
    expect(ok("execute prepared_one (1, 2)").ok).toBe(true);
    expect(ok("do $x$ begin execute 'selec 1'; end $x$").ok).toBe(true);
  });
});

describe("extraction is complete and independently verified", () => {
  it("accounts for every SQL file in the SQL directories", () => {
    const { problems, files } = collectUnits(root);
    expect(problems).toEqual([]);
    const onDisk = [
      ...["db/migrations", "supabase/apply", "supabase/probes", "supabase/audit"].flatMap((dir) =>
        readdirSync(path.join(root, dir))
          .filter((f) => f.endsWith(".sql"))
          .map((f) => `${dir}/${f}`),
      ),
      "supabase/seed.sql",
    ].sort();
    expect(files).toEqual(onDisk);
    expect(files).toHaveLength(23);
  });

  it("produces units for every file and covers every migration step", () => {
    const { units } = collectUnits(root);
    const perFile = new Map<string, number>();
    for (const u of units) perFile.set(u.file, (perFile.get(u.file) ?? 0) + 1);
    for (const f of collectUnits(root).files) expect(perFile.get(f), f).toBeGreaterThan(0);
    for (const v of readdirSync(path.join(root, "db/migrations")).filter((f) =>
      f.endsWith(".sql"),
    )) {
      const steps = units.filter((u) => u.file === `db/migrations/${v}`);
      expect(steps.length, v).toBeGreaterThanOrEqual(8);
    }
  });

  it("extracted statements equal the migration source statements after whitespace normalisation", () => {
    const { problems } = collectUnits(root);
    expect(problems.filter((p) => /differs from the source|extracted statements/.test(p))).toEqual(
      [],
    );
  });

  it("detects a dropped statement, an altered statement and a missing ledger insert", () => {
    sandbox((dir) => {
      const file = path.join(dir, "supabase/apply/20261128000100_bb_foundation.apply.sql");
      const text = readFileSync(file, "utf8");
      writeFileSync(file, text.replace(/ {2}execute \$bb_c04\$[\s\S]*?\$bb_c04\$;\n/, ""));
      expect(collectUnits(dir).problems.join("\n")).toMatch(
        /extracted statements but the source has/,
      );
    });
    sandbox((dir) => {
      const file = path.join(dir, "supabase/apply/20261128000100_bb_foundation.apply.sql");
      writeFileSync(
        file,
        readFileSync(file, "utf8").replace("create schema bb", "create schema bb_evil"),
      );
      expect(collectUnits(dir).problems.join("\n")).toMatch(/differs from the source/);
    });
    sandbox((dir) => {
      const file = path.join(dir, "supabase/apply/20261128000100_bb_foundation.apply.sql");
      writeFileSync(
        file,
        readFileSync(file, "utf8").replace(/ {2}execute \$bb_ledger\$[\s\S]*?\$bb_ledger\$;\n/, ""),
      );
      expect(collectUnits(dir).problems.join("\n")).toMatch(/not the ledger insert|bb_ledger/);
    });
  });

  it("detects an SQL file the validator does not know about", () => {
    sandbox((dir) => {
      writeFileSync(path.join(dir, "supabase/probes/extra.probe.sql"), "select 1;\n");
      expect(collectUnits(dir).problems.join("\n")).toMatch(
        /not covered by the validator: supabase\/probes\/extra\.probe\.sql/,
      );
    });
  });

  it("detects empty or incomplete extraction", () => {
    expect(() => extractUnits("select 1;")).toThrow(/not a DO statement/);
    expect(() => extractUnits("do $bb_apply$ begin")).toThrow();
    sandbox((dir) => {
      const file = path.join(dir, "supabase/seed.sql");
      writeFileSync(
        file,
        readFileSync(file, "utf8").replace(/ {2}execute \$bb_c0\d\$[\s\S]*?\$bb_c0\d\$;\n/g, ""),
      );
      expect(collectUnits(dir).problems.join("\n")).toMatch(/no statements extracted/);
    });
  });

  it("extracts embedded role and revoke statements from PL/pgSQL blocks", () => {
    const emb = embeddedStatements(
      "create role bb_app nologin; execute pg_catalog.format('revoke all on schema bb from %I', r);",
    );
    expect(emb).toEqual(["create role bb_app nologin", "revoke all on schema bb from x"]);
  });
});

describe("validation of the real repository", () => {
  it("parses every required unit and lists the opaque ones as UNVERIFIED", () => {
    const report = validate(root, parser);
    expect(report.problems).toEqual([]);
    expect(report.summary.failed).toBe(0);
    expect(report.summary.parsed).toBeGreaterThan(300);
    expect(report.summary.unverified).toBeGreaterThan(0);
    expect(report.summary.total).toBe(
      report.summary.parsed + report.summary.failed + report.summary.unverified,
    );
    for (const r of report.results.filter((x) => x.status === "UNVERIFIED"))
      expect(r.reason, `${r.file} ${r.id}`).toMatch(
        new RegExp(`${OPAQUE_REASON.slice(0, 30)}|macro expands`),
      );
  });

  it("every DO block and every plpgsql function body is UNVERIFIED, none is claimed validated", () => {
    const report = validate(root, parser);
    const opaque = report.results.filter((r) => r.kind === "PL/pgSQL block");
    expect(opaque.length).toBeGreaterThanOrEqual(15);
    expect(opaque.every((r) => r.status === "UNVERIFIED")).toBe(true);
    const bodies = report.results.filter((r) => r.kind === "function body (plpgsql)");
    expect(bodies.length).toBeGreaterThanOrEqual(8);
    expect(bodies.every((r) => r.status === "UNVERIFIED")).toBe(true);
  });

  it("negative control: a syntax error in a required unit is reported FAILED", () => {
    sandbox((dir) => {
      // Alter source AND artifact consistently so only the grammar check can catch it.
      const src = path.join(dir, "db/migrations/20261128000100_bb_foundation.sql");
      const art = path.join(dir, "supabase/apply/20261128000100_bb_foundation.apply.sql");
      const reh = path.join(dir, "supabase/apply/20261128000100_bb_foundation.rehearsal.sql");
      for (const f of [src, art, reh])
        writeFileSync(f, readFileSync(f, "utf8").replace("create schema bb", "create schemma bb"));
      const report = validate(dir, parser);
      expect(report.summary.failed).toBeGreaterThanOrEqual(3);
      expect(
        report.results.some((r) => r.status === "FAILED" && /syntax error/.test(r.reason ?? "")),
      ).toBe(true);
    });
  });

  it("negative control: an invalid audit statement is reported FAILED", () => {
    sandbox((dir) => {
      appendFileSync(path.join(dir, "supabase/audit/catalog-audit.sql"), "\nselect from where;\n");
      expect(validate(dir, parser).summary.failed).toBeGreaterThan(0);
    });
  });
});

describe("validation command", () => {
  it("exits 0, prints per-file results and states the limits", () => {
    const r = spawnSync(
      process.execPath,
      ["--no-warnings", path.join(root, "scripts/db/validate-sql.mjs")],
      {
        encoding: "utf8",
        cwd: root,
      },
    );
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/libpg-query 17\./);
    expect(r.stdout).toMatch(/PostgreSQL grammar 1700\d\d/);
    expect(r.stdout).toMatch(/db\/migrations\/20261128000100_bb_foundation\.sql\s+parsed/);
    expect(r.stdout).toMatch(/units: \d+ discovered, \d+ parsed, 0 failed, \d+ unverified/);
    expect(r.stdout).toMatch(/Grammar acceptance is not execution/);
  });
});

describe("tool-side SQL (the apply tool's own statements) is grammar-checked too", () => {
  it("the database fingerprint query parses as one PostgreSQL 17 statement", () => {
    expect(parseOne(parser.parse, FINGERPRINT_SQL)).toEqual({ ok: true });
  });

  it("every inline SQL string in apply.mjs parses as one statement", () => {
    const src = readFileSync(path.join(root, "scripts/db/apply.mjs"), "utf8");
    const strings = [
      ...src.matchAll(/(?:"|`)((?:select|update|alter role|insert)\b[^"`]*)(?:"|`)/gi),
    ].map((m) => m[1].replace(/\$\{[^}]*\}/g, "x"));
    expect(strings.length).toBeGreaterThanOrEqual(14);
    for (const sql of strings) expect(parseOne(parser.parse, sql), sql).toEqual({ ok: true });
  });
});
