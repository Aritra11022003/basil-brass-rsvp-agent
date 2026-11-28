// Runs SQL inside an explicit transaction that the TOOL always rolls back, independent of the SQL's own content.
export const ROLLED_BACK = Symbol("rolled back by the tool");

/**
 * @param {{ begin: (fn: (tx: any) => Promise<unknown>) => Promise<unknown> }} sql postgres.js-like client
 * @param {string} text single DO statement (callers validate its shape first)
 * @returns {Promise<{ message: string | null, completed: boolean }>}
 *   message = the server's error text, completed = the SQL ran to the end (and was rolled back by the tool anyway)
 */
export async function runRolledBack(sql, text) {
  let message = null;
  try {
    await sql.begin(async (tx) => {
      try {
        const q = tx.unsafe(text);
        await (typeof q.simple === "function" ? q.simple() : q);
      } catch (error) {
        message = String(error?.message ?? error);
        throw error;
      }
      throw ROLLED_BACK;
    });
  } catch (error) {
    if (error !== ROLLED_BACK && message === null) throw error; // connection-level failure, not a SQL outcome
  }
  return { message, completed: message === null };
}
