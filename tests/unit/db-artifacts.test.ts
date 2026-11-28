import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEMO_EVENTS } from "@/lib/demo/data";
import { generateAll } from "../../scripts/db/lib/generate-all.mjs";
import {
  executeStringsWithMultipleStatements,
  lexCheck,
} from "../../scripts/db/lib/migration-builder.mjs";

const root = path.resolve(import.meta.dirname, "..", "..");
const { outputs, problems, migrationCount } = generateAll({ root, demoEvents: DEMO_EVENTS });
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const stripComments = (s: string) =>
  s
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");

/** Code only: comments removed and single-quoted literals masked, so prose in messages cannot match. */
const codeOnly = (s: string) => stripComments(s).replace(/'(?:[^']|'')*'/g, "''");

describe("committed migrations", () => {
  it("pass the migration lint and form an unbroken predecessor chain", () => {
    expect(problems).toEqual([]);
    expect(migrationCount).toBe(5);
  });

  it("generate artifacts that are identical to what is committed (no drift)", () => {
    for (const [rel, content] of outputs) {
      const abs = path.join(root, rel);
      expect(existsSync(abs), `${rel} is missing, run npm run db:build`).toBe(true);
      expect(readFileSync(abs, "utf8"), `${rel} is out of date, run npm run db:build`).toBe(
        content,
      );
    }
  });

  it("leave no stray files in supabase/apply, supabase/probes or db/migrations", () => {
    const expected = (dir: string) =>
      [...outputs.keys()]
        .filter((k) => k.startsWith(`${dir}/`))
        .map((k) => path.basename(k))
        .sort();
    expect(readdirSync(path.join(root, "supabase/apply")).sort()).toEqual(
      expected("supabase/apply"),
    );
    expect(readdirSync(path.join(root, "supabase/probes")).sort()).toEqual(
      expected("supabase/probes"),
    );
    const migrations = readdirSync(path.join(root, "db/migrations")).filter(
      (f) => f !== ".gitkeep",
    );
    expect(migrations).toHaveLength(migrationCount);
  });

  it("record a CHECKSUMS entry that matches every generated file", () => {
    const sums = outputs.get("supabase/apply/CHECKSUMS.txt") ?? "";
    for (const [rel, content] of outputs) {
      if (rel.endsWith("CHECKSUMS.txt")) continue;
      expect(sums).toContain(`${sha(content)}  ${rel}`);
    }
  });
});

describe("generated SQL artifacts", () => {
  const sqlOutputs = [...outputs].filter(([rel]) => rel.endsWith(".sql"));

  it("are each exactly one top-level statement with balanced quoting", () => {
    for (const [rel, content] of sqlOutputs) {
      const lex = lexCheck(content);
      expect(lex.ok, `${rel}: ${lex.message}`).toBe(true);
      expect(lex.topLevelStatements, rel).toBe(1);
    }
  });

  it("hold exactly one statement in every EXECUTE string", () => {
    for (const [rel, content] of sqlOutputs) {
      expect(executeStringsWithMultipleStatements(content), rel).toEqual([]);
    }
  });

  it("create roles only in the bootstrap artifacts and never alter, drop or set passwords", () => {
    for (const [rel, content] of sqlOutputs) {
      const code = codeOnly(content);
      expect(code, rel).not.toMatch(/\b(alter|drop)\s+(role|user)\b/i);
      expect(code, rel).not.toMatch(/\bpassword\b/i);
      const creates = (code.match(/\bcreate\s+role\b/gi) ?? []).length;
      expect(creates, rel).toBe(rel.includes("bootstrap-roles") ? 1 : 0);
    }
  });

  it("use only SET LOCAL at statement level", () => {
    for (const [rel, content] of sqlOutputs) {
      const bad = [...content.matchAll(/\$bb_c\d+\$\n\s+set\s+(\w+)/g)].filter(
        (m) => m[1] !== "local",
      );
      expect(bad, rel).toEqual([]);
    }
  });

  it("every apply artifact refuses to run twice", () => {
    for (const [rel, content] of sqlOutputs.filter(
      ([r]) => r.endsWith(".apply.sql") && !r.includes("bootstrap"),
    )) {
      expect(content, rel).toMatch(/BB_GUARD/);
      expect(content, rel).toMatch(/\[ledger\]/);
    }
  });

  it("contain no non-transactional command", () => {
    for (const [rel, content] of sqlOutputs) {
      const code = codeOnly(content);
      expect(code, rel).not.toMatch(
        /\b(vacuum|create\s+database|create\s+tablespace|alter\s+system)\b/i,
      );
      expect(code, rel).not.toMatch(/\bconcurrently\b/i);
    }
  });
});

describe("owner probes", () => {
  const constraints = outputs.get("supabase/probes/constraints.probe.sql") ?? "";
  const template = outputs.get("supabase/probes/template.probe.sql") ?? "";

  it.each([
    ["constraints", constraints],
    ["template", template],
  ])("%s probe always ends in a RAISE EXCEPTION so nothing persists", (_name, text) => {
    expect(text).toMatch(/raise exception 'BB_PROBE_RESULT[^\n]*\nend\n\$bb_probe\$;\n$/);
    expect(codeOnly(text)).not.toMatch(/\b(commit|rollback)\b/i);
  });

  it("the constraints probe covers the source-validated rules, including values that must be accepted", () => {
    for (const id of [
      "ev_capacity_zero",
      "ev_window_zero",
      "ev_window_1440_ok",
      "ev_gap_ge_window_ok",
      "ev_duplicate_code",
      "gu_duplicate_id_same_event",
      "gu_same_id_other_event_ok",
      "gu_duplicate_email_same_event_ok",
      "gu_padded_mixed_case_email_ok",
      "gu_plus_ones_negative",
      "gu_plus_ones_null_ok",
      "gu_plus_ones_large_ok",
      "gu_vip_null",
      "gu_status_null",
      "gu_wrong_workspace_for_event",
      "ws_template_shape",
      "audit_unregistered_action",
      "cascade_and_audit_retention",
    ]) {
      expect(constraints, id).toContain(`case ${id}`);
    }
  });

  it("the template probe covers update, delete and insert protection, clone fidelity and purge", () => {
    for (const id of [
      "tpl_update_event_blocked",
      "tpl_delete_event_blocked",
      "tpl_insert_event_blocked",
      "clone_matches_template_and_leaves_it_untouched",
      "purge_removes_only_expired",
    ]) {
      expect(template, id).toContain(`case ${id}`);
    }
  });
});

describe("supabase/audit/catalog-audit.sql", () => {
  const audit = readFileSync(path.join(root, "supabase/audit/catalog-audit.sql"), "utf8");
  const code = codeOnly(audit);

  it("is a single read-only SELECT", () => {
    const lex = lexCheck(audit);
    expect(lex.ok).toBe(true);
    expect(lex.topLevelStatements).toBe(1);
    expect(code.trim().toLowerCase().startsWith("select")).toBe(true);
    expect(code).not.toMatch(
      /\b(insert|update|delete|drop|create|alter|grant|revoke|truncate|copy|call|execute|do|set|vacuum|commit|begin|rollback)\b/i,
    );
  });

  it("has unique, ordered check ids covering the security guarantees", () => {
    const ids = [...audit.matchAll(/select '([AI]\d{2}_[a-z0-9_]+)'/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const prefix of [
      "A01",
      "A02",
      "A03",
      "A04",
      "A05",
      "A06",
      "A07",
      "A08",
      "A09",
      "A10",
      "A11",
      "A12",
      "A13",
    ]) {
      expect(
        ids.some((i) => i.startsWith(prefix)),
        prefix,
      ).toBe(true);
    }
  });
});

describe("provisioning functions fail closed without configuration", () => {
  it("both functions raise BB_CONFIG_MISSING when the config row is absent", () => {
    const sql = readFileSync(
      path.join(root, "db/migrations/20261128000500_bb_provisioning.sql"),
      "utf8",
    );
    expect(sql.match(/BB_CONFIG_MISSING/g)?.length).toBe(2);
    expect(sql).toMatch(
      /from bb\.provisioning_config c where c\.singleton for update;\n {2}if not found then/,
    );
    expect(sql).toMatch(
      /from bb\.provisioning_config c where c\.singleton;\n {2}if not found then/,
    );
  });
});
