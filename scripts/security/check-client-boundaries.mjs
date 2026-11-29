// Checks the browser-delivered build (.next/static) for server-only code and reports its size.
// Fails if a server-only library or a database client appears in any client file. Run after `npm run build`.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..", "..", ".next", "static");
const FORBIDDEN = [
  ["exceljs", /exceljs|ExcelJS|xlsx-populate/],
  ["libpg-query", /libpg-query|pg_query/],
  ["postgres client", /postgres\.js|from "postgres"|node-postgres|\bpg-pool\b/],
  ["Gemini server adapter", /generativelanguage\.googleapis\.com/],
  ["server env access", /GEMINI_API_KEY|SUPABASE_SERVICE_ROLE|DATABASE_URL|SERVICE_ROLE/],
];

function* walk(dir) {
  for (const n of readdirSync(dir)) {
    const f = path.join(dir, n);
    if (statSync(f).isDirectory()) yield* walk(f);
    else yield f;
  }
}

const files = [];
const hits = [];
for (const f of walk(root)) {
  const size = statSync(f).size;
  files.push({ f: path.relative(root, f), size });
  if (!/\.(js|css|map)$/.test(f) || f.endsWith(".map")) continue;
  const text = readFileSync(f, "utf8");
  for (const [name, re] of FORBIDDEN)
    if (re.test(text)) hits.push(`${name} in ${path.relative(root, f)}`);
}
const js = files.filter((x) => x.f.endsWith(".js"));
const total = js.reduce((n, x) => n + x.size, 0);
const gz = js.reduce((n, x) => n + gzipSync(readFileSync(path.join(root, x.f))).length, 0);
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
console.log(
  `client files: ${files.length}; JavaScript: ${js.length} files, ${kb(total)} uncompressed, about ${kb(gz)} gzipped`,
);
console.log("largest client chunks:");
for (const x of js.sort((a, b) => b.size - a.size).slice(0, 5))
  console.log(`  ${kb(x.size).padStart(10)}  ${x.f}`);
if (hits.length) {
  console.error("FAIL: server-only code reached the client bundle:\n  " + hits.join("\n  "));
  process.exit(1);
}
console.log("OK: no server-only libraries, database clients or server secrets in client files.");
