// Offline PostgreSQL 17 GRAMMAR validation (libpg-query, pinned dev dependency). Nothing here connects to a database or
// executes SQL. Usage: node scripts/db/validate-sql.mjs [--verbose]
//
// Exit codes: 0 every unit parsed and extraction was verified, 1 a unit failed to parse or extraction is inconsistent,
// 3 the parser is missing, broken or the wrong major version (fails closed, nothing was validated).
//
// Scope, stated plainly: PARSED means the PostgreSQL 17 grammar accepted that one statement. UNVERIFIED units (PL/pgSQL
// bodies) are opaque to this parser and are listed, never skipped. Parser success does not prove the SQL works: object
// existence, permissions, search_path, constraints, transactions and Supabase behaviour need a real PostgreSQL rehearsal.

import { readFileSync } from "node:fs";
import path from "node:path";
import { ParserUnavailable, initParser, validate } from "./lib/sql-validation.mjs";

const root = path.resolve(import.meta.dirname, "..", "..");
const verbose = process.argv.includes("--verbose");

let parser;
try {
  parser = await initParser(
    () => import("libpg-query"),
    () => {
      try {
        return JSON.parse(
          readFileSync(path.join(root, "node_modules/libpg-query/package.json"), "utf8"),
        ).version;
      } catch {
        return undefined;
      }
    },
  );
} catch (error) {
  if (error instanceof ParserUnavailable) {
    console.log(`NOT RUN (${error.code}): ${error.message}. Nothing was validated.`);
    process.exit(3);
  }
  throw error;
}

const report = validate(root, parser);
console.log(
  `parser: libpg-query ${parser.packageVersion ?? "?"}, PostgreSQL grammar ${parser.grammarVersion} (target database: PostgreSQL 17.12)`,
);
const byFile = new Map();
for (const r of report.results) {
  const row = byFile.get(r.file) ?? { PARSED: 0, FAILED: 0, UNVERIFIED: 0 };
  row[r.status] += 1;
  byFile.set(r.file, row);
}
for (const [file, row] of byFile)
  console.log(
    `${file.padEnd(62)} parsed ${String(row.PARSED).padStart(3)}  failed ${String(row.FAILED).padStart(2)}  unverified ${String(row.UNVERIFIED).padStart(2)}`,
  );
for (const r of report.results) {
  if (r.status === "FAILED") console.log(`FAILED     ${r.file} [${r.id}] ${r.reason}`);
  else if (r.status === "UNVERIFIED" && verbose)
    console.log(`UNVERIFIED ${r.file} [${r.id}] ${r.reason}`);
  else if (verbose) console.log(`PARSED     ${r.file} [${r.id}] ${r.kind}`);
}
for (const p of report.problems) console.log(`EXTRACTION PROBLEM: ${p}`);
const s = report.summary;
console.log(
  `units: ${s.total} discovered, ${s.parsed} parsed, ${s.failed} failed, ${s.unverified} unverified (PL/pgSQL bodies, opaque to the PostgreSQL 17 parser); extraction problems: ${report.problems.length}; SQL files covered: ${report.files.length}`,
);
console.log("Grammar acceptance is not execution. A PostgreSQL rehearsal is still required.");
process.exit(s.failed === 0 && report.problems.length === 0 ? 0 : 1);
