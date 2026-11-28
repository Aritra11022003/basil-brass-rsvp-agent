import "server-only";

export class DatabaseUnavailableError extends Error {
  constructor(message = "database unavailable") {
    super(message);
    this.name = "DatabaseUnavailableError";
  }
}

export class ProvisioningBusyError extends Error {
  constructor() {
    super("provisioning is busy, retry shortly");
    this.name = "ProvisioningBusyError";
  }
}

export class ContextLeakError extends Error {
  constructor() {
    super(
      "workspace context was already set at transaction start (possible pooled-connection leak)",
    );
    this.name = "ContextLeakError";
  }
}

const UNAVAILABLE_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "ETIMEDOUT",
  "CONNECT_TIMEOUT",
  "CONNECTION_CLOSED",
  "CONNECTION_ENDED",
  "57P01",
  "57P02",
  "57P03",
  "08000",
  "08003",
  "08006",
  "53300",
]);

/** Maps driver errors to typed errors. Never includes connection details in the message. */
export function mapDatabaseError(error: unknown): Error {
  if (error instanceof ContextLeakError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "55P03") return new ProvisioningBusyError();
  if (typeof code === "string" && UNAVAILABLE_CODES.has(code))
    return new DatabaseUnavailableError();
  return error instanceof Error ? error : new Error("database error");
}
