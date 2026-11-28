// Usage: node scripts/db/build-migrations.mjs [--check]
// Generates the SQL Editor artifacts under supabase/apply, supabase/seed.sql and supabase/probes.
// With --check it writes nothing and fails if any committed artifact differs from its source.
// Needs Node 22.18+ or 24 (native TypeScript import of lib/demo/data.ts, which has type-only imports).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { generateAll } from "./lib/generate-all.mjs";

const root = path.resolve(import.meta.dirname, "..", "..");
const check = process.argv.includes("--check");

let demoEvents;
try {
  ({ DEMO_EVENTS: demoEvents } = await import(
    pathToFileURL(path.join(root, "lib", "demo", "data.ts")).href
  ));
} catch (error) {
  console.error(
    "Could not import lib/demo/data.ts with native TypeScript support (Node 22.18+ or 24 required).",
  );
  console.error(String(error?.message ?? error));
  process.exit(2);
}

const { outputs, problems } = generateAll({ root, demoEvents });
if (problems.length > 0) {
  console.error("Migration lint failed:");
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

let drift = 0;
for (const [rel, content] of outputs) {
  const abs = path.join(root, rel);
  if (check) {
    const current = existsSync(abs) ? readFileSync(abs, "utf8") : null;
    if (current !== content) {
      drift += 1;
      console.error(`DRIFT: ${rel} ${current === null ? "is missing" : "differs from its source"}`);
    }
  } else {
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
    console.log(`wrote ${rel}`);
  }
}
if (check) {
  if (drift > 0) {
    console.error(`${drift} artifact(s) out of date. Run: npm run db:build`);
    process.exit(1);
  }
  console.log(`OK: ${outputs.size} generated artifacts match their sources.`);
}
