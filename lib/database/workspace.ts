import "server-only";
import { isTokenHash } from "@/lib/security/workspace-token";
import { mapDatabaseError } from "./errors";
import {
  createWorkspaceContext,
  serialize,
  withWorkspace,
  type SqlLike,
  type WorkspaceContext,
} from "./transaction";

export type ProvisionStatus =
  "CREATED" | "EXISTING" | "AT_CAPACITY" | "RATE_LIMITED" | "NO_TEMPLATE";
const STATUSES: ReadonlySet<string> = new Set([
  "CREATED",
  "EXISTING",
  "AT_CAPACITY",
  "RATE_LIMITED",
  "NO_TEMPLATE",
]);

/** Resolves a token hash to a validated context, or null for unknown, expired or malformed tokens. */
export async function resolveWorkspace(
  sql: SqlLike,
  tokenHash: string,
): Promise<WorkspaceContext | null> {
  if (!isTokenHash(tokenHash)) return null;
  try {
    const rows = await sql.begin(
      async (tx) => serialize(tx)`select bb.resolve_workspace(${tokenHash}) as id`,
    );
    const id = rows[0]?.id;
    return typeof id === "string" ? createWorkspaceContext(id) : null;
  } catch (error) {
    throw mapDatabaseError(error);
  }
}

/** Creates (or resumes) a workspace from the template through the approved provisioning function. */
export async function provisionWorkspace(
  sql: SqlLike,
  tokenHash: string,
): Promise<{ status: ProvisionStatus; context: WorkspaceContext | null }> {
  if (!isTokenHash(tokenHash)) throw new Error("malformed token hash");
  try {
    const rows = await sql.begin(
      async (tx) =>
        serialize(
          tx,
        )`select provision_status, provisioned_workspace_id from bb.create_workspace_from_template(${tokenHash})`,
    );
    const status = rows[0]?.provision_status;
    if (typeof status !== "string" || !STATUSES.has(status))
      throw new Error("unexpected provisioning result");
    const id = rows[0]?.provisioned_workspace_id;
    return {
      status: status as ProvisionStatus,
      context: typeof id === "string" ? createWorkspaceContext(id) : null,
    };
  } catch (error) {
    throw mapDatabaseError(error);
  }
}

/** Read-only counts for the proof of concept. Contains no names, emails or identifiers. */
export async function summarizeWorkspace(
  sql: SqlLike,
  ctx: WorkspaceContext,
): Promise<{ events: number; guests: number }> {
  try {
    return await withWorkspace(sql, ctx, async (q) => {
      const events = await q`select count(*)::int as n from bb.events`;
      const guests = await q`select count(*)::int as n from bb.guests`;
      return { events: Number(events[0]?.n ?? 0), guests: Number(guests[0]?.n ?? 0) };
    });
  } catch (error) {
    throw mapDatabaseError(error);
  }
}
