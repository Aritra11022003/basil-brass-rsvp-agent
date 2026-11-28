import { parseAppPoolerUrl } from "./pooler-url";

/**
 * Fail-closed guard for the automated database tests. Tests may only ever run as the restricted
 * role bb_app, through the shared pooler, against the single allow-listed project.
 */
export type TestTarget =
  { ok: true; projectRef: string; mode: "transaction" | "session" } | { ok: false; reason: string };

export function checkTestTarget(
  testUrl: string | undefined,
  allowedProjectRef: string | undefined,
): TestTarget {
  if (!allowedProjectRef || !/^[a-z0-9]{20}$/.test(allowedProjectRef)) {
    return {
      ok: false,
      reason: "TEST_ALLOWED_PROJECT_REF must be set to the 20-character project reference",
    };
  }
  const parsed = parseAppPoolerUrl(testUrl);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  if (parsed.projectRef !== allowedProjectRef) {
    return {
      ok: false,
      reason: "connection string targets a project that is not the allow-listed test project",
    };
  }
  return { ok: true, projectRef: parsed.projectRef, mode: parsed.mode };
}
