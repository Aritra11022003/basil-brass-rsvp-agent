// Migration builder for the Supabase SQL Editor execution model.
//
// Plain migration files (db/migrations/*.sql) are split into single statements and emitted
// as ONE `DO` statement per migration, with one `EXECUTE` per statement. A single statement is
// atomic whatever the editor does: an error anywhere aborts and rolls back the whole unit.
// See docs/database/migrations.md for the full rationale and the limits of the guarantees.
//
// Pure functions only (no I/O) so everything here is unit-tested.

import { createHash } from "node:crypto";

export const APPLY_TAG = "$bb_apply$";
export const PLATFORM_ROLES = ["anon", "authenticated", "service_role", "authenticator"];
const VERSION_RE = /^\d{14}_[a-z0-9_]+$/;
const MESSAGE_RE = /^[A-Za-z0-9 ,.:_()/=<>-]+$/;

export function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

const normalize = (s) => s.replace(/\r\n/g, "\n");

/** Parses a plain migration source into header + steps. Throws on structural errors. */
export function parseMigration(rawSource, fileName = "migration.sql") {
  const source = normalize(rawSource);
  const lines = source.split("\n");
  const header = {};
  let i = 0;
  for (; i < lines.length; i += 1) {
    if (/^--@@/.test(lines[i])) break;
    const m = /^--\s*(bb-migration|predecessor):\s*(\S+)\s*$/.exec(lines[i]);
    if (m) header[m[1]] = m[2];
  }
  const version = header["bb-migration"];
  const predecessor = header["predecessor"];
  if (!version || !predecessor) {
    throw new Error(`${fileName}: missing "-- bb-migration:" or "-- predecessor:" header`);
  }
  const steps = [];
  let current = null;
  const flush = () => {
    if (!current) return;
    let text = current.lines.join("\n").trim();
    if (["sql", "assert", "require"].includes(current.kind)) text = text.replace(/;+\s*$/, "");
    steps.push({ kind: current.kind, message: current.arg, text, index: steps.length + 1 });
    current = null;
  };
  for (; i < lines.length; i += 1) {
    const mk = /^--@@[ \t]*([a-z]+)?[ \t]*(.*)$/.exec(lines[i]);
    if (mk) {
      flush();
      current = { kind: mk[1] ?? "sql", arg: mk[2].trim(), lines: [] };
      continue;
    }
    current?.lines.push(lines[i]);
  }
  flush();
  return { fileName, version, predecessor, steps, checksum: sha256Hex(source), source };
}

/** Replaces comments, string literals and dollar-quoted bodies so keyword scans cannot be fooled. */
export function maskSql(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (text.startsWith("--", i)) {
      const j = text.indexOf("\n", i);
      i = j < 0 ? text.length : j;
      continue;
    }
    if (c === "'") {
      i += 1;
      while (i < text.length) {
        if (text[i] === "'" && text[i + 1] === "'") i += 2;
        else if (text[i] === "'") {
          i += 1;
          break;
        } else i += 1;
      }
      out += "''";
      continue;
    }
    if (c === "$") {
      const m = /^\$([A-Za-z_][A-Za-z_0-9]*)?\$/.exec(text.slice(i, i + 80));
      if (m) {
        const j = text.indexOf(m[0], i + m[0].length);
        if (j < 0) throw new Error("unterminated dollar quote");
        out += "$$";
        i = j + m[0].length;
        continue;
      }
    }
    out += c;
    i += 1;
  }
  return out;
}

/** Same as maskSql but keeps dollar-quoted bodies' text out and only masks strings and comments. */
function maskStringsAndComments(text) {
  return text
    .split("\n")
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n")
    .replace(/'(?:[^']|'')*'/g, "''");
}

const FORBIDDEN = [
  [/\bcreate\s+database\b/i, "CREATE DATABASE cannot run in a transaction"],
  [/\bdrop\b/i, "DROP is not allowed in forward-only migrations"],
  [/\btruncate\b/i, "TRUNCATE is not allowed"],
  [/\bvacuum\b/i, "VACUUM cannot run in a transaction"],
  [/\bconcurrently\b/i, "CONCURRENTLY cannot run in a transaction"],
  [/\bcreate\s+extension\b/i, "CREATE EXTENSION is not allowed"],
  [/\balter\s+system\b/i, "ALTER SYSTEM is not allowed"],
  [/\bcreate\s+tablespace\b/i, "CREATE TABLESPACE is not allowed"],
  [/\breindex\b/i, "REINDEX is not allowed"],
  [/\b(commit|rollback|savepoint)\b/i, "transaction control is not allowed"],
  [/\bbegin\b/i, "BEGIN is not allowed as a statement"],
  [/\banalyze\b/i, "ANALYZE is not allowed"],
  [/\bcopy\b/i, "COPY is not allowed"],
  [/\b(listen|notify|unlisten)\b/i, "LISTEN/NOTIFY are not allowed"],
  [/\bpassword\b/i, "passwords must never appear in migrations"],
  [/\b(create|alter|drop)\s+(role|user|group)\b/i, "migrations must not manage roles"],
  [/\bsecurity\s+label\b/i, "SECURITY LABEL is not allowed"],
  [/\bset\s+role\b|\bsession\s+authorization\b/i, "role switching is not allowed"],
];

const ALLOWED_LEAD = /^(create|alter|grant|revoke|comment|insert|set\s+local)\b/i;

/** Returns a list of lint findings for a parsed migration. Empty means clean. */
export function lintMigration(parsed) {
  const f = [];
  const where = (s) => `${parsed.fileName} step ${s.index} (${s.kind})`;
  if (!VERSION_RE.test(parsed.version))
    f.push(`${parsed.fileName}: version must match YYYYMMDDHHMMSS_name`);
  if (parsed.predecessor !== "none" && !VERSION_RE.test(parsed.predecessor)) {
    f.push(`${parsed.fileName}: predecessor must be "none" or a version`);
  }
  if (parsed.fileName.replace(/\.sql$/, "") !== parsed.version) {
    f.push(`${parsed.fileName}: file name must equal the declared version`);
  }
  if (parsed.steps.length === 0) f.push(`${parsed.fileName}: no steps`);
  // Semicolons in comments make naive splitters produce confusing fragments.
  parsed.source.split("\n").forEach((line, n) => {
    if (/^\s*--(?!@@)/.test(line) && line.includes(";"))
      f.push(`${parsed.fileName}:${n + 1}: semicolon in comment`);
  });
  for (const s of parsed.steps) {
    if (/\$bb_/.test(s.text)) f.push(`${where(s)}: contains a reserved $bb_ dollar tag`);
    if (s.kind === "harden") {
      if (s.text !== "") f.push(`${where(s)}: harden takes no body`);
      continue;
    }
    if (s.kind === "assert" || s.kind === "require") {
      if (!s.message || !MESSAGE_RE.test(s.message))
        f.push(`${where(s)}: message missing or contains unsafe characters`);
      if (!/^select\b/i.test(s.text))
        f.push(`${where(s)}: must be a single SELECT returning one boolean`);
      let masked = "";
      try {
        masked = maskSql(s.text);
      } catch (e) {
        f.push(`${where(s)}: ${e.message}`);
      }
      if (masked.includes(";")) f.push(`${where(s)}: more than one statement`);
      continue;
    }
    if (s.kind === "plpgsql") {
      if (!/^(declare|begin)\b/i.test(s.text) || !/\bend\s*$/i.test(s.text)) {
        f.push(`${where(s)}: plpgsql step must be one nested block (declare/begin ... end)`);
      }
      const m = maskStringsAndComments(s.text);
      if (/\b(create|alter|drop|grant|revoke|insert|update|delete|truncate)\b/i.test(m)) {
        f.push(`${where(s)}: DDL/DML in a plpgsql step must be inside EXECUTE strings`);
      }
      continue;
    }
    if (s.kind !== "sql") {
      f.push(`${where(s)}: unknown step kind`);
      continue;
    }
    let masked = "";
    try {
      masked = maskSql(s.text);
    } catch (e) {
      f.push(`${where(s)}: ${e.message}`);
      continue;
    }
    if (masked.includes(";")) f.push(`${where(s)}: more than one statement`);
    if (!ALLOWED_LEAD.test(s.text)) f.push(`${where(s)}: statement type not allowed`);
    for (const [re, why] of FORBIDDEN) if (re.test(masked)) f.push(`${where(s)}: ${why}`);
    const isSetLocal = /^set\s+local\b/i.test(s.text);
    const isCreateSchema = /^create\s+schema\s+bb\b/i.test(s.text);
    if (
      !isSetLocal &&
      !isCreateSchema &&
      !/\bbb\./.test(masked) &&
      !/\bschema\s+bb\b/i.test(masked)
    ) {
      f.push(`${where(s)}: object names must be schema-qualified with bb.`);
    }
    if (/^create\s+(or\s+replace\s+)?function\b/i.test(s.text)) {
      if (!/set\s+search_path\s*=\s*pg_catalog\s*,\s*pg_temp/i.test(masked + s.text)) {
        f.push(`${where(s)}: function must pin search_path = pg_catalog, pg_temp`);
      }
      const body = /\$fn\$([\s\S]*?)\$fn\$/.exec(s.text)?.[1] ?? "";
      if (/security\s+definer/i.test(s.text) && /\bexecute\b/i.test(maskStringsAndComments(body))) {
        f.push(`${where(s)}: SECURITY DEFINER functions must not use dynamic SQL`);
      }
    }
  }
  return f;
}

const HARDEN_BLOCK = `  -- [harden] revoke exposure from PUBLIC and from existing platform roles (conditional)
  declare
    r text;
  begin
    foreach r in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      if exists (select 1 from pg_catalog.pg_roles where rolname = r) then
        execute pg_catalog.format('revoke all on schema bb from %I', r);
        execute pg_catalog.format('revoke all on all tables in schema bb from %I', r);
        execute pg_catalog.format('revoke all on all sequences in schema bb from %I', r);
        execute pg_catalog.format('revoke all on all functions in schema bb from %I', r);
      end if;
    end loop;
    execute 'revoke all on all tables in schema bb from public';
    execute 'revoke all on all sequences in schema bb from public';
    execute 'revoke all on all functions in schema bb from public';
  end;`;

const indent = (text, pad) =>
  text
    .split("\n")
    .map((l) => (l.length ? pad + l : l))
    .join("\n");

function assertMessageSafe(message) {
  if (!MESSAGE_RE.test(message)) throw new Error(`unsafe message: ${message}`);
}

/** Builds the apply (or rehearsal) artifact: ONE DO statement. */
export function buildArtifact(parsed, { rehearsal = false } = {}) {
  const { version, predecessor, steps, checksum } = parsed;
  const out = [];
  const add = (s = "") => out.push(s);
  add("-- bb generated artifact (scripts/db/build-migrations.mjs) - do not edit by hand");
  add(`-- migration: ${version}`);
  add(`-- mode: ${rehearsal ? "REHEARSAL - always aborts and changes nothing" : "APPLY"}`);
  add(`-- source-checksum: sha256:${checksum}`);
  add(`do ${APPLY_TAG}`);
  add("begin");
  add("  -- [guard] fail closed");
  if (predecessor === "none") {
    add("  if to_regnamespace('bb') is not null then");
    add(`    raise exception 'BB_GUARD: schema bb already exists, refusing to apply ${version}';`);
    add("  end if;");
  } else {
    add("  if to_regclass('bb.schema_migrations') is null then");
    add("    raise exception 'BB_GUARD: ledger table missing, apply earlier migrations first';");
    add("  end if;");
    add("  execute $bb_lock$");
    add("    lock table bb.schema_migrations in share row exclusive mode");
    add("  $bb_lock$;");
    add(`  if exists (select 1 from bb.schema_migrations where version = '${version}') then`);
    add(`    raise exception 'BB_GUARD: ${version} already applied';`);
    add("  end if;");
    add(
      `  if not exists (select 1 from bb.schema_migrations where version = '${predecessor}') then`,
    );
    add(`    raise exception 'BB_GUARD: predecessor ${predecessor} not applied';`);
    add("  end if;");
  }
  for (const s of steps.filter((x) => x.kind === "require")) {
    assertMessageSafe(s.message);
    add(`  if not coalesce((${s.text}), false) then`);
    add(`    raise exception 'BB_REQUIRE: ${s.message}';`);
    add("  end if;");
  }
  add("");
  add("  -- [body] exactly one statement per EXECUTE");
  let n = 0;
  for (const s of steps) {
    if (s.kind === "sql") {
      n += 1;
      const tag = `$bb_c${String(n).padStart(2, "0")}$`;
      if (s.text.includes(tag) || s.text.includes(APPLY_TAG))
        throw new Error(`tag collision in step ${s.index}`);
      add(`  execute ${tag}`);
      add(indent(s.text, "    "));
      add(`  ${tag};`);
    } else if (s.kind === "plpgsql") {
      add(indent(s.text, "  ") + ";");
    } else if (s.kind === "harden") {
      add(HARDEN_BLOCK);
    }
  }
  add("");
  add("  -- [postconditions] any failure aborts everything above");
  for (const s of steps.filter((x) => x.kind === "assert")) {
    assertMessageSafe(s.message);
    add(`  if not coalesce((${s.text}), false) then`);
    add(`    raise exception 'BB_ASSERT: ${s.message}';`);
    add("  end if;");
  }
  add("");
  add("  -- [ledger] last statement, atomic with everything above");
  add("  execute $bb_ledger$");
  add(
    `    insert into bb.schema_migrations (version, checksum) values ('${version}', 'sha256:${checksum}')`,
  );
  add("  $bb_ledger$;");
  if (rehearsal) {
    add("");
    add("  -- [rehearsal] deliberate abort, this exception rolls back every change above");
    add(
      `  raise exception 'BB_REHEARSAL_OK: ${version} executed and asserted, all changes rolled back';`,
    );
  }
  add("end");
  add(`${APPLY_TAG};`);
  return out.join("\n") + "\n";
}

const BOOTSTRAP_BODY = `  select * into r from pg_catalog.pg_roles where rolname = 'bb_app';
  if not found then
    create role bb_app nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
  else
    if r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolreplication or r.rolbypassrls or r.rolinherit then
      raise exception 'BB_BOOTSTRAP: existing role bb_app has unexpected privilege attributes, refusing to continue';
    end if;
    if exists (select 1 from pg_catalog.pg_auth_members m where m.member = r.oid) then
      raise exception 'BB_BOOTSTRAP: existing role bb_app is a member of other roles, refusing to continue';
    end if;
  end if;`;

/** Role bootstrap: creates only bb_app (or verifies an existing one). Never touches platform roles. */
export function buildBootstrap({ rehearsal = false } = {}) {
  const tag = "$bb_bootstrap$";
  const out = [];
  out.push(
    "-- bb role bootstrap (generated by scripts/db/build-migrations.mjs) - do not edit by hand",
  );
  out.push(`-- mode: ${rehearsal ? "REHEARSAL - always aborts and changes nothing" : "APPLY"}`);
  out.push("-- creates only bb_app with explicit attributes and NOLOGIN, no password, no grants");
  out.push(`do ${tag}`);
  out.push("declare");
  out.push("  r pg_catalog.pg_roles%rowtype;");
  out.push("begin");
  out.push(BOOTSTRAP_BODY);
  if (rehearsal) {
    out.push("  raise exception 'BB_REHEARSAL_OK: bootstrap executed, all changes rolled back';");
  }
  out.push("exception when duplicate_object then");
  out.push("  select * into r from pg_catalog.pg_roles where rolname = 'bb_app';");
  out.push(
    "  if r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolreplication or r.rolbypassrls or r.rolinherit then",
  );
  out.push(
    "    raise exception 'BB_BOOTSTRAP: concurrently created role bb_app has unexpected privilege attributes';",
  );
  out.push("  end if;");
  out.push("end");
  out.push(`${tag};`);
  return out.join("\n") + "\n";
}

/**
 * Mimics the PostgreSQL lexer closely enough to verify quoting structure.
 * Returns { ok, topLevelStatements, message }.
 */
export function lexCheck(text) {
  let i = 0;
  const n = text.length;
  const stack = [];
  let semis = 0;
  while (i < n) {
    if (stack.length) {
      const tag = stack[stack.length - 1];
      const j = text.indexOf(tag, i);
      if (j < 0)
        return {
          ok: false,
          topLevelStatements: semis,
          message: `unterminated dollar quote ${tag}`,
        };
      i = j + tag.length;
      stack.pop();
      continue;
    }
    const c = text[i];
    if (c === "'") {
      i += 1;
      for (;;) {
        if (i >= n) return { ok: false, topLevelStatements: semis, message: "unterminated string" };
        if (text[i] === "'" && text[i + 1] === "'") i += 2;
        else if (text[i] === "'") {
          i += 1;
          break;
        } else i += 1;
      }
      continue;
    }
    if (text.startsWith("--", i)) {
      const j = text.indexOf("\n", i);
      i = j < 0 ? n : j + 1;
      continue;
    }
    if (c === "$") {
      const m = /^\$([A-Za-z_][A-Za-z_0-9]*)?\$/.exec(text.slice(i, i + 80));
      if (m) {
        stack.push(m[0]);
        i += m[0].length;
        continue;
      }
    }
    if (c === ";") semis += 1;
    i += 1;
  }
  return {
    ok: stack.length === 0,
    topLevelStatements: semis,
    message: stack.length ? "unterminated" : "ok",
  };
}

/** Every EXECUTE string must hold exactly one statement. Returns the offending tags. */
export function executeStringsWithMultipleStatements(artifact) {
  const bad = [];
  const re = /execute\s+(\$bb_[a-z0-9]+\$)([\s\S]*?)\1\s*;/g;
  let m;
  while ((m = re.exec(artifact)) !== null) {
    const t = m[2]
      .replace(/\$fn\$[\s\S]*?\$fn\$/g, "''")
      .replace(/'(?:[^']|'')*'/g, "''")
      .replace(/--[^\n]*/g, "");
    if (t.includes(";")) bad.push(m[1]);
  }
  return bad;
}
