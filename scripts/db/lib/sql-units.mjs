// Splits a generated artifact into the units a PostgreSQL parser must validate SEPARATELY. A DO statement's body is just a
// string literal to the outer grammar, so parsing the artifact alone proves almost nothing. Three levels exist:
//   1. outer: the single DO statement (grammar of DO only; the body is opaque text)
//   2. block: the PL/pgSQL block inside the DO (needs a PL/pgSQL parser, see wrapAsFunction)
//   3. inner: every EXECUTE string (each is one ordinary SQL statement) and every $fn$ function body (plpgsql or sql)
// Pure text processing: it parses nothing itself and executes nothing.

const OUTER_TAG = /^\s*do\s+(\$bb_[a-z]+\$)/im;
const INNER_TAG = /\$(bb_c\d+|bb_lock|bb_ledger)\$([\s\S]*?)\$\1\$/g;
const FN_BODY = /\$fn\$([\s\S]*?)\$fn\$/g;

/** @param {string} text a generated artifact (apply, rehearsal, bootstrap, seed or probe) */
export function extractUnits(text) {
  const code = text
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
  const m = OUTER_TAG.exec(code);
  if (!m) throw new Error("not a DO statement with a $bb_*$ tag");
  const tag = m[1];
  const start = code.indexOf(tag, m.index) + tag.length;
  const end = code.lastIndexOf(tag);
  if (end <= start) throw new Error("unterminated outer dollar quote");
  const block = code.slice(start, end);
  const executes = [];
  for (const e of block.matchAll(INNER_TAG)) {
    const sql = e[2].trim();
    const bodies = [];
    for (const b of sql.matchAll(FN_BODY)) {
      const language = /\blanguage\s+(\w+)/i.exec(sql)?.[1]?.toLowerCase() ?? "unknown";
      bodies.push({ language, body: b[1] });
    }
    executes.push({ tag: e[1], sql, bodies });
  }
  return {
    outer: code.slice(m.index, end + tag.length) + ";",
    block,
    executes,
  };
}

/**
 * The PL/pgSQL block of a DO as an equivalent function definition, so a PL/pgSQL parser can check its syntax.
 * Same body, so syntax is the same, but this is an equivalence by construction (not validated by a database).
 */
export const wrapAsFunction = (block) =>
  `create function pg_temp.bb_validate() returns void language plpgsql as $bb_wrap$${block}$bb_wrap$`;
