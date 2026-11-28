// Owner-side apply tool for the Supabase test project. GATED: nothing connects unless ALL of these hold.
//   --execute is passed
//   --confirm=<token>              (printed by the dry run; bound to the exact reviewed artifact set; per invocation,
//                                   BB_APPLY_APPROVED and other environment variables are NOT an approval)
//   BB_OWNER_DATABASE_URL          (platform owner role via the SESSION pooler, port 5432)
//   BB_ALLOWED_PROJECT_REF         (the 20-character project reference)
// Without --execute it prints a plan and connects to nothing. It never prints a password or URL.
// The driver receives explicit host/port/user/password options, never the raw connection string.
//
// Usage: node scripts/db/apply.mjs [status|diagnostic|rehearse|bootstrap|migrate|label|seed|probes|audit|login|all] [--execute --confirm=<token>]
// "rehearse" runs the whole chain in ONE transaction the tool always rolls back and applies nothing.
// Every artifact is REHEARSED first (it must abort with BB_REHEARSAL_OK and leave nothing behind), only then applied.

import {
  appendFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import postgres from "postgres";
import {
  FINGERPRINT_SQL,
  deriveAppUrl,
  expandPlans,
  isRehearsalOk,
  parseProbeResult,
  rehearsalMatchesApply,
  seedRehearsalMatches,
  sanitize,
  validateArtifactShape,
  validateOwnerUrl,
} from "./lib/apply-plan.mjs";
import { loadStore } from "./lib/artifact-store.mjs";
import { rehearseChain } from "./lib/rehearse-chain.mjs";
import { runRolledBack } from "./lib/rollback-runner.mjs";
import { parseMigration } from "./lib/migration-builder.mjs";
import { generatePassword, scramVerifier } from "./lib/scram.mjs";

const root = path.resolve(import.meta.dirname, "..", "..");
const envFile = path.join(root, ".env.local");
if (existsSync(envFile) && process.env.BB_SKIP_ENV_FILE !== "1") process.loadEnvFile(envFile);

const args = process.argv.slice(2);
const execute = args.includes("--execute");
const plans = expandPlans(args.filter((a) => !a.startsWith("-")));
// Every executable or parsed file comes from the integrity-checked, read-once store (never straight from disk).
const store = loadStore(root);
const read = (rel) => {
  const text = store.get(rel);
  if (text === undefined) throw new Error(`artifact unavailable or failed verification: ${rel}`);
  return text;
};
const versions = readdirSync(path.join(root, "db", "migrations"))
  .filter((f) => f.endsWith(".sql"))
  .map((f) => f.slice(0, -4))
  .sort();
const migrations =
  store.problems.length > 0
    ? []
    : versions.map((v) => {
        const p = parseMigration(read(`db/migrations/${v}.sql`), `${v}.sql`);
        return { version: p.version, predecessor: p.predecessor, checksum: `sha256:${p.checksum}` };
      });

/** Tool-side structural validation of everything that could be executed, before any connection exists. */
function artifactProblems() {
  const out = [];
  const check = (rel, kind) => {
    for (const m of validateArtifactShape(read(rel), kind)) out.push(`${rel}: ${m}`);
  };
  for (const v of versions) {
    check(`supabase/apply/${v}.apply.sql`, "apply");
    check(`supabase/apply/${v}.rehearsal.sql`, "rehearsal");
    if (
      !rehearsalMatchesApply(
        read(`supabase/apply/${v}.apply.sql`),
        read(`supabase/apply/${v}.rehearsal.sql`),
      )
    )
      out.push(`${v}: rehearsal is not the apply artifact plus exactly one rehearsal exception`);
  }
  check("supabase/apply/bootstrap-roles.apply.sql", "apply");
  check("supabase/apply/bootstrap-roles.rehearsal.sql", "rehearsal");
  if (
    !rehearsalMatchesApply(
      read("supabase/apply/bootstrap-roles.apply.sql"),
      read("supabase/apply/bootstrap-roles.rehearsal.sql"),
    )
  )
    out.push("bootstrap: rehearsal is not the apply artifact plus exactly one rehearsal exception");
  check("supabase/seed.sql", "apply");
  check("supabase/apply/seed.rehearsal.sql", "rehearsal");
  if (!seedRehearsalMatches(read("supabase/seed.sql"), read("supabase/apply/seed.rehearsal.sql")))
    out.push("seed: rehearsal differs from seed.sql beyond its two rehearsal exceptions");
  check("supabase/probes/constraints.probe.sql", "probe");
  check("supabase/probes/template.probe.sql", "probe");
  return out;
}
const shapeProblems = store.problems.length === 0 ? artifactProblems() : [];
const integrityProblems = [...store.problems, ...shapeProblems];
const token = store.token;
const confirmArg = args.find((a) => a.startsWith("--confirm="))?.slice("--confirm=".length);
const ownerCheck = validateOwnerUrl(
  process.env.BB_OWNER_DATABASE_URL,
  process.env.BB_ALLOWED_PROJECT_REF,
);

if (!execute || plans[0] === "status") {
  console.log("DRY RUN: nothing is connected to or changed.");
  console.log(`plans, in order: ${plans.join(", ")}`);
  console.log(`migrations: ${migrations.map((m) => m.version).join(", ")}`);
  console.log(
    `owner connection configured and valid: ${ownerCheck.ok ? "yes" : `no (${ownerCheck.reason})`}`,
  );
  console.log(
    `artifact integrity (manifest, hashes, structure): ${integrityProblems.length === 0 ? "ok" : `FAILED (${integrityProblems.join("; ")})`}`,
  );
  console.log(`confirmation token for this exact artifact set: ${token}`);
  console.log(
    "To run: put BB_OWNER_DATABASE_URL and BB_ALLOWED_PROJECT_REF in .env.local, then pass --execute --confirm=<token> (the token is your per-run approval; change any artifact and it changes).",
  );
  process.exit(0);
}
if (integrityProblems.length > 0) {
  console.error(`Refusing: artifact integrity check failed (${integrityProblems.join("; ")})`);
  process.exit(3);
}
if (!confirmArg || confirmArg !== token) {
  console.error(
    "Refusing: --confirm=<token> is missing or does not match this artifact set. Run without --execute to see the token. The environment cannot approve a run.",
  );
  process.exit(3);
}
if (!ownerCheck.ok) {
  console.error(`Refusing: ${ownerCheck.reason}`);
  process.exit(2);
}

const secrets = [
  process.env.BB_OWNER_DATABASE_URL,
  (() => {
    try {
      return decodeURIComponent(new URL(process.env.BB_OWNER_DATABASE_URL).password);
    } catch {
      return "";
    }
  })(),
];
const sql = postgres({
  ...ownerCheck.connection,
  max: 1,
  ssl: "require", // encrypts; the server certificate is NOT verified (verify-ca/verify-full unsupported here)
  channel_binding: "prefer", // explicit, so PGCHANNELBINDING in the environment cannot weaken it
  prepare: false,
  fetch_types: false,
  connect_timeout: 15,
  idle_timeout: 20,
  onnotice: () => {},
});

async function run(text) {
  const q = sql.unsafe(text);
  return typeof q.simple === "function" ? q.simple() : q;
}
const runRolledBackSql = (text) => runRolledBack(sql, text);
const one = async (text) => (await run(text))[0];
const step = (msg) => console.log(`- ${msg}`);

async function fingerprint() {
  const base = await one(FINGERPRINT_SQL);
  const extra = {};
  if ((await one("select to_regclass('bb.schema_migrations') is not null as has")).has)
    extra.ledger = (await one("select count(*)::text as n from bb.schema_migrations")).n;
  if ((await one("select to_regclass('bb.workspaces') is not null as has")).has)
    extra.workspaces = (await one("select count(*)::text as n from bb.workspaces")).n;
  return JSON.stringify({ ...base, ...extra });
}

async function rehearse(rel, label, presentBefore, presentAfter) {
  const before = [await presentBefore(), await fingerprint()];
  const { message, completed } = await runRolledBackSql(read(rel));
  if (completed)
    throw new Error(
      `${label}: rehearsal ran to completion without its deliberate exception (the tool rolled it back, nothing persisted)`,
    );
  if (!isRehearsalOk(message))
    throw new Error(
      `${label}: rehearsal did not abort with BB_REHEARSAL_OK (got: ${message.slice(0, 160)})`,
    );
  const after = [await presentAfter(), await fingerprint()];
  if (JSON.stringify(before) !== JSON.stringify(after))
    throw new Error(
      `${label}: rehearsal changed the database (before ${JSON.stringify(before)}, after ${JSON.stringify(after)})`,
    );
  step(`${label}: rehearsal rolled back by the tool and persisted nothing (fingerprint unchanged)`);
}

async function planBootstrap() {
  const state = async () =>
    (await one("select exists (select 1 from pg_roles where rolname = 'bb_app') as present"))
      .present;
  await rehearse("supabase/apply/bootstrap-roles.rehearsal.sql", "bootstrap", state, state);
  await run(read("supabase/apply/bootstrap-roles.apply.sql"));
  if (!(await state())) throw new Error("bootstrap: bb_app does not exist after apply");
  step("bootstrap applied: bb_app exists (NOLOGIN, no password)");
}

async function planMigrate() {
  const ledgerExists = async () =>
    (await one("select to_regclass('bb.schema_migrations') is not null as has")).has;
  const applied = new Map();
  if (await ledgerExists())
    for (const r of await run("select version, checksum from bb.schema_migrations"))
      applied.set(r.version, r.checksum);
  for (const m of migrations) {
    if (applied.has(m.version)) {
      if (applied.get(m.version) !== m.checksum)
        throw new Error(
          `${m.version}: applied checksum differs from the repository, refusing to continue`,
        );
      step(`${m.version}: already applied, checksum matches`);
      continue;
    }
    const present = async () =>
      m.predecessor === "none"
        ? (await one("select to_regnamespace('bb') is not null as p")).p
        : (
            await one(
              `select exists (select 1 from bb.schema_migrations where version = '${m.version}') as p`,
            )
          ).p;
    await rehearse(`supabase/apply/${m.version}.rehearsal.sql`, m.version, present, present);
    await run(read(`supabase/apply/${m.version}.apply.sql`));
    const row = await one(
      `select checksum from bb.schema_migrations where version = '${m.version}'`,
    );
    if (!row || row.checksum !== m.checksum)
      throw new Error(`${m.version}: ledger row missing or checksum mismatch after apply`);
    step(`${m.version}: applied, ledger row verified`);
  }
}

async function planLabel() {
  const { environment_label: label } = await one(
    "select environment_label from bb.provisioning_config where singleton",
  );
  if (label === "m2-test") return step("environment label already m2-test");
  if (label !== "UNSET")
    throw new Error(`environment label is ${JSON.stringify(label)}, refusing to overwrite`);
  await run(
    "update bb.provisioning_config set environment_label = 'm2-test' where singleton and environment_label = 'UNSET'",
  );
  step("environment label set to m2-test (provisioning limits remain PLACEHOLDER values)");
}

async function planSeed() {
  const state = async () =>
    (await one("select count(*)::int as n from bb.workspaces where is_template")).n;
  await rehearse("supabase/apply/seed.rehearsal.sql", "seed", state, state);
  await run(read("supabase/seed.sql"));
  const t = await one(
    "select count(*)::int as n from bb.workspaces where is_template and template_version = 1",
  );
  if (t.n !== 1) throw new Error("seed: template version 1 missing after apply");
  step("seed applied: template version 1 present (re-running is a no-op, drift is refused)");
}

async function planProbes() {
  for (const name of ["constraints", "template"]) {
    const { message } = await runRolledBackSql(read(`supabase/probes/${name}.probe.sql`));
    const result = message ? parseProbeResult(message) : null;
    if (!result)
      throw new Error(
        `${name} probe returned an unexpected outcome: ${String(message).slice(0, 200)}`,
      );
    if (result.failures.length > 0)
      throw new Error(`${name} probe FAILED: ${result.failures.join(" ")}`);
    step(`${name} probe: ${result.pass} cases passed, 0 failed (rolled back, nothing persisted)`);
  }
}

let auditPassed = false;

async function planLogin() {
  // Login is enabled only after a clean audit in this run, and the audit is repeated afterwards.
  if (!auditPassed) await planAudit();
  let existing = "";
  if (existsSync(envFile)) {
    const st = lstatSync(envFile);
    if (st.isSymbolicLink() || !st.isFile())
      throw new Error(
        ".env.local must be a regular file (not a symbolic link), refusing to write credentials",
      );
    existing = readFileSync(envFile, "utf8");
  }
  if (/^TEST_DATABASE_URL=/m.test(existing))
    throw new Error(
      "TEST_DATABASE_URL already exists in .env.local, remove it first to rotate the bb_app password",
    );
  const password = generatePassword();
  secrets.push(password);
  const verifier = scramVerifier(password);
  secrets.push(verifier);
  const url = deriveAppUrl(process.env.BB_OWNER_DATABASE_URL, ownerCheck.projectRef, password);
  // Write the credentials BEFORE changing the role, so a failed write can never leave a login with an unknown password.
  // They are unusable until the ALTER ROLE below succeeds (bb_app is NOLOGIN until then).
  const block = `\nTEST_DATABASE_URL=${url}\nTEST_ALLOWED_PROJECT_REF=${ownerCheck.projectRef}\nDATABASE_URL=${url}\n`;
  appendFileSync(envFile, block, { mode: 0o600 });
  chmodSync(envFile, 0o600);
  // Removes exactly the appended block, and only if it is still the tail, so unrelated edits are never overwritten.
  const undoFile = () => {
    const now = readFileSync(envFile, "utf8");
    if (now.endsWith(block))
      writeFileSync(envFile, now.slice(0, now.length - block.length), { mode: 0o600 });
    else
      console.error(
        "WARNING: .env.local changed meanwhile; remove the three generated lines by hand",
      );
  };
  try {
    await run(`alter role bb_app login password '${verifier}'`);
  } catch (error) {
    undoFile();
    throw error;
  }
  step(
    "bb_app LOGIN enabled with a SCRAM verifier (plaintext never sent to the SQL history), credentials written to .env.local (mode 600, git-ignored)",
  );
  try {
    await planAudit();
  } catch (error) {
    try {
      await run("alter role bb_app nologin");
      undoFile();
      console.error(
        "bb_app login was disabled again and the generated .env.local lines were removed",
      );
    } catch {
      console.error("WARNING: could not disable bb_app login; run: alter role bb_app nologin");
    }
    throw error;
  }
}

async function planAudit() {
  const rows = await run(read("supabase/audit/catalog-audit.sql"));
  const failing = rows.filter((r) => r.status !== "PASS");
  for (const r of rows)
    console.log(`  ${r.status}  ${r.check_id}${r.status === "PASS" ? "" : `  ${r.detail}`}`);
  if (failing.length > 0) throw new Error(`catalog audit: ${failing.length} check(s) failed`);
  auditPassed = true;
  step("catalog audit: all checks PASS");
}

async function planDiagnostic() {
  const rows = await run(read("supabase/audit/platform-diagnostic.sql"));
  for (const r of rows) console.log(`  ${r.section} | ${r.item} | ${r.detail}`);
  step("diagnostic printed (read-only, no secrets selected)");
}

async function planRehearse() {
  const before = await fingerprint();
  const verifier = scramVerifier(generatePassword()); // throwaway, never stored; only proves the server accepts the format
  secrets.push(verifier);
  const statements = [
    { label: "bootstrap (create bb_app)", text: read("supabase/apply/bootstrap-roles.apply.sql") },
    ...versions.map((v) => ({
      label: `migration ${v}`,
      text: read(`supabase/apply/${v}.apply.sql`),
    })),
    { label: "seed template version 1", text: read("supabase/seed.sql") },
  ];
  const probes = ["constraints", "template"].map((name) => ({
    name,
    text: read(`supabase/probes/${name}.probe.sql`),
  }));
  let report;
  try {
    report = await rehearseChain(sql, {
      statements,
      audit: read("supabase/audit/catalog-audit.sql"),
      probes,
      loginStatement: `alter role bb_app login password '${verifier}'`,
    });
  } catch (error) {
    throw new Error(
      `chain rehearsal stopped at "${error?.stage ?? "unknown step"}": ${error?.message ?? error}`,
    );
  }
  for (const s of report.steps) step(`ok in rolled-back transaction: ${s}`);
  const failing = report.audit.filter((r) => r.status !== "PASS");
  for (const r of report.audit)
    console.log(`  ${r.status}  ${r.check_id}${r.status === "PASS" ? "" : `  ${r.detail}`}`);
  if (failing.length > 0)
    throw new Error(`chain rehearsal: ${failing.length} audit check(s) failed`);
  for (const p of report.probes) {
    const result = p.message ? parseProbeResult(p.message) : null;
    if (!result)
      throw new Error(
        `${p.name} probe returned an unexpected outcome: ${String(p.message).slice(0, 200)}`,
      );
    if (result.failures.length > 0)
      throw new Error(`${p.name} probe FAILED: ${result.failures.join(" ")}`);
    step(`${p.name} probe: ${result.pass} cases passed, 0 failed`);
  }
  const after = await fingerprint();
  if (before !== after)
    throw new Error(`chain rehearsal changed the database (before ${before}, after ${after})`);
  step(
    "chain rehearsal complete: everything rolled back, database fingerprint unchanged (nothing was applied)",
  );
}

const table = {
  rehearse: planRehearse,

  diagnostic: planDiagnostic,
  bootstrap: planBootstrap,
  migrate: planMigrate,
  label: planLabel,
  seed: planSeed,
  probes: planProbes,
  login: planLogin,
  audit: planAudit,
};

try {
  for (const p of plans) {
    console.log(`== ${p}`);
    await table[p]();
  }
  console.log("DONE");
} catch (error) {
  console.error(`STOPPED: ${sanitize(error?.message ?? error, secrets)}`);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 }).catch(() => undefined);
}
