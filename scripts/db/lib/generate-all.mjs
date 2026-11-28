// Generates every committed SQL artifact from its single source. Pure aside from reading
// db/migrations. Used by the CLI and by the drift test.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { findCliMigrationFiles } from "./artifact-store.mjs";
import {
  buildArtifact,
  buildBootstrap,
  lintMigration,
  parseMigration,
  sha256Hex,
} from "./migration-builder.mjs";
import { buildConstraintsProbe, buildTemplateProbe } from "./probe-builder.mjs";
import { buildSeedSql, buildTemplateModel } from "./template-builder.mjs";

/** @param {{ root: string, demoEvents: Array<any> }} opts */
export function generateAll({ root, demoEvents }) {
  const dir = path.join(root, "db", "migrations");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  /** @type {Map<string, string>} */
  const outputs = new Map();
  /** @type {string[]} */
  const problems = [];
  for (const f of findCliMigrationFiles(root))
    problems.push(
      `${f}: files under supabase/migrations are auto-discovered by the Supabase CLI and Branching, sources belong in db/migrations`,
    );
  let previous = "none";
  for (const file of files) {
    const parsed = parseMigration(readFileSync(path.join(dir, file), "utf8"), file);
    problems.push(...lintMigration(parsed));
    if (parsed.predecessor !== previous) {
      problems.push(
        `${file}: predecessor ${parsed.predecessor} but the previous migration is ${previous}`,
      );
    }
    previous = parsed.version;
    outputs.set(`supabase/apply/${parsed.version}.apply.sql`, buildArtifact(parsed));
    outputs.set(
      `supabase/apply/${parsed.version}.rehearsal.sql`,
      buildArtifact(parsed, { rehearsal: true }),
    );
  }
  outputs.set("supabase/apply/bootstrap-roles.apply.sql", buildBootstrap());
  outputs.set("supabase/apply/bootstrap-roles.rehearsal.sql", buildBootstrap({ rehearsal: true }));
  const model = buildTemplateModel(demoEvents);
  outputs.set("supabase/seed.sql", buildSeedSql(model));
  outputs.set("supabase/apply/seed.rehearsal.sql", buildSeedSql(model, { rehearsal: true }));
  outputs.set("supabase/probes/constraints.probe.sql", buildConstraintsProbe());
  outputs.set("supabase/probes/template.probe.sql", buildTemplateProbe(model));
  // Hand-written inputs that the apply tool also executes or parses are pinned by the same manifest.
  const pinned = new Map(outputs);
  for (const file of files)
    pinned.set(`db/migrations/${file}`, readFileSync(path.join(dir, file), "utf8"));
  for (const audit of ["catalog-audit.sql", "platform-diagnostic.sql"])
    pinned.set(
      `supabase/audit/${audit}`,
      readFileSync(path.join(root, "supabase", "audit", audit), "utf8"),
    );
  const sums = [...pinned.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([p, c]) => `${sha256Hex(c)}  ${p}`);
  outputs.set("supabase/apply/CHECKSUMS.txt", sums.join("\n") + "\n");
  return { outputs, problems, model, migrationCount: files.length };
}
