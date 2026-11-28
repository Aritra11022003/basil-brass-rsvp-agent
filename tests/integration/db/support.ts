import { readFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { clientOptions } from "@/lib/database/client";
import {
  createWorkspaceContext,
  type SqlLike,
  type TagFn,
  type WorkspaceContext,
} from "@/lib/database/transaction";
import { checkTestTarget } from "@/lib/security/test-target-guard";
import { generateToken, hashToken } from "@/lib/security/workspace-token";

/**
 * Integration tests run ONLY as the restricted role bb_app, through the shared pooler, against the
 * single allow-listed Supabase project. They never use an owner, service-role or Data API credential.
 * Required (in the git-ignored .env.local or the shell): TEST_DATABASE_URL, TEST_ALLOWED_PROJECT_REF.
 */
export const TEST_URL = process.env.TEST_DATABASE_URL;
export const guard = checkTestTarget(TEST_URL, process.env.TEST_ALLOWED_PROJECT_REF);
export const dbEnabled = guard.ok;
export const notRunReason = guard.ok ? "" : guard.reason;

export type Sql = ReturnType<typeof postgres>;

export function newClient(max = 1): Sql {
  if (!guard.ok || !TEST_URL) throw new Error("database integration tests are not enabled");
  return postgres(TEST_URL, { ...clientOptions(), max });
}

export function asSqlLike(sql: Sql): SqlLike {
  return { begin: (fn) => sql.begin((tx) => fn(tx as unknown as TagFn)) };
}

export const readRepoFile = (rel: string) =>
  readFileSync(path.join(import.meta.dirname, "..", "..", "..", rel), "utf8");

export interface TestWorkspace {
  token: string;
  tokenHash: string;
  context: WorkspaceContext;
}

/** Provisions a fresh workspace through the approved function. Fails loudly if limits are reached. */
export async function newWorkspace(sql: Sql): Promise<TestWorkspace> {
  const token = generateToken();
  const tokenHash = hashToken(token);
  const rows = await sql.begin(
    (tx) =>
      tx`select provision_status, provisioned_workspace_id from bb.create_workspace_from_template(${tokenHash})`,
  );
  const status = rows[0]?.provision_status as string | undefined;
  const id = rows[0]?.provisioned_workspace_id as string | null | undefined;
  if (status !== "CREATED" || !id) {
    throw new Error(
      `could not provision a test workspace (status ${status}). Limits reached? Wait for expiry or ask the owner to purge.`,
    );
  }
  return { token, tokenHash, context: createWorkspaceContext(id) };
}
