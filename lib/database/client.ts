import "server-only";
import postgres from "postgres";
import { appConnectionOptions, parseAppPoolerUrl } from "@/lib/security/pooler-url";
import { DatabaseUnavailableError } from "./errors";
import type { SqlLike, TagFn } from "./transaction";

/**
 * Connection settings for the Supabase shared pooler in transaction mode:
 * prepare:false (prepared statements are unsupported), max:1 (serverless), TLS required,
 * fetch_types:false (no extra catalog round trip on connect).
 */
export function clientOptions() {
  return {
    prepare: false,
    max: 1,
    ssl: "require" as const,
    idle_timeout: 20,
    connect_timeout: 10,
    fetch_types: false,
    // explicit, so PGCHANNELBINDING in the environment cannot weaken it
    channel_binding: "prefer" as const,
  };
}

let cached: { sql: SqlLike; end: () => Promise<void> } | undefined;

/** Lazily creates the single server-side client. Requires DATABASE_URL for the restricted bb_app role. */
export function getSql(): SqlLike {
  if (cached) return cached.sql;
  const url = process.env.DATABASE_URL;
  const target = parseAppPoolerUrl(url);
  if (!target.ok) throw new DatabaseUnavailableError(`database not configured: ${target.reason}`);
  const connection = appConnectionOptions(url);
  if (!connection)
    throw new DatabaseUnavailableError("database not configured: invalid connection");
  // Explicit options only: the raw string is never handed to the driver's own URL parser.
  const driver = postgres({ ...connection, ...clientOptions() });
  const sql: SqlLike = {
    begin: (fn) => driver.begin((tx) => fn(tx as unknown as TagFn)),
  };
  cached = { sql, end: () => driver.end({ timeout: 5 }) };
  return sql;
}

export async function closeSql(): Promise<void> {
  const current = cached;
  cached = undefined;
  await current?.end();
}
