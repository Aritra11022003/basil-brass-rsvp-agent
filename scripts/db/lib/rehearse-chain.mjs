// Zero-persistence rehearsal of the WHOLE chain in ONE transaction that the tool always rolls back.
//
// Why: rehearsing each artifact right before applying it (the per-plan flow) persists migration 1 before migration 2 has ever
// run. Here bootstrap, every migration, the seed, the catalog audit, the probes and a login-verifier check all run in sequence
// inside a single explicit transaction, in the same order as a real run, and the transaction is rolled back. Probes run
// inside savepoints (each ends in a deliberate exception). Nothing is committed whatever the artifacts contain.
//
// Honest limits: a rollback leaves sequence values, object ids and server logs behind; it cannot test the pooler login itself
// (the role never exists outside the transaction); a failure aborts at the first broken step, so later steps stay untested.

export const ROLLED_BACK = Symbol("chain rehearsal rolled back by the tool");

/**
 * @param {{ begin: (fn: (tx: any) => Promise<unknown>) => Promise<unknown> }} sql postgres.js-like client
 * @param {{
 *   statements: Array<{ label: string, text: string }>,   // bootstrap, migrations, seed (apply artifacts), in order
 *   audit: string,                                        // read-only catalog audit
 *   probes: Array<{ name: string, text: string }>,        // each ends in a deliberate exception
 *   loginStatement?: string                               // ALTER ROLE ... LOGIN PASSWORD '<verifier>' (rolled back too)
 * }} plan
 * @returns {Promise<{ steps: string[], audit: Array<{check_id: string, status: string, detail?: string}>, probes: Array<{name: string, message: string | null}> }>}
 */
export async function rehearseChain(sql, plan) {
  const report = { steps: [], audit: [], probes: [] };
  const exec = async (tx, label, text) => {
    try {
      const q = tx.unsafe(text);
      const rows = await (typeof q.simple === "function" ? q.simple() : q);
      report.steps.push(label);
      return rows;
    } catch (error) {
      error.stage = label;
      throw error;
    }
  };
  try {
    await sql.begin(async (tx) => {
      for (const s of plan.statements) await exec(tx, s.label, s.text);
      const rows = await exec(tx, "catalog audit", plan.audit);
      report.audit = [...rows].map((r) => ({
        check_id: r.check_id,
        status: r.status,
        detail: r.detail,
      }));
      for (const p of plan.probes) {
        let message = null;
        try {
          await tx.savepoint(async (sp) => {
            const q = sp.unsafe(p.text);
            await (typeof q.simple === "function" ? q.simple() : q);
          });
        } catch (error) {
          message = String(error?.message ?? error);
        }
        report.probes.push({ name: p.name, message });
        report.steps.push(`probe ${p.name}`);
      }
      if (plan.loginStatement)
        await exec(tx, "login verifier accepted (rolled back)", plan.loginStatement);
      throw ROLLED_BACK;
    });
  } catch (error) {
    if (error !== ROLLED_BACK) throw error;
  }
  return report;
}
