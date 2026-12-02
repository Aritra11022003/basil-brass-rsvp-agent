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

// EXCEPTION, approved for the live Resend / inbound-RSVP integration (docs/integrations/RESEND-AND-INBOUND-RSVP.md section 7): live events are stored in
// Supabase through the service-role key and supabase-js, server side only. The exception is the exact list of files that need it. (The approved list
// also named supabase-store.ts and the PGlite integration test; neither touches the key or the library, so they were removed from it, and the adapter
// is asserted below to stay free of both.) Every other file in the repository is still scanned.
const LIVE_STORE_FILES = [
  path.join("lib", "integrations", "runtime.ts"),
  path.join("tests", "unit", "supabase-store.test.ts"),
];
const ALLOWED_SUPABASE_PACKAGES = ["@supabase/supabase-js"];

describe("service-role and Data API prohibition", () => {
  it("never references the service-role key outside the untouched M0 env schema and the live store files", () => {
    const offenders = codeFiles.filter(
      (f) =>
        f !== path.join("lib", "config", "env.ts") &&
        !LIVE_STORE_FILES.includes(f) &&
        /SUPABASE_SERVICE_ROLE_KEY/.test(read(f)),
    );
    expect(offenders).toEqual([]);
  });

  it("never imports a Supabase client library or calls the REST/Data API outside the live store files", () => {
    const offenders = codeFiles.filter(
      (f) =>
        !LIVE_STORE_FILES.includes(f) &&
        /@supabase\/|supabase-js|\/rest\/v1|\/graphql\/v1/.test(read(f)),
    );
    expect(offenders).toEqual([]);
    expect(
      Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter(
        (d) => d.includes("supabase") && !ALLOWED_SUPABASE_PACKAGES.includes(d),
      ),
    ).toEqual([]);
  });

  it("the exception cannot grow unnoticed: it is exactly two files and one package", () => {
    expect(LIVE_STORE_FILES).toEqual([
      path.join("lib", "integrations", "runtime.ts"),
      path.join("tests", "unit", "supabase-store.test.ts"),
    ]);
    expect(ALLOWED_SUPABASE_PACKAGES).toEqual(["@supabase/supabase-js"]);
    // and each exempted file really needs it (an unused exemption would be a free pass for a later edit)
    for (const f of LIVE_STORE_FILES)
      expect(/SUPABASE_SERVICE_ROLE_KEY|@supabase\//.test(read(f)), f).toBe(true);
  });

  it("the live store exception is narrow: the key and the library are used only by one server-only module, and the key is never exposed to the browser", () => {
    const runtime = read(path.join("lib", "integrations", "runtime.ts"));
    expect(runtime).toMatch(/^import "server-only";/m);
    // the adapter never imports the library or reads the environment: it receives an injected client
    const store = read(path.join("lib", "integrations", "supabase-store.ts"));
    expect(store).not.toMatch(/@supabase\/|supabase-js|process\.env|SUPABASE_SERVICE_ROLE_KEY/);
    // nothing in a component or a client module may import the live integration
    const clientish = codeFiles.filter(
      (f) => f.startsWith("components") || /^["']use client["']/m.test(read(f)),
    );
    expect(clientish.filter((f) => /lib\/integrations|supabase/i.test(read(f)))).toEqual([]);
    // only the key's own variable name appears, and never behind NEXT_PUBLIC_
    expect(codeFiles.filter((f) => /NEXT_PUBLIC_SUPABASE/.test(read(f)))).toEqual([]);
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
