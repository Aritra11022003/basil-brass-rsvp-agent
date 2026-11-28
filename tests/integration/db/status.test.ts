import { describe, it } from "vitest";
import { dbEnabled, notRunReason } from "./support";

// Skipped tests are NOT passed tests. When no authorised connection exists this file makes the
// suite say so explicitly instead of looking green.
describe.skipIf(dbEnabled)("database integration suite: NOT RUN", () => {
  it.todo(`NOT RUN - ${notRunReason}`);
});
