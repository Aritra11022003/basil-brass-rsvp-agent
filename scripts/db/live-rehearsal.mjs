// Rehearsal of db/live/20261201000100_bb_live_integration.sql on a DISPOSABLE Supabase project. GATED, like scripts/db/apply.mjs: nothing connects unless
//   --execute is passed together with --confirm=<token>   (printed by the dry run; bound to the exact up and down scripts; the environment cannot approve)
//   BB_OWNER_DATABASE_URL    owner role through the SESSION pooler, port 5432, postgresql://postgres.<ref>:<password>@<host>.pooler.supabase.com:5432/postgres
//   BB_ALLOWED_PROJECT_REF   the 20-character reference of the DISPOSABLE project
// It refuses if that reference is the one in SUPABASE_URL (the application's own project) or if NODE_ENV/VERCEL_ENV is production.
// Without --execute it prints the plan and connects to nothing. It never prints a password or connection string. It sends no email.
//
// Usage: node --env-file=.env.local scripts/db/live-rehearsal.mjs [--execute --confirm=<token>] [--reset] [--final=rolled-back]
//   --reset              roll back a previous attempt first (refused while any live event is active)
//   --final=rolled-back  leave the project clean instead of with the migration applied

import path from "node:path";
import postgres from "postgres";
import { sanitize, validateOwnerUrl } from "./lib/apply-plan.mjs";
import { confirmationToken, loadLiveSql, runRehearsal } from "./lib/live-rehearsal.mjs";

const root = path.resolve(import.meta.dirname, "..", "..");
const args = process.argv.slice(2);
const execute = args.includes("--execute");
const reset = args.includes("--reset");
const finalState = args.includes("--final=rolled-back") ? "rolled-back" : "applied";
const confirm = args.find((a) => a.startsWith("--confirm="))?.slice("--confirm=".length);
const { up, down } = loadLiveSql(root);
const token = confirmationToken(up, down);
const owner = validateOwnerUrl(
  process.env.BB_OWNER_DATABASE_URL,
  process.env.BB_ALLOWED_PROJECT_REF,
);
const appRef = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(process.env.SUPABASE_URL ?? "")?.[1];

/** The refusals, in one place so they are unit-tested. Returns a reason, or null when a run may proceed. */
export function refusal({ execute, confirm, token, owner, appRef, allowedRef, env }) {
  if (!execute) return null;
  if (env.NODE_ENV === "production" || env.VERCEL_ENV === "production")
    return "this is a production environment";
  if (!confirm || confirm !== token)
    return "--confirm=<token> is missing or does not match these scripts (run without --execute to see the token)";
  if (!owner.ok) return `owner connection is not valid: ${owner.reason}`;
  if (appRef && appRef === allowedRef)
    return "BB_ALLOWED_PROJECT_REF is the project in SUPABASE_URL (the application's own project). Rehearse on a disposable project, never on that one";
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const reason = refusal({
    execute,
    confirm,
    token,
    owner,
    appRef,
    allowedRef: process.env.BB_ALLOWED_PROJECT_REF,
    env: process.env,
  });
  if (!execute) {
    console.log("DRY RUN: nothing is connected to or changed.");
    console.log(
      "steps: preflight, apply, verify objects and privileges, run as anon/authenticated/service_role, exercise every function, race with 8 parallel connections, refuse and perform rollback, re-apply",
    );
    console.log(
      `owner connection configured and valid: ${owner.ok ? "yes" : `no (${owner.reason})`}`,
    );
    console.log(
      `application project in SUPABASE_URL: ${appRef ? "set (the rehearsal refuses to use it)" : "not set"}`,
    );
    console.log(`confirmation token for these exact scripts: ${token}`);
    console.log(
      "To run: pass --execute --confirm=<token>. The token is your per-run approval; change either script and it changes.",
    );
    process.exit(0);
  }
  if (reason) {
    console.error(`Refusing: ${reason}`);
    process.exit(3);
  }
  const secrets = [owner.connection.pass];
  const connect = async () => {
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
    return {
      query: async (text, params = []) => [...(await sql.unsafe(text, params))],
      exec: async (text) => void (await sql.unsafe(text)),
      transaction: (fn) =>
        sql.begin(async (tx) =>
          fn({ query: async (text, params = []) => [...(await tx.unsafe(text, params))] }),
        ),
      close: () => sql.end({ timeout: 5 }),
    };
  };
  try {
    const out = await runRehearsal({
      connect,
      up,
      down,
      reset,
      finalState,
      log: (l) => console.log(sanitize(l, secrets)),
    });
    console.log(out.ok ? "\nREHEARSAL PASSED" : "\nREHEARSAL FAILED");
    process.exit(out.ok ? 0 : 1);
  } catch (e) {
    console.error(`Rehearsal stopped: ${sanitize(String(e?.message ?? e), secrets)}`);
    process.exit(2);
  }
}
