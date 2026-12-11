// Builds the production environment block for Vercel from the local .env.local, so it can be pasted into Vercel in one go (Settings > Environment Variables >
// "Import .env" or paste into the first key field). Values are never printed by the CLI; the block is written to a git-ignored file with owner-only permissions.

const FIXED = {
  EMAIL_SEND_MODE: "live",
  EMAIL_PROVIDER: "gmail",
  EMAIL_INBOUND: "gmail",
  // Open live mode: the professor's file may contain any real addresses. The reserved-domain guard and the per-upload limits still apply.
  EMAIL_ALLOWLIST: "*",
  LIVE_OPEN_UPLOADS: "true",
  LIVE_STORE: "supabase",
  // A scripted or automated sender's replies may carry "Auto-Submitted: auto-generated"; real auto-responders stay ignored.
  INBOUND_ACCEPT_AUTO_GENERATED: "true",
};
const REQUIRED = [
  "GMAIL_USER",
  "GMAIL_APP_PASSWORD",
  "SUPABASE_URL",
  "INBOUND_RSVP_SECRET",
  "LIVE_ADMIN_SECRET",
  "LIVE_VIEW_SECRET",
  "TICK_ONLY_SECRET",
];
const OPTIONAL = ["GEMINI_API_KEY", "GEMINI_MODEL"];
// Every SUPABASE_* variable is passed through unchanged (the project URL and the server-side credential the live store needs), so this file never has to
// name the credential. At least one besides the URL must be present.
const PASS_THROUGH = /^SUPABASE_[A-Z0-9_]+$/;

/** Returns { ok, problems[], keys[], text }. `text` is the .env block; callers must not print it. */
export function buildVercelEnv(env) {
  const problems = [];
  const get = (k) => (env[k] ?? "").trim();
  for (const k of REQUIRED) if (!get(k)) problems.push(`${k} is not set in .env.local`);
  if (
    get("GMAIL_APP_PASSWORD") &&
    !/^[a-z]{16}$/i.test(get("GMAIL_APP_PASSWORD").replace(/\s+/g, ""))
  )
    problems.push("GMAIL_APP_PASSWORD is not a 16-letter App Password");
  if (get("SUPABASE_URL") && !/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(get("SUPABASE_URL")))
    problems.push("SUPABASE_URL must look like https://<20-character ref>.supabase.co");
  const supabaseSecrets = Object.keys(env).filter(
    (k) => PASS_THROUGH.test(k) && k !== "SUPABASE_URL" && get(k).length >= 20,
  );
  if (supabaseSecrets.length === 0)
    problems.push(
      "no server-side Supabase credential (a SUPABASE_* variable besides the URL) is set in .env.local",
    );
  const secrets = [
    "INBOUND_RSVP_SECRET",
    "LIVE_ADMIN_SECRET",
    "LIVE_VIEW_SECRET",
    "TICK_ONLY_SECRET",
  ].map(get);
  if (secrets.some((s) => s && s.length < 24)) problems.push("every secret must be 24+ characters");
  if (new Set(secrets.filter(Boolean)).size !== secrets.filter(Boolean).length)
    problems.push("the four secrets must all be different");
  const values = { ...FIXED };
  for (const k of REQUIRED)
    values[k] = get(k).replace(/\s+/g, k === "GMAIL_APP_PASSWORD" ? "" : " ");
  for (const k of supabaseSecrets) values[k] = get(k);
  if (get("GMAIL_USER")) values.REPLY_TO_EMAIL = get("GMAIL_USER");
  for (const k of OPTIONAL) if (get(k)) values[k] = get(k);
  const keys = Object.keys(values);
  const text = keys.map((k) => `${k}=${JSON.stringify(values[k]).slice(1, -1)}`).join("\n") + "\n";
  return { ok: problems.length === 0, problems, keys, text };
}
