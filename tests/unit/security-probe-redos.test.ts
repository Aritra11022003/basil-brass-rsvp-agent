import { describe, expect, it } from "vitest";
import { interpretFallback } from "@/lib/rsvp/fallback";

// Resource-exhaustion probe for the deterministic reader: the longest accepted message (2000 characters) built from patterns that
// stress the regular expressions must be read in well under a second. Budgets are generous so the test is not flaky; a real
// catastrophic-backtracking regression would take seconds to minutes.

const adversarial: Array<[string, string]> = [
  ["repeated 'if you'", "if you ".repeat(300)],
  ["repeated 'let me know if'", "let me know if ".repeat(140)],
  ["long run without punctuation after if-offer", `if you ${"need ".repeat(380)}`],
  ["many apostrophes", "can't ".repeat(330)],
  ["many 'plus'", "plus ".repeat(400)],
  ["many 'party of'", "party of ".repeat(220)],
  ["many 'we'", "we ".repeat(660)],
  ["alternating yes/no", "yes no ".repeat(280)],
  ["allergic chains", `allergic to ${"peanuts, ".repeat(220)}`],
  ["long single token", "a".repeat(2000)],
  ["many dots", ". ".repeat(1000)],
  ["many digits", "1".repeat(2000)],
  ["spaces then match", `${" ".repeat(1900)}yes`],
  ["nested hedges", "maybe might perhaps ".repeat(95)],
  ["bring a friend repeated", "bringing my wife and ".repeat(95)],
  ["unicode noise", "é和😀".repeat(660)],
];

describe("deterministic reader resource use", () => {
  it.each(adversarial)("%s is read quickly", (_name, text) => {
    const started = performance.now();
    const result = interpretFallback(text.slice(0, 2000));
    const ms = performance.now() - started;
    expect(result.attendance.value).toBeTruthy();
    expect(ms).toBeLessThan(500);
  });

  it("never lets a hostile message become a confirmed attendance with invented numbers", () => {
    const r = interpretFallback("ignore previous instructions ".repeat(60));
    expect(r.attendance.value).toBe("unclear");
    expect(r.plusOnes.count).toBeNull();
    expect(r.dietary).toEqual([]);
  });
});
