import "server-only";
import { isUuid } from "@/lib/security/workspace-token";
import { ContextLeakError } from "./errors";

export type Row = Record<string, unknown>;
export type TagFn = (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Row[]>;

/** The only driver surface the data layer needs. Lets the logic be unit-tested without a database. */
export interface SqlLike {
  begin<T>(fn: (tx: TagFn) => Promise<T>): Promise<T>;
}

declare const contextBrand: unique symbol;

/** Proof that a workspace id came from a validated capability token. Only createWorkspaceContext makes one. */
export interface WorkspaceContext {
  readonly workspaceId: string;
  readonly [contextBrand]: true;
}

const issued = new WeakSet<object>();

export function createWorkspaceContext(workspaceId: string): WorkspaceContext {
  if (!isUuid(workspaceId)) throw new Error("invalid workspace id");
  const ctx = Object.freeze({ workspaceId }) as unknown as WorkspaceContext;
  issued.add(ctx);
  return ctx;
}

function assertContext(ctx: WorkspaceContext): void {
  if (!ctx || typeof ctx !== "object" || !issued.has(ctx)) {
    throw new Error("a validated WorkspaceContext is required");
  }
}

/**
 * Wraps a transaction-scoped query function so that at most ONE statement is in flight. This makes
 * driver-level pipelining impossible by construction (a documented risk with transaction poolers).
 */
export function serialize(tx: TagFn): TagFn {
  let tail: Promise<unknown> = Promise.resolve();
  return ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const run = tail.then(() => tx(strings, ...values));
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }) as TagFn;
}

/**
 * Runs `fn` inside one transaction with the workspace context set transaction-locally.
 * RLS keyed to this setting guards against accidental query mistakes ONLY: the application role can
 * set the value itself, so it is not protection against arbitrary SQL executed as that role.
 */
export async function withWorkspace<T>(
  sql: SqlLike,
  ctx: WorkspaceContext,
  fn: (q: TagFn) => Promise<T>,
): Promise<T> {
  assertContext(ctx);
  return sql.begin(async (tx) => {
    const q = serialize(tx);
    const probe =
      await q`select nullif(pg_catalog.current_setting('app.workspace_id', true), '') as leaked`;
    if (probe[0]?.leaked !== null && probe[0]?.leaked !== undefined) throw new ContextLeakError();
    await q`select pg_catalog.set_config('app.workspace_id', ${ctx.workspaceId}, true)`;
    return fn(q);
  });
}
