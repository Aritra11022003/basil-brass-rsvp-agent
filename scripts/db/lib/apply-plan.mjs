// Pure helpers for the owner-side apply tool. No I/O, so they are unit-tested.

const REF_RE = /^[a-z0-9]{20}$/;

// One strict pattern instead of WHATWG URL: the postgres driver has its own URL parser, and differences
// (query-string host/port overrides, comma-separated hosts) would let a string pass validation yet connect elsewhere.
// The tool also passes explicit options to the driver (see ownerConnection), never the raw string.
const OWNER_URL =
  /^postgres(?:ql)?:\/\/([^:@/?#]+):([^@/?#]+)@([a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)*\.pooler\.supabase\.com)(?::(\d{1,5}))?\/(postgres)(?:\?sslmode=(require))?$/;

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/** Owner URL: the platform owner role through the SESSION pooler (port 5432), allow-listed project only. */
export function validateOwnerUrl(urlString, allowedRef) {
  if (!allowedRef || !REF_RE.test(allowedRef))
    return {
      ok: false,
      reason: "BB_ALLOWED_PROJECT_REF must be the 20-character project reference",
    };
  if (!urlString) return { ok: false, reason: "BB_OWNER_DATABASE_URL is not set" };
  const m = OWNER_URL.exec(urlString);
  if (!m)
    return {
      ok: false,
      reason:
        "BB_OWNER_DATABASE_URL must be postgresql://postgres.<ref>:<password>@<host>.pooler.supabase.com:5432/<database> with no query string other than sslmode=require (certificate verification is NOT performed; verify-ca and verify-full are not supported)",
    };
  const user = decode(m[1]);
  const pass = decode(m[2]);
  if (user === null || pass === null)
    return { ok: false, reason: "connection string is not valid" };
  if (user !== `postgres.${allowedRef}`)
    return { ok: false, reason: "username must be postgres.<allow-listed project ref>" };
  if (!pass) return { ok: false, reason: "no password in the connection string" };
  const port = m[4] ? Number(m[4]) : 5432;
  if (port !== 5432)
    return { ok: false, reason: "use the SESSION pooler (port 5432) for owner operations" };
  return {
    ok: true,
    projectRef: allowedRef,
    host: m[3],
    connection: { host: m[3], port, user, pass, database: m[5] },
  };
}

/** Derives the restricted-role transaction-pooler URL from the owner URL's host. */
export function deriveAppUrl(ownerUrl, projectRef, password) {
  const check = validateOwnerUrl(ownerUrl, projectRef);
  if (!check.ok) throw new Error("owner connection is not valid");
  return `postgresql://bb_app.${projectRef}:${encodeURIComponent(password)}@${check.host}:6543/postgres`;
}

/** Removes secrets and any connection string from text before it is ever printed. */
export function sanitize(text, secrets = []) {
  let out = String(text).replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "<redacted-url>");
  for (const s of secrets) if (s && s.length >= 8) out = out.split(s).join("<redacted>");
  return out;
}

export function parseProbeResult(message) {
  const m = /BB_PROBE_RESULT pass=(\d+) failures=\[([^\]]*)\]/.exec(String(message));
  if (!m) return null;
  const failures = m[2].trim() === "" ? [] : m[2].trim().split(/\s+/);
  return { pass: Number(m[1]), failures };
}

export const isRehearsalOk = (message) => String(message).startsWith("BB_REHEARSAL_OK");

/** Fixed execution order: bootstrap, migrations (ascending), label, seed, probes, login, audit. */
// The audit gates the login: bb_app can log in only after a clean audit, and the audit is repeated afterwards.
export const PLAN_ORDER = ["bootstrap", "migrate", "label", "seed", "probes", "audit", "login"];

import { lexCheck } from "./migration-builder.mjs";

/** Masks comments and single-quoted literals so only SQL code is scanned. */
const codeOnly = (text) =>
  text
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
    .replace(/'(?:[^']|'')*'/g, "''");

const FORBIDDEN_TXN =
  /\b(commit|rollback|abort|savepoint|start\s+transaction|prepare\s+transaction)\b/i;
const MARKER = /raise exception 'BB_REHEARSAL_OK/g;

/**
 * Tool-side structural check of an artifact, independent of the generator and its tests.
 * kind: "apply" | "rehearsal" | "probe". Returns a list of problems (empty = acceptable).
 */
export function validateArtifactShape(text, kind) {
  const problems = [];
  const lex = lexCheck(text);
  if (!lex.ok) problems.push(`quoting: ${lex.message}`);
  if (lex.topLevelStatements !== 1)
    problems.push(`expected exactly one top-level statement, found ${lex.topLevelStatements}`);
  const code = codeOnly(text);
  if (!/^\s*do\s+\$bb_[a-z]+\$/i.test(code))
    problems.push("must be a single DO statement with a $bb_*$ tag");
  if (FORBIDDEN_TXN.test(code)) problems.push("contains transaction-control keywords");
  const markers = (text.match(MARKER) ?? []).length;
  if (kind === "rehearsal" && markers < 1)
    problems.push("rehearsal has no BB_REHEARSAL_OK exception");
  if (kind === "apply" && markers > 0)
    problems.push("apply artifact contains a rehearsal exception");
  if (kind === "probe" && !/BB_PROBE_RESULT/.test(text))
    problems.push("probe has no BB_PROBE_RESULT exception");
  return problems;
}

/** A rehearsal must be the apply artifact plus exactly one rehearsal exception (comments and blank lines aside). */
export function rehearsalMatchesApply(applyText, rehearsalText) {
  const norm = (t) => t.split("\n").filter((l) => l.trim() !== "" && !l.trim().startsWith("--"));
  const markerLines = norm(rehearsalText).filter((l) =>
    /^\s*raise exception 'BB_REHEARSAL_OK[^']*';\s*$/.test(l),
  );
  if (markerLines.length !== 1) return false;
  const reduced = norm(rehearsalText).filter((l) => l !== markerLines[0]);
  const base = norm(applyText);
  return reduced.length === base.length && reduced.every((l, i) => l === base[i]);
}

/**
 * The seed rehearsal differs from seed.sql in exactly two ways: the idempotent early `return;` becomes a rehearsal exception, and
 * one more exception ends the block. Anything else is a mismatch.
 */
export function seedRehearsalMatches(seedText, rehearsalText) {
  const norm = (t) => t.split("\n").filter((l) => l.trim() !== "" && !l.trim().startsWith("--"));
  const marker = /^\s*raise exception 'BB_REHEARSAL_OK[^']*';\s*$/;
  const seed = norm(seedText);
  const rehearsal = norm(rehearsalText);
  const markers = rehearsal.filter((l) => marker.test(l));
  const returns = seed.filter((l) => /^\s*return;\s*$/.test(l));
  if (markers.length !== 2 || returns.length !== 1) return false;
  const reducedRehearsal = rehearsal.filter((l) => !marker.test(l));
  const reducedSeed = seed.filter((l) => !/^\s*return;\s*$/.test(l));
  return (
    reducedRehearsal.length === reducedSeed.length &&
    reducedRehearsal.every((l, i) => l === reducedSeed[i])
  );
}

/**
 * Generic before/after comparison basis, used next to the rollback wrapper (which is the actual guarantee).
 * Counts catch created or dropped objects; the hashes also catch role-attribute, membership and privilege changes
 * that leave every count unchanged (for example ALTER ROLE ... LOGIN or a GRANT).
 */
export const FINGERPRINT_SQL = `select
  (select count(*) from pg_catalog.pg_namespace)::text as namespaces,
  (select count(*) from pg_catalog.pg_roles)::text as roles,
  (select pg_catalog.md5(coalesce(pg_catalog.string_agg(r.rolname || ':' || r.rolcanlogin::text || r.rolsuper::text || r.rolcreaterole::text || r.rolcreatedb::text || r.rolinherit::text || r.rolreplication::text || r.rolbypassrls::text || r.rolconnlimit::text || coalesce(r.rolvaliduntil::text, ''), ',' order by r.rolname), '')) from pg_catalog.pg_roles r) as role_attributes,
  (select pg_catalog.md5(coalesce(pg_catalog.string_agg(m.roleid::text || ':' || m.member::text || ':' || m.admin_option::text, ',' order by m.roleid, m.member), '')) from pg_catalog.pg_auth_members m) as memberships,
  (select count(*) from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname = 'bb')::text as relations,
  (select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace where n.nspname = 'bb')::text as functions,
  (select pg_catalog.md5(coalesce(pg_catalog.string_agg(n.nspname || ':' || coalesce(n.nspacl::text, ''), ',' order by n.nspname), '')) from pg_catalog.pg_namespace n where n.nspname = 'bb') as schema_acl,
  (select pg_catalog.md5(coalesce(pg_catalog.string_agg(c.relname || ':' || coalesce(c.relacl::text, ''), ',' order by c.relname), '')) from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname = 'bb') as relation_acl,
  (select pg_catalog.md5(coalesce(pg_catalog.string_agg(p.proname || ':' || coalesce(p.proacl::text, ''), ',' order by p.proname), '')) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace where n.nspname = 'bb') as function_acl,
  (select count(*) from pg_catalog.pg_policy)::text as policies,
  (select count(*) from pg_catalog.pg_trigger where not tgisinternal)::text as triggers,
  (select count(*) from pg_catalog.pg_class where relkind = 'r')::text as tables`;

export function expandPlans(requested) {
  const set = new Set(requested.flatMap((r) => (r === "all" ? PLAN_ORDER : [r])));
  const known = new Set([...PLAN_ORDER, "status", "diagnostic", "rehearse"]);
  for (const r of set) if (!known.has(r)) throw new Error(`unknown plan: ${r}`);
  // "rehearse" changes nothing and applies nothing, so it must never be mixed with a plan that does.
  if (set.has("rehearse") && PLAN_ORDER.some((p) => set.has(p)))
    throw new Error("rehearse must be run on its own (it never applies, the other plans do)");
  const ordered = [];
  if (set.has("diagnostic")) ordered.push("diagnostic");
  if (set.has("rehearse")) ordered.push("rehearse");
  for (const p of PLAN_ORDER) if (set.has(p)) ordered.push(p);
  if (ordered.length === 0) ordered.push("status");
  return ordered;
}
