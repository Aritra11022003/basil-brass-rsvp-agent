import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..", "..");
const SELF = path.join("tests", "unit", "db-security-static.test.ts");

function walk(dir: string, exts: string[], out: string[] = []): string[] {
  for (const name of readdirSync(path.join(root, dir))) {
    const rel = path.join(dir, name);
    if (statSync(path.join(root, rel)).isDirectory()) walk(rel, exts, out);
    else if (exts.some((e) => name.endsWith(e))) out.push(rel);
  }
  return out;
}

const codeFiles = ["lib", "app", "components", "scripts", "tests"]
  .flatMap((d) => walk(d, [".ts", ".tsx", ".mjs"]))
  .filter((f) => f !== SELF);
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");
const pkg = JSON.parse(read("package.json")) as {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};

describe("service-role and Data API prohibition", () => {
  it("never references the service-role key outside the untouched M0 env schema", () => {
    const offenders = codeFiles.filter(
      (f) =>
        f !== path.join("lib", "config", "env.ts") && /SUPABASE_SERVICE_ROLE_KEY/.test(read(f)),
    );
    expect(offenders).toEqual([]);
  });

  it("never imports a Supabase client library or calls the REST/Data API", () => {
    const offenders = codeFiles.filter((f) =>
      /@supabase\/|supabase-js|\/rest\/v1|\/graphql\/v1/.test(read(f)),
    );
    expect(offenders).toEqual([]);
    expect(
      Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((d) =>
        d.includes("supabase"),
      ),
    ).toEqual([]);
  });

  it("never exposes database or secret names through NEXT_PUBLIC_ variables", () => {
    const offenders = codeFiles.filter((f) =>
      /NEXT_PUBLIC_[A-Z_]*(DATABASE|SECRET|SERVICE|PASSWORD|KEY|TOKEN)/.test(read(f)),
    );
    expect(offenders).toEqual([]);
  });
});

describe("server-only database layer", () => {
  const dbFiles = walk("lib/database", [".ts"]);

  it("marks every module under lib/database as server-only", () => {
    expect(dbFiles.length).toBeGreaterThan(3);
    for (const f of dbFiles) expect(read(f), f).toMatch(/^import "server-only";/m);
  });

  it("is never imported by components or by any client module", () => {
    const clientish = codeFiles.filter(
      (f) => f.startsWith("components") || /^["']use client["']/m.test(read(f)),
    );
    const offenders = clientish.filter((f) => /@\/lib\/database|lib\/database\//.test(read(f)));
    expect(offenders).toEqual([]);
  });

  it("reads DATABASE_URL in exactly one place", () => {
    const readers = codeFiles.filter(
      (f) =>
        (f.startsWith("lib") || f.startsWith("app")) && /process\.env\.DATABASE_URL/.test(read(f)),
    );
    expect(readers).toEqual([path.join("lib", "database", "client.ts")]);
  });
});

describe("SQL safety in application code", () => {
  it("never builds SQL through the driver's unsafe escape hatch in lib or app", () => {
    const offenders = codeFiles.filter(
      (f) => (f.startsWith("lib") || f.startsWith("app")) && /\.unsafe\s*\(/.test(read(f)),
    );
    expect(offenders).toEqual([]);
  });

  it("never sets the workspace context at session scope", () => {
    const files = [
      ...codeFiles.filter((f) => f.startsWith("lib") || f.startsWith("app")),
      ...walk("supabase", [".sql"]),
    ];
    for (const f of files) {
      const text = read(f);
      expect(text, f).not.toMatch(/set_config\([^)]*,\s*false\s*\)/i);
      expect(text, f).not.toMatch(/\bset\s+(?!local\b)app\.workspace_id/i);
    }
  });

  it("keeps the connection settings the pooler requires", async () => {
    const { clientOptions } = await import("@/lib/database/client");
    expect(clientOptions()).toMatchObject({
      prepare: false,
      max: 1,
      ssl: "require",
      fetch_types: false,
    });
  });
});

describe("proof-of-concept route", () => {
  const route = read("app/api/v1/poc/workspace/route.ts");

  it("checks the disabled-by-default flag before doing anything in both handlers", () => {
    expect(
      (route.match(/if \(!isPocEnabled\(\)\) return disabled\(requestId\);/g) ?? []).length,
    ).toBe(2);
  });

  it("exposes only POST and GET and no CRUD surface", () => {
    expect([...route.matchAll(/export async function (\w+)/g)].map((m) => m[1]).sort()).toEqual([
      "GET",
      "POST",
    ]);
  });

  it("returns no names, emails or raw identifiers", () => {
    expect(route).not.toMatch(/\.email|\.name|workspaceId[,\s]*\}/);
    expect(route).toMatch(/workspaceRef\(/);
  });
});

describe("dependency posture", () => {
  it("keeps the postgres driver pinned and provisional (dev dependency until the smoke test passes)", () => {
    expect(pkg.devDependencies.postgres).toBe("4.1.1");
    expect(pkg.dependencies.postgres).toBeUndefined();
  });
});
