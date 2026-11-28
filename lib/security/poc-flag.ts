/** The proof-of-concept routes are disabled unless explicitly enabled. */
export function isPocEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.POC_ROUTES_ENABLED === "true";
}
