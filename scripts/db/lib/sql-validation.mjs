// Offline PostgreSQL 17 grammar validation of every SQL unit the project can execute. Grammar only: nothing here connects to a
// database or executes SQL. The parser is injected so every failure mode (missing, broken, wrong version) is testable.
//
// What the PostgreSQL 17 parser (libpg-query 17.x) checks: the grammar of each statement it is given. What it cannot check:
//   - PL/pgSQL bodies: they are dollar-quoted strings to the SQL grammar, and the pg17 package has no PL/pgSQL parser
//     (parsePlPgSQL exists only from libpg-query pg18). Those units are reported UNVERIFIED, never silently skipped.
//   - semantics: object existence, permissions, search_path, constraint behaviour, transactions, Supabase platform effects.

import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { parseMigration } from "./migration-builder.mjs";
import { extractUnits } from "./sql-units.mjs";

export const REQUIRED_MAJOR = 17;
export const OPAQUE_REASON =
  "PL/pgSQL body is opaque to the PostgreSQL 17 grammar parser (libpg-query pg17 has no PL/pgSQL parser)";

export class ParserUnavailable extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // MISSING | INIT_FAILED | INCOMPATIBLE
  }
}

/**
 * Loads and checks the parser. `loader` returns the module; `packageVersion` returns the installed package version string.
 * Fails closed with ParserUnavailable.
 * @param {() => Promise<any>} loader
 * @param {() => string | undefined} [packageVersion]
 */
export async function initParser(loader, packageVersion = () => undefined) {
  let mod;
  try {
    mod = await loader();
  } catch (error) {
    throw new ParserUnavailable(
      "MISSING",
      `parser module could not be loaded: ${error?.message ?? error}`,
    );
  }
  try {
    await mod.loadModule?.();
  } catch (error) {
    throw new ParserUnavailable(
      "INIT_FAILED",
      `parser initialisation failed: ${error?.message ?? error}`,
    );
  }
  const parse = mod.parseSync;
  if (typeof parse !== "function")
    throw new ParserUnavailable("INCOMPATIBLE", "parser does not expose parseSync");
  let probe;
  try {
    probe = parse("select 1");
  } catch (error) {
    throw new ParserUnavailable(
      "INIT_FAILED",
      `parser self-test failed: ${error?.message ?? error}`,
    );
  }
  const grammar = probe?.version;
  if (!Number.isInteger(grammar) || Math.floor(grammar / 10000) !== REQUIRED_MAJOR)
    throw new ParserUnavailable(
      "INCOMPATIBLE",
      `parser grammar version ${grammar} is not PostgreSQL ${REQUIRED_MAJOR}`,
    );
  const pkg = packageVersion();
  if (pkg !== undefined && !/^17\./.test(pkg))
    throw new ParserUnavailable("INCOMPATIBLE", `libpg-query package ${pkg} is not a 17.x release`);
  return { parse, grammarVersion: grammar, packageVersion: pkg };
}

/** Parses exactly one statement. Returns { ok } or { ok: false, reason }. */
export function parseOne(parse, sql) {
  if (typeof sql !== "string" || sql.trim() === "") return { ok: false, reason: "empty unit" };
  let result;
  try {
    result = parse(sql);
  } catch (error) {
    const pos = error?.sqlDetails?.cursorPosition;
    return {
      ok: false,
      reason: `${String(error?.message ?? error).split("\n")[0]}${pos !== undefined ? ` (position ${pos})` : ""}`,
    };
  }
  const n = result?.stmts?.length ?? 0;
  if (n !== 1) return { ok: false, reason: `expected exactly one statement, parsed ${n}` };
  return { ok: true };
}

const norm = (s) => s.replace(/\s+/g, " ").trim();
const digest = (s) => createHash("sha256").update(s).digest("hex").slice(0, 8);

const listSql = (root, dir) =>
  readdirSync(path.join(root, dir))
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => `${dir}/${f}`);

/** Statements embedded literally in a PL/pgSQL block (bootstrap role creation, harden revokes). Heuristic extraction. */
export function embeddedStatements(block) {
  const withoutQuoted = block.replace(/\$bb_[a-z0-9]+\$[\s\S]*?\$bb_[a-z0-9]+\$/g, "");
  const out = [];
  for (const m of withoutQuoted.matchAll(/\bcreate\s+role\b[^;]*;/gi))
    out.push(m[0].replace(/;$/, ""));
  for (const m of withoutQuoted.matchAll(/'((?:revoke|grant)\s+[^']*)'/gi))
    out.push(m[1].replace(/%I/g, "x"));
  return out;
}

/**
 * Collects every unit with an expected-parse sql or an opaque marker, and independently verifies that extraction did not
 * omit or alter statements. Returns { units, problems, files }.
 */
export function collectUnits(root) {
  const units = [];
  const problems = [];
  const accounted = new Set();
  const read = (rel) => {
    accounted.add(rel);
    return readFileSync(path.join(root, rel), "utf8");
  };
  const add = (file, id, kind, sql, opaque) => units.push({ file, id, kind, sql, opaque });

  const checkTags = (file, text, extracted) => {
    // Independent of the extractor: count raw tag tokens in comment-free text.
    const code = text
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    for (const tag of ["bb_lock", "bb_ledger"]) {
      const raw = (code.match(new RegExp(`\\$${tag}\\$`, "g")) ?? []).length;
      const got = extracted.filter((e) => e.tag === tag).length * 2;
      if (raw !== got)
        problems.push(`${file}: ${tag} tag tokens ${raw} but extracted units account for ${got}`);
    }
    const rawC = (code.match(/\$bb_c\d+\$/g) ?? []).length;
    const gotC = extracted.filter((e) => /^bb_c\d+$/.test(e.tag)).length * 2;
    if (rawC !== gotC)
      problems.push(`${file}: bb_c tag tokens ${rawC} but extracted units account for ${gotC}`);
    const nums = extracted
      .filter((e) => /^bb_c\d+$/.test(e.tag))
      .map((e) => Number(e.tag.slice(4)));
    const start = file.includes("seed") ? 0 : 1;
    if (!nums.every((n, i) => n === start + i))
      problems.push(`${file}: bb_c statement numbering is not consecutive from ${start}`);
  };

  const migrationFiles = listSql(root, "db/migrations");
  for (const rel of migrationFiles) {
    const src = parseMigration(read(rel), path.basename(rel));
    const sqlSteps = src.steps.filter((s) => s.kind === "sql");
    for (const s of src.steps) {
      if (s.kind === "sql") add(rel, `step ${s.index}`, "source statement", s.text);
      else if (s.kind === "require" || s.kind === "assert")
        add(rel, `step ${s.index} ${s.kind}`, "source condition (select)", s.text);
      else if (s.kind === "harden")
        add(
          rel,
          `step ${s.index} harden`,
          "harden macro",
          null,
          "macro expands into PL/pgSQL (checked via embedded statements)",
        );
      else
        add(
          rel,
          `step ${s.index} ${s.kind}`,
          "source other",
          null,
          `unsupported step kind ${s.kind}`,
        );
    }
    const checkExpansion = (kind) => {
      const art = `supabase/apply/${src.version}.${kind}.sql`;
      const text = read(art);
      const u = extractUnits(text);
      checkTags(art, text, u.executes);
      const body = u.executes.filter((e) => /^bb_c\d+$/.test(e.tag));
      if (body.length !== sqlSteps.length)
        problems.push(
          `${art}: ${body.length} extracted statements but the source has ${sqlSteps.length}`,
        );
      body.forEach((e, i) => {
        if (sqlSteps[i] && norm(e.sql) !== norm(sqlSteps[i].text))
          problems.push(
            `${art}: statement ${i + 1} differs from the source after whitespace normalisation`,
          );
      });
      for (const step of src.steps.filter((s) => s.kind === "require" || s.kind === "assert"))
        if (!norm(u.block).includes(norm(step.text)))
          problems.push(
            `${art}: ${step.kind} condition of step ${step.index} is missing from the artifact`,
          );
      if (u.executes.at(-1)?.tag !== "bb_ledger")
        problems.push(`${art}: last statement is not the ledger insert`);
      add(art, "outer DO", "outer statement", u.outer);
      u.executes.forEach((e) => {
        add(art, e.tag, "EXECUTE statement", e.sql);
        e.bodies.forEach((b, j) => {
          if (b.language === "sql")
            add(art, `${e.tag} body ${j + 1}`, "function body (sql)", b.body.trim());
          else
            add(
              art,
              `${e.tag} body ${j + 1}`,
              `function body (${b.language})`,
              null,
              OPAQUE_REASON,
            );
        });
      });
      embeddedStatements(u.block).forEach((s, i) =>
        add(art, `embedded ${i + 1}`, "embedded statement (heuristic)", s),
      );
      add(art, "DO block", "PL/pgSQL block", null, OPAQUE_REASON);
      return u;
    };
    const a = checkExpansion("apply");
    const r = checkExpansion("rehearsal");
    if (
      JSON.stringify(a.executes.map((e) => norm(e.sql))) !==
      JSON.stringify(r.executes.map((e) => norm(e.sql)))
    )
      problems.push(`${src.version}: apply and rehearsal statements differ`);
  }

  for (const rel of [
    "supabase/apply/bootstrap-roles.apply.sql",
    "supabase/apply/bootstrap-roles.rehearsal.sql",
  ]) {
    const text = read(rel);
    const u = extractUnits(text);
    add(rel, "outer DO", "outer statement", u.outer);
    const emb = embeddedStatements(u.block);
    if (!emb.some((s) => /^create role bb_app\b/i.test(s)))
      problems.push(`${rel}: CREATE ROLE statement not found`);
    emb.forEach((s, i) => add(rel, `embedded ${i + 1}`, "embedded statement (heuristic)", s));
    add(rel, "DO block", "PL/pgSQL block", null, OPAQUE_REASON);
  }

  for (const rel of ["supabase/seed.sql", "supabase/apply/seed.rehearsal.sql"]) {
    const text = read(rel);
    const u = extractUnits(text);
    checkTags(rel, text, u.executes);
    if (u.executes.length === 0) problems.push(`${rel}: no statements extracted`);
    add(rel, "outer DO", "outer statement", u.outer);
    u.executes.forEach((e) => add(rel, e.tag, "EXECUTE statement", e.sql));
    add(rel, "DO block", "PL/pgSQL block", null, OPAQUE_REASON);
  }

  for (const rel of [
    "supabase/probes/constraints.probe.sql",
    "supabase/probes/template.probe.sql",
  ]) {
    const text = read(rel);
    const u = extractUnits(text);
    add(rel, "outer DO", "outer statement", u.outer);
    const code = text
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    const rawQ = (code.match(/\$bb_q\$/g) ?? []).length;
    const stmts = [...u.block.matchAll(/\$bb_q\$([\s\S]*?)\$bb_q\$/g)].map((m) => m[1].trim());
    if (rawQ % 2 !== 0 || stmts.length * 2 !== rawQ)
      problems.push(`${rel}: bb_q tag tokens ${rawQ} but extracted ${stmts.length} statements`);
    if (stmts.length === 0) problems.push(`${rel}: no probe statements extracted`);
    stmts.forEach((s, i) =>
      add(
        rel,
        `case ${i + 1}`,
        "probe statement (placeholders substituted)",
        s.replace(/:[A-Z0-9_]+:/g, "'00000000-0000-0000-0000-000000000000'"),
      ),
    );
    add(rel, "DO block", "PL/pgSQL block", null, OPAQUE_REASON);
  }

  for (const rel of listSql(root, "supabase/audit"))
    add(rel, "statement", "audit statement", read(rel));

  // Every SQL file in the SQL directories must be accounted for.
  const expected = [
    ...migrationFiles,
    ...listSql(root, "supabase/apply"),
    ...listSql(root, "supabase/probes"),
    ...listSql(root, "supabase/audit"),
    "supabase/seed.sql",
  ];
  for (const f of expected)
    if (!accounted.has(f)) problems.push(`SQL file not covered by the validator: ${f}`);
  if (migrationFiles.length === 0) problems.push("no migration sources found");
  return {
    units,
    problems,
    files: [...accounted].sort(),
    fingerprint: digest(JSON.stringify(units.map((u) => [u.file, u.id, u.sql ?? ""]))),
  };
}

/** Runs the parser over the collected units. Returns the per-unit report and a summary. */
export function validate(root, parser) {
  const { units, problems, files, fingerprint } = collectUnits(root);
  const results = units.map((u) => {
    if (u.sql === null) return { ...u, status: "UNVERIFIED", reason: u.opaque };
    const r = parseOne(parser.parse, u.sql);
    return r.ok ? { ...u, status: "PARSED" } : { ...u, status: "FAILED", reason: r.reason };
  });
  const count = (s) => results.filter((r) => r.status === s).length;
  return {
    results,
    problems,
    files,
    fingerprint,
    summary: {
      total: results.length,
      parsed: count("PARSED"),
      failed: count("FAILED"),
      unverified: count("UNVERIFIED"),
    },
    parser: { grammarVersion: parser.grammarVersion, packageVersion: parser.packageVersion },
  };
}
