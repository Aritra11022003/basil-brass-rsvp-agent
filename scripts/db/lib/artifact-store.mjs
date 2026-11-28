// Integrity-checked, read-once store for every file the owner-side apply tool may execute or parse.
// Everything is read ONCE, verified against the SHA-256 manifest (supabase/apply/CHECKSUMS.txt) and then served from
// memory, so a file swapped after verification cannot be executed. Fails closed on any problem.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";

export const MANIFEST = "supabase/apply/CHECKSUMS.txt";
const ALLOWED =
  /^supabase\/(?:apply|probes|audit)\/[A-Za-z0-9_.-]+\.sql$|^db\/migrations\/[A-Za-z0-9_.-]+\.sql$|^supabase\/seed\.sql$/;
const LINE = /^([0-9a-f]{64}) {2}(\S+)$/;
const sha = (data) => createHash("sha256").update(data).digest("hex");

/** Per-invocation token, bound to the exact manifest content. A technical integrity gate, not user approval. */
export const confirmToken = (manifestText) => sha(manifestText).slice(0, 12);

/** Every path the tool will read, derived from the migrations directory (a new source file demands new artifacts). */
export function requiredPaths(root) {
  const versions = readdirSync(path.join(root, "db", "migrations"))
    .filter((f) => f.endsWith(".sql"))
    .map((f) => f.slice(0, -4))
    .sort();
  return [
    ...versions.flatMap((v) => [
      `db/migrations/${v}.sql`,
      `supabase/apply/${v}.apply.sql`,
      `supabase/apply/${v}.rehearsal.sql`,
    ]),
    "supabase/apply/bootstrap-roles.apply.sql",
    "supabase/apply/bootstrap-roles.rehearsal.sql",
    "supabase/apply/seed.rehearsal.sql",
    "supabase/seed.sql",
    "supabase/probes/constraints.probe.sql",
    "supabase/probes/template.probe.sql",
    "supabase/audit/catalog-audit.sql",
    "supabase/audit/platform-diagnostic.sql",
  ];
}

/**
 * Guard against the Supabase CLI / Branching bypass: they auto-discover supabase/migrations and would run any SQL there
 * without our guards, ledger or hardening. Returns the relative paths of every file found there (recursively).
 * Migration sources live in db/migrations; this directory must not exist with any content.
 */
export function findCliMigrationFiles(root) {
  const base = path.join(root, "supabase", "migrations");
  if (!existsSync(base)) return [];
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else found.push(path.relative(root, full).split(path.sep).join("/"));
    }
  };
  walk(base);
  return found;
}

/** Pure manifest validation. Returns { entries: Map<path, hash>, problems }. */
export function parseManifest(text) {
  const problems = [];
  const entries = new Map();
  if (!text.endsWith("\n")) problems.push("manifest does not end with a newline");
  const lines = text.split("\n").filter((l, i, a) => !(i === a.length - 1 && l === ""));
  let previous = "";
  for (const line of lines) {
    const m = LINE.exec(line);
    if (!m) {
      problems.push(`malformed manifest line: ${line.slice(0, 40)}`);
      continue;
    }
    const [, hash, rel] = m;
    if (!ALLOWED.test(rel) || rel.includes("..")) problems.push(`disallowed manifest path: ${rel}`);
    if (entries.has(rel)) problems.push(`duplicate manifest path: ${rel}`);
    if (previous && rel <= previous) problems.push(`manifest not strictly sorted at: ${rel}`);
    previous = rel;
    entries.set(rel, hash);
  }
  return { entries, problems };
}

/**
 * Loads and verifies the whole store. Returns { token, get(rel), problems }.
 * Each file must be a regular file (not a symlink, no symlinked directory component) inside the repository root.
 */
export function loadStore(root) {
  const problems = [];
  const files = new Map();
  for (const f of findCliMigrationFiles(root))
    problems.push(
      `file in supabase/migrations (auto-discovered by the Supabase CLI and Branching): ${f}`,
    );
  let manifestText = "";
  try {
    manifestText = readRegular(root, MANIFEST).toString("utf8");
  } catch (e) {
    return { token: "", get: () => undefined, problems: [`manifest: ${e.message}`] };
  }
  const { entries, problems: manifestProblems } = parseManifest(manifestText);
  problems.push(...manifestProblems);
  let required = [];
  try {
    required = requiredPaths(root);
  } catch (e) {
    problems.push(`cannot list migrations: ${e.message}`);
  }
  for (const rel of required) {
    if (!entries.has(rel)) {
      problems.push(`not covered by the manifest: ${rel}`);
      continue;
    }
    try {
      const data = readRegular(root, rel);
      if (sha(data) !== entries.get(rel)) problems.push(`hash mismatch: ${rel}`);
      else files.set(rel, data.toString("utf8"));
    } catch (e) {
      problems.push(`${rel}: ${e.message}`);
    }
  }
  for (const rel of entries.keys())
    if (!required.includes(rel))
      problems.push(`manifest lists a file the tool does not expect: ${rel}`);
  return {
    token: confirmToken(manifestText),
    get: (rel) => (problems.length === 0 ? files.get(rel) : undefined),
    problems,
  };
}

function readRegular(root, rel) {
  const full = path.join(root, rel);
  const parts = rel.split("/");
  let current = root;
  for (const part of parts) {
    current = path.join(current, part);
    if (lstatSync(current).isSymbolicLink()) throw new Error("symbolic links are not allowed");
  }
  if (!lstatSync(full).isFile()) throw new Error("not a regular file");
  const real = realpathSync(full);
  if (!real.startsWith(realpathSync(root) + path.sep))
    throw new Error("resolves outside the repository");
  return readFileSync(full);
}
