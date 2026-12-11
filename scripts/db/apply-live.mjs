// Applies db/live/20261201000100_bb_live_integration.sql to the application's OWN Supabase project (the one in SUPABASE_URL), then verifies it.
// GATED like the rehearsal: nothing connects unless ALL of these hold:
//   --execute together with --confirm=<token>   (printed by the dry run; bound to the exact up and down scripts; the environment cannot supply it)
//   BB_OWNER_DATABASE_URL    owner role through the SESSION pooler, port 5432, postgresql://postgres.<ref>:<password>@<host>.pooler.supabase.com:5432/postgres
//   BB_ALLOWED_PROJECT_REF   the 20-character reference of the project, which MUST equal the reference in SUPABASE_URL
// It is idempotent in effect: if all fourteen functions already exist it changes nothing; if only some exist it refuses (a half-applied state needs a human).
// It runs the migration in ONE transaction, verifies the objects and that `anon` and `authenticated` cannot execute any function, and rolls back if a check fails.
// It never prints a password or a connection string and sends no email.
//
// Usage: node --env-file=.env.local scripts/db/apply-live.mjs [--execute --confirm=<token>]

import path from "node:path";
import postgres from "postgres";
import { sanitize, validateOwnerUrl } from "./lib/apply-plan.mjs";
import {
  EXPECTED_FUNCTIONS,
  EXPECTED_TABLES,
  confirmationToken,
  loadLiveSql,
} from "./lib/live-rehearsal.mjs";

const root = path.resolve(import.meta.dirname, "..", "..");

/** The refusals, in one place so they are unit-tested. Returns a reason, or null when a run may proceed. */
export function refusal({ execute, confirm, token, owner, appRef, allowedRef }) {
  if (!execute) return null;
  if (!confirm || confirm !== token)
    return "--confirm=<token> is missing or does not match these scripts (run without --execute to see the token)";
  if (!owner.ok) return `owner connection is not valid: ${owner.reason}`;
  if (!appRef) return "SUPABASE_URL is not set to https://<20-character ref>.supabase.co";
  if (appRef !== allowedRef)
    return "BB_ALLOWED_PROJECT_REF must equal the project reference in SUPABASE_URL (this tool prepares the application's own project)";
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const execute = args.includes("--execute");
  const confirm = args.find((a) => a.startsWith("--confirm="))?.slice("--confirm=".length);
  const { up, down } = loadLiveSql(root);
  const token = confirmationToken(up, down);
  const owner = validateOwnerUrl(
    process.env.BB_OWNER_DATABASE_URL,
    process.env.BB_ALLOWED_PROJECT_REF,
  );
  const appRef = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(
    (process.env.SUPABASE_URL ?? "").trim(),
  )?.[1];
  const reason = refusal({
    execute,
    confirm,
    token,
    owner,
    appRef,
    allowedRef: process.env.BB_ALLOWED_PROJECT_REF,
  });
  if (!execute) {
    console.log("DRY RUN: nothing is connected to or changed.");
    console.log(
      "steps: check what exists, apply the migration in one transaction, verify 14 functions and 10 tables, verify anon and authenticated cannot execute anything",
    );
    console.log(
      `owner connection configured and valid: ${owner.ok ? "yes" : `no (${owner.reason})`}`,
    );
    console.log(
      `application project in SUPABASE_URL: ${appRef ? "set" : "NOT set"}; matches BB_ALLOWED_PROJECT_REF: ${appRef && appRef === process.env.BB_ALLOWED_PROJECT_REF ? "yes" : "no"}`,
    );
    console.log(`confirmation token for these exact scripts: ${token}`);
    console.log("To run: pass --execute --confirm=<token>.");
    process.exit(0);
  }
  if (reason) {
    console.error(`Refusing: ${reason}`);
    process.exit(3);
  }
  const secrets = [owner.connection.pass];
  const sql = postgres({
    host: owner.connection.host,
    port: owner.connection.port,
    user: owner.connection.user,
    password: owner.connection.pass,
    database: owner.connection.database,
    ssl: "require",
    max: 1,
    prepare: false,
    fetch_types: false,
    onnotice: () => {},
  });
  const say = (l) => console.log(sanitize(l, secrets));
  try {
    const have = await sql.unsafe(
      "select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'bb_live_%'",
    );
    const names = new Set(have.map((r) => r.proname));
    if (names.size === EXPECTED_FUNCTIONS.length && EXPECTED_FUNCTIONS.every((f) => names.has(f))) {
      say("Already applied: all 14 functions exist. Nothing was changed.");
    } else if (names.size > 0) {
      say(
        `Refusing: ${names.size} of ${EXPECTED_FUNCTIONS.length} functions exist (a partial state). Inspect it, or run db/live/...down.sql first.`,
      );
      process.exit(4);
    } else {
      await sql.begin(async (tx) => {
        say("Applying the migration…");
        await tx.unsafe(up);
        const fns = await tx.unsafe(
          "select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'bb_live_%'",
        );
        if (fns.length !== EXPECTED_FUNCTIONS.length)
          throw new Error(`expected ${EXPECTED_FUNCTIONS.length} functions, found ${fns.length}`);
        const tabs = await tx.unsafe(
          "select table_name from information_schema.tables where table_schema = 'bb_live'",
        );
        const tn = new Set(tabs.map((t) => t.table_name));
        const missing = EXPECTED_TABLES.filter((t) => !tn.has(t));
        if (missing.length > 0) throw new Error(`missing tables: ${missing.join(", ")}`);
        const exposed = await tx.unsafe(
          `select p.proname, r.rolname from pg_proc p
             join pg_namespace n on n.oid = p.pronamespace
             cross join (select rolname from pg_roles where rolname in ('anon','authenticated')) r
            where n.nspname = 'public' and p.proname like 'bb_live_%'
              and has_function_privilege(r.rolname, p.oid, 'EXECUTE')`,
        );
        if (exposed.length > 0)
          throw new Error(
            `${exposed.length} function grants to anon or authenticated: rolled back`,
          );
        say(
          "Verified: 14 functions, 10 tables, anon and authenticated cannot execute any function.",
        );
      });
      say("APPLIED.");
    }
    await sql.end({ timeout: 5 });
    process.exit(0);
  } catch (e) {
    say(`Stopped, nothing left half-applied: ${String(e?.message ?? e).slice(0, 300)}`);
    await sql.end({ timeout: 5 }).catch(() => undefined);
    process.exit(2);
  }
}
