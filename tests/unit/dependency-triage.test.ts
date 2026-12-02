import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Evidence for the npm audit triage (GHSA-w5hq-g745-h8pq: uuid v3/v5/v6 missing buffer bounds check when a `buf` argument is supplied).
// exceljs is the only package that depends on a vulnerable uuid. This test reads exceljs's own source and checks that it only ever uses
// uuid v4 and never passes a buffer, so the vulnerable code path is not reached. It is evidence about the installed version, not a
// substitute for upgrading when a patched exceljs is released: if exceljs changes how it uses uuid, this test fails and the triage
// must be redone.

const root = path.resolve(import.meta.dirname, "..", "..", "node_modules", "exceljs", "lib");

function* files(dir: string): Generator<string> {
  for (const n of readdirSync(dir)) {
    const f = path.join(dir, n);
    if (statSync(f).isDirectory()) yield* files(f);
    else if (f.endsWith(".js")) yield f;
  }
}

describe.skipIf(!existsSync(root))("uuid usage inside exceljs", () => {
  const sources = existsSync(root)
    ? [...files(root)].map((f) => [f, readFileSync(f, "utf8")] as const)
    : [];
  const users = sources.filter(([, s]) => /require\(['"]uuid['"]\)/.test(s));

  it("is imported in a small number of files", () => {
    expect(users.length).toBeGreaterThan(0);
    expect(users.length).toBeLessThan(5);
  });
  it("only ever imports the v4 generator", () => {
    for (const [f, s] of users) {
      const imports = [...s.matchAll(/const\s*\{([^}]*)\}\s*=\s*require\(['"]uuid['"]\)/g)].map(
        (m) => m[1],
      );
      expect(imports.length, f).toBeGreaterThan(0);
      for (const i of imports) expect(i.replace(/\s/g, ""), f).toMatch(/^v4(:\w+)?$/);
    }
  });
  it("never passes a buffer or offset to the generator", () => {
    for (const [f, s] of users) {
      const calls = [...s.matchAll(/uuidv4\(([^)]*)\)/g)].map((m) => m[1].trim());
      expect(calls.length, f).toBeGreaterThan(0);
      for (const c of calls) expect(c, f).toBe("");
    }
  });
  it("does not reach the vulnerable v1/v3/v5/v6 generators", () => {
    for (const [f, s] of users)
      expect(s, f).not.toMatch(/uuid\/v[1356]|\bv[1356]\b.*require\(['"]uuid/);
  });
});

describe("the uuid advisory is remediated by the pinned override", () => {
  it("the uuid that exceljs resolves is 11.1.1 or newer (GHSA-w5hq-g745-h8pq is fixed in 11.1.1)", () => {
    const pkgPath = path.resolve(
      import.meta.dirname,
      "..",
      "..",
      "node_modules",
      "uuid",
      "package.json",
    );
    const version = (JSON.parse(readFileSync(pkgPath, "utf8")) as { version: string }).version;
    const [major, minor, patch] = version.split(".").map(Number);
    expect(major > 11 || (major === 11 && (minor > 1 || (minor === 1 && patch >= 1)))).toBe(true);
  });
  it("package.json keeps the override so a fresh install cannot bring back the vulnerable version", () => {
    const pkg = JSON.parse(
      readFileSync(path.resolve(import.meta.dirname, "..", "..", "package.json"), "utf8"),
    ) as { overrides?: Record<string, string> };
    expect(pkg.overrides?.uuid).toMatch(/\^?11\./);
  });
});
