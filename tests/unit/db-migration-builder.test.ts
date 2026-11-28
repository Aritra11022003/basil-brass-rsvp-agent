import { describe, expect, it } from "vitest";
import {
  APPLY_TAG,
  buildArtifact,
  buildBootstrap,
  executeStringsWithMultipleStatements,
  lexCheck,
  lintMigration,
  maskSql,
  parseMigration,
} from "../../scripts/db/lib/migration-builder.mjs";

const GOOD = `-- bb-migration: 20260101000001_example
-- predecessor: none
--@@
set local lock_timeout = '5s';
--@@
create schema bb;
--@@
create table bb.t (id uuid primary key, name text not null check (btrim(name) <> ''));
--@@
create function bb.f() returns uuid
  language sql
  stable
  set search_path = pg_catalog, pg_temp
as $fn$
  select null::uuid
$fn$;
--@@ harden
--@@ assert one table exists in schema bb
select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'bb' and c.relkind = 'r') = 1
`;

const LATER = GOOD.replace("20260101000001_example", "20260101000002_example").replace(
  "predecessor: none",
  "predecessor: 20260101000001_example",
);

function lint(source: string, fileName = "20260101000001_example.sql") {
  return lintMigration(parseMigration(source, fileName));
}

describe("parseMigration", () => {
  it("reads headers and classifies steps", () => {
    const p = parseMigration(GOOD, "20260101000001_example.sql");
    expect(p.version).toBe("20260101000001_example");
    expect(p.predecessor).toBe("none");
    expect(p.steps.map((s) => s.kind)).toEqual(["sql", "sql", "sql", "sql", "harden", "assert"]);
    expect(p.steps[0].text).toBe("set local lock_timeout = '5s'");
    expect(p.steps[5].message).toBe("one table exists in schema bb");
    expect(p.checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it("rejects a missing header", () => {
    expect(() => parseMigration("--@@\ncreate schema bb;", "x.sql")).toThrow(/header/);
  });
});

describe("lintMigration", () => {
  it("accepts a well-formed migration", () => {
    expect(lint(GOOD)).toEqual([]);
  });

  const bad: Array<[string, string, RegExp]> = [
    [
      "multiple statements in one step",
      GOOD.replace("create schema bb;", "create schema bb; create schema bc;"),
      /more than one statement/,
    ],
    ["DROP", GOOD.replace("create schema bb;", "drop schema bb;"), /DROP/],
    ["role management", GOOD.replace("create schema bb;", "create role x;"), /roles/],
    [
      "a password",
      GOOD.replace("create schema bb;", "alter table bb.t add column password text;"),
      /password/,
    ],
    ["unqualified table", GOOD.replace("create table bb.t", "create table t"), /schema-qualified/],
    [
      "function without pinned search_path",
      GOOD.replace("  set search_path = pg_catalog, pg_temp\n", ""),
      /pin search_path/,
    ],
    ["a reserved dollar tag", GOOD.replace("select null::uuid", "select '$bb_c01$'"), /reserved/],
    [
      "a disallowed statement type",
      GOOD.replace("create schema bb;", "update bb.t set name = 'x';"),
      /not allowed/,
    ],
    [
      "CONCURRENTLY",
      GOOD.replace("create schema bb;", "create index concurrently i on bb.t (name);"),
      /CONCURRENTLY/,
    ],
    ["transaction control", GOOD.replace("create schema bb;", "commit;"), /transaction control/],
    [
      "a semicolon in a comment",
      GOOD.replace("-- predecessor: none", "-- predecessor: none\n-- note; with semicolon"),
      /semicolon in comment/,
    ],
    [
      "an unsafe assert message",
      GOOD.replace("one table exists in schema bb", "it's unsafe; really"),
      /unsafe/,
    ],
    [
      "an assert that is not a select",
      GOOD.replace("select (select count(*)", "delete from (select count(*)"),
      /SELECT/,
    ],
  ];
  it.each(bad)("rejects %s", (_name, source, pattern) => {
    expect(lint(source).join("\n")).toMatch(pattern);
  });

  it("rejects dynamic SQL inside a SECURITY DEFINER function", () => {
    const definer = GOOD.replace(
      "  language sql\n  stable\n  set search_path = pg_catalog, pg_temp\nas $fn$\n  select null::uuid\n$fn$;",
      "  language plpgsql\n  security definer\n  set search_path = pg_catalog, pg_temp\nas $fn$\nbegin\n  execute 'select 1';\n  return null;\nend\n$fn$;",
    );
    expect(definer).not.toBe(GOOD);
    expect(lint(definer).join("\n")).toMatch(/must not use dynamic SQL/);
    expect(lint(definer.replace("  execute 'select 1';\n", ""))).toEqual([]);
  });

  it("requires DDL inside plpgsql steps to live in EXECUTE strings", () => {
    const src = GOOD.replace(
      "--@@ harden",
      "--@@ plpgsql\nbegin\n  create table bb.x (id int);\nend",
    );
    expect(lint(src).join("\n")).toMatch(/inside EXECUTE strings/);
  });

  it("requires the file name to equal the declared version", () => {
    expect(lint(GOOD, "wrong_name.sql").join("\n")).toMatch(/file name must equal/);
  });
});

describe("maskSql", () => {
  it("hides strings, comments and dollar-quoted bodies from keyword scans", () => {
    const m = maskSql("select 'drop table x' -- drop\n, $fn$ drop $fn$");
    expect(m).not.toMatch(/drop/);
  });
  it("throws on an unterminated dollar quote", () => {
    expect(() => maskSql("select $x$ oops")).toThrow(/unterminated/);
  });
});

describe("buildArtifact", () => {
  const parsed = parseMigration(GOOD, "20260101000001_example.sql");
  const apply = buildArtifact(parsed);
  const rehearsal = buildArtifact(parsed, { rehearsal: true });

  it("is exactly one top-level statement that lexes cleanly", () => {
    for (const text of [apply, rehearsal]) {
      const lex = lexCheck(text);
      expect(lex.ok).toBe(true);
      expect(lex.topLevelStatements).toBe(1);
      expect(text.trimEnd().endsWith(`${APPLY_TAG};`)).toBe(true);
    }
  });

  it("puts exactly one statement inside every EXECUTE string", () => {
    expect(executeStringsWithMultipleStatements(apply)).toEqual([]);
    expect(executeStringsWithMultipleStatements(rehearsal)).toEqual([]);
  });

  it("inserts the ledger row as the last executed statement", () => {
    const lastExecute = [...apply.matchAll(/execute\s+(\$bb_[a-z0-9]+\$)/g)].pop();
    expect(lastExecute?.[1]).toBe("$bb_ledger$");
    expect(apply.indexOf("$bb_ledger$")).toBeGreaterThan(apply.indexOf("[postconditions]"));
  });

  it("rehearsal equals apply plus exactly one deliberate RAISE EXCEPTION", () => {
    expect(rehearsal.match(/BB_REHEARSAL_OK/g)?.length).toBe(1);
    expect(apply).not.toMatch(/BB_REHEARSAL_OK/);
    const core = (t: string) =>
      t
        .split("\n")
        .filter(
          (l) =>
            l.trim() !== "" &&
            !l.includes("-- mode:") &&
            !l.includes("[rehearsal]") &&
            !l.includes("BB_REHEARSAL_OK"),
        );
    expect(core(rehearsal)).toEqual(core(apply));
    // the raise is the last statement before the closing "end"
    expect(rehearsal).toMatch(/raise exception 'BB_REHEARSAL_OK[^\n]*\nend\n\$bb_apply\$;\n$/);
  });

  it("uses distinct dollar tags per statement and never reuses the outer tag", () => {
    const tags = [...apply.matchAll(/execute\s+(\$bb_c\d+\$)/g)].map((m) => m[1]);
    expect(new Set(tags).size).toBe(tags.length);
    expect(apply.split(APPLY_TAG).length - 1).toBe(2);
  });

  it("guards the first migration on the schema and later ones on ledger and predecessor", () => {
    expect(apply).toMatch(/to_regnamespace\('bb'\) is not null/);
    expect(apply).not.toMatch(/lock table/);
    const later = buildArtifact(parseMigration(LATER, "20260101000002_example.sql"));
    expect(later).toMatch(/lock table bb\.schema_migrations in share row exclusive mode/);
    expect(later).toMatch(/predecessor 20260101000001_example not applied/);
    expect(later).toMatch(/20260101000002_example already applied/);
  });

  it("expands the harden macro conditionally for platform roles only", () => {
    expect(apply).toMatch(
      /foreach r in array array\['anon', 'authenticated', 'service_role', 'authenticator'\]/,
    );
    expect(apply).toMatch(/if exists \(select 1 from pg_catalog\.pg_roles where rolname = r\)/);
    expect(apply).not.toMatch(/(create|alter|drop)\s+role/i);
  });

  it("cannot run any piece as standalone DDL if a client splits the script at semicolons", () => {
    const leading = apply
      .split(";")
      .map((f) =>
        f
          .split("\n")
          .filter((l) => !l.trim().startsWith("--"))
          .join("\n")
          .trim(),
      )
      .filter(Boolean)
      .map((f) => /^[A-Za-z_]+/.exec(f)?.[0]?.toLowerCase() ?? "?");
    const standalone = leading.filter((w) =>
      ["create", "alter", "grant", "revoke", "insert", "set", "drop", "update", "delete"].includes(
        w,
      ),
    );
    expect(standalone).toEqual([]);
  });

  it("asserts run before the ledger insert", () => {
    expect(apply.indexOf("BB_ASSERT: one table exists in schema bb")).toBeLessThan(
      apply.indexOf("$bb_ledger$"),
    );
  });
});

describe("buildBootstrap", () => {
  const apply = buildBootstrap();
  const rehearsal = buildBootstrap({ rehearsal: true });

  it("creates only bb_app with explicit attributes and NOLOGIN", () => {
    expect(apply).toMatch(
      /create role bb_app nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;/,
    );
    expect((apply.match(/create role/gi) ?? []).length).toBe(1);
  });

  it("holds no password, grant or platform role reference in its statements", () => {
    const code = apply
      .split("\n")
      .filter((l) => !l.startsWith("--"))
      .join("\n");
    expect(code).not.toMatch(/password/i);
    expect(code).not.toMatch(/\bgrant\b/i);
    for (const r of ["anon", "authenticated", "service_role", "authenticator", "postgres"]) {
      expect(code).not.toMatch(new RegExp(`\\b${r}\\b`));
    }
  });

  it("fails closed on an existing role with unexpected attributes or memberships", () => {
    expect(apply).toMatch(
      /r\.rolsuper or r\.rolcreatedb or r\.rolcreaterole or r\.rolreplication or r\.rolbypassrls or r\.rolinherit/,
    );
    expect(apply).toMatch(/is a member of other roles/);
  });

  it("is a single clean statement and the rehearsal adds one RAISE", () => {
    for (const t of [apply, rehearsal]) {
      const lex = lexCheck(t);
      expect(lex.ok).toBe(true);
      expect(lex.topLevelStatements).toBe(1);
    }
    expect(rehearsal.match(/BB_REHEARSAL_OK/g)?.length).toBe(1);
    expect(apply).not.toMatch(/BB_REHEARSAL_OK/);
  });
});

describe("lexCheck", () => {
  it("detects unterminated constructs", () => {
    expect(lexCheck("select 'oops").ok).toBe(false);
    expect(lexCheck("do $a$ begin").ok).toBe(false);
  });
  it("counts top-level statements and ignores semicolons in quotes and comments", () => {
    expect(lexCheck("select 1; select ';' -- ;\n; do $x$ a; b; $x$;").topLevelStatements).toBe(3);
  });
});
