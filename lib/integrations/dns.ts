import "server-only";
import { Resolver } from "node:dns/promises";
import type { TxtResolver } from "./readiness";

/** Public DNS TXT lookup with a short timeout. Used only by the readiness report, and only when asked. It never contacts a mail server. */
export const txtResolver: TxtResolver = async (name) => {
  const r = new Resolver({ timeout: 3000, tries: 1 });
  const rows = await r.resolveTxt(name);
  return rows.map((parts) => parts.join(""));
};
