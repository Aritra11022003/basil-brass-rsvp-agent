// Fails if a sentinel secret appears anywhere in the browser-delivered build output (.next/static).
// Usage: BB_SCAN_SENTINEL=<value> node scripts/security/scan-client-bundle.mjs
// Typical use: build with DATABASE_URL set to a URL containing the sentinel, then run this scan.

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const sentinel = process.env.BB_SCAN_SENTINEL;
if (!sentinel || sentinel.length < 12) {
  console.error("BB_SCAN_SENTINEL must be set to a unique value of at least 12 characters.");
  process.exit(2);
}
const root = path.resolve(import.meta.dirname, "..", "..", ".next", "static");

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else yield full;
  }
}

let scanned = 0;
const hits = [];
try {
  for (const file of walk(root)) {
    scanned += 1;
    if (readFileSync(file).includes(sentinel)) hits.push(path.relative(root, file));
  }
} catch (error) {
  console.error(`Cannot read ${root}. Run a production build first.`, error?.code ?? "");
  process.exit(2);
}
if (scanned === 0) {
  console.error("No files were scanned. Refusing to report a clean result.");
  process.exit(2);
}
if (hits.length > 0) {
  console.error(`LEAK: sentinel found in ${hits.length} client file(s):`);
  for (const h of hits) console.error(`  ${h}`);
  process.exit(1);
}
console.log(`OK: sentinel not found in ${scanned} client files.`);
