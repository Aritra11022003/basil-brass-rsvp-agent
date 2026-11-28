/**
 * Parses and validates a Supabase pooler connection string for the RESTRICTED application role.
 * Never returns, logs or echoes the password in a result's `reason`.
 *
 * The string is matched against ONE strict pattern instead of being parsed with `URL`: the postgres driver has
 * its own URL parser, and differences between the two (query-string `host`/`port` overrides, comma-separated
 * hosts) would let a string pass validation yet connect elsewhere. The driver is therefore also given explicit
 * options from appConnectionOptions, never the raw string.
 */
export type PoolerTarget =
  | { ok: true; projectRef: string; host: string; port: number; mode: "transaction" | "session" }
  | { ok: false; reason: string };

const REF_RE = /^[a-z0-9]{20}$/;
const STRICT_URL =
  /^postgres(?:ql)?:\/\/([^:@/?#]+):([^@/?#]+)@([a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)*\.pooler\.supabase\.com)(?::(\d{1,5}))?\/(postgres)(?:\?sslmode=(require))?$/;

function decode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

interface Parts {
  user: string;
  pass: string;
  host: string;
  port: number;
  database: string;
  projectRef: string;
}

function parseParts(urlString: string | undefined): Parts | { error: string } {
  if (!urlString) return { error: "no connection string configured" };
  const m = STRICT_URL.exec(urlString);
  if (!m) {
    return {
      error:
        "connection string must be postgresql://bb_app.<ref>:<password>@<host>.pooler.supabase.com[:port]/<database> with no query string other than sslmode=require (TLS is encrypted but the server certificate is not verified)",
    };
  }
  const user = decode(m[1]);
  const pass = decode(m[2]);
  if (user === null || pass === null) return { error: "connection string is not valid" };
  const ref = /^bb_app\.([a-z0-9]{20})$/.exec(user);
  if (!ref || !REF_RE.test(ref[1]))
    return { error: "username must be the restricted role bb_app.<project-ref>" };
  if (!pass) return { error: "connection string has no password" };
  const port = m[4] ? Number(m[4]) : 5432;
  if (port !== 6543 && port !== 5432)
    return { error: "port must be 6543 (transaction) or 5432 (session)" };
  return { user, pass, host: m[3], port, database: m[5], projectRef: ref[1] };
}

export function parseAppPoolerUrl(urlString: string | undefined): PoolerTarget {
  const parts = parseParts(urlString);
  if ("error" in parts) return { ok: false, reason: parts.error };
  return {
    ok: true,
    projectRef: parts.projectRef,
    host: parts.host,
    port: parts.port,
    mode: parts.port === 6543 ? "transaction" : "session",
  };
}

/** Explicit driver options derived from a validated string. Returns null when validation fails. */
export function appConnectionOptions(urlString: string | undefined) {
  const parts = parseParts(urlString);
  if ("error" in parts) return null;
  return {
    host: parts.host,
    port: parts.port,
    user: parts.user,
    pass: parts.pass,
    database: parts.database,
  };
}
