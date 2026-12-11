#!/usr/bin/env node
// Writes .env.vercel.generated (git-ignored, mode 600) from .env.local. Prints only key names and problems, never a value.
//   node --env-file=.env.local scripts/release/make-vercel-env.mjs
import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildVercelEnv } from "./lib/vercel-env.mjs";

const out = path.resolve(import.meta.dirname, "..", "..", ".env.vercel.generated");
const r = buildVercelEnv(process.env);
if (!r.ok) {
  console.error("Not written. Fix these in .env.local first:");
  for (const p of r.problems) console.error(`  - ${p}`);
  process.exit(1);
}
writeFileSync(out, r.text, { mode: 0o600 });
chmodSync(out, 0o600);
console.log(`Wrote .env.vercel.generated with ${r.keys.length} variables (values not shown):`);
console.log(`  ${r.keys.join(", ")}`);
console.log(
  "Paste its contents into Vercel > Project > Settings > Environment Variables (Production), then delete the file. Never commit it.",
);
