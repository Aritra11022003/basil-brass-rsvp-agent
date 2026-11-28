# Migration execution strategy (Supabase SQL Editor)

## What the SQL Editor actually does

From the public source (`supabase/supabase` and `supabase/postgres-meta`, branch `master`, not pinned to a commit,
read through a subagent so treat as secondhand and re-check if it matters):

- The whole editor text (or selection) is sent as **one** request. There is no client-side statement splitting.
- The backend runs a single `pool.query(sql)` (the simple protocol is inferred). It adds **no** BEGIN/COMMIT and has
  no retry. Only the last non-empty result set is returned. Full PostgreSQL error text is passed through.
- Defaults: 15 s connect timeout, 55 s client-side query timeout, 3 MB body limit (hosted values may differ).
  A client-side timeout does not by itself cancel the server statement.
- The role is not shown in the editor source. Supabase's roles documentation says Dashboard queries run as `postgres` (its attributes are not stated there), so treat it as the platform owner role and verify with the diagnostic.
- Studio appends `LIMIT n` only to single-statement selects containing no `--` comment. Our audit and diagnostic
  files contain comments, so no limit is added.

## Options compared

| Option                                                       | Atomic regardless of editor | Notes                                                                                                                                                                                                 |
| ------------------------------------------------------------ | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Explicit `BEGIN ... COMMIT`                                  | **No**                      | Depends on one message in one session. After an error the session can be left in a failed transaction. A mid-script `COMMIT` persists earlier work. Prepared statements cannot hold several commands. |
| **One `DO` statement, one `EXECUTE` per statement (chosen)** | **Yes, by design**          | A single statement aborts as a whole. Works under simple and extended protocols. A client that splits at `;` produces only invalid fragments.                                                         |
| `psql --single-transaction`, Supabase CLI                    | Yes                         | Needs a connection and tooling that are not available here.                                                                                                                                           |

PostgreSQL does allow no-row commands (DDL included) directly inside PL/pgSQL, so direct embedding would also be
valid. It is not used because a naive splitter would then expose runnable standalone DDL, and `EXECUTE` strings avoid
any reinterpretation of `INTO` or `RETURNING`. Utility commands accept no parameters, so no variables are used in them.
Whether `EXECUTE` accepts several commands or a trailing semicolon is not documented, so every `EXECUTE` holds exactly one
statement with no trailing semicolon.

## Artifact shape (generated, never hand-edited)

```
do $bb_apply$
begin
  guard      -- fail closed: schema/ledger present, version applied, predecessor missing, require steps
  body       -- execute $bb_cNN$ <exactly one statement> $bb_cNN$;   (nested function bodies use $fn$)
  postconditions  -- if not (<select returning boolean>) then raise exception 'BB_ASSERT: ...'
  ledger     -- execute $bb_ledger$ insert into bb.schema_migrations ... $bb_ledger$;   (last)
end
$bb_apply$;
```

- **Atomicity.** Any error aborts the enclosing transaction and rolls back DDL, role creation and privilege changes.
  That an uncaught exception in a top-level `DO` aborts it is an inference from the documented behaviour of `RAISE
EXCEPTION`. It is not demonstrated on Supabase until the first rehearsal runs.
- **Ledger last.** The ledger insert is the final statement of the same atomic unit, so the row exists only if every
  earlier statement committed. A concurrent apply loses on the ledger primary key or the `LOCK TABLE` and rolls back.
- **Rehearsal.** The rehearsal artifact is the apply artifact plus one deliberate `RAISE EXCEPTION 'BB_REHEARSAL_OK ...'`
  before the final `end` (a unit test enforces this). It aborts the whole statement, so nothing logical persists.
  Not rolled back: sequence values, object and transaction ids, statistics, server logs. Rehearse before applying (the
  guard refuses a rehearsal of an already-applied migration).
- **Quoting.** Statement tags are `$bb_NN$`, the outer tag is `$bb_apply$`, function bodies use `$fn$`. The generator
  refuses any statement containing a `$bb_` tag. Statements are separated in the source by `--@@` lines, so no SQL
  parser is needed to split them.
- **Timeouts and disconnects.** The server only notices a lost client at its next socket interaction, so a `DO` normally
  runs to completion. The outcome is binary (fully applied or not at all) but the client may not learn which: check the
  ledger. An editor auto-retry hits the guard and fails closed. Truncated or partially selected text is a syntax error
  and nothing executes.

## Guarantees that cannot be established

The editor's transaction handling, its retention of query text, its result display for errors, and the owner role's
attributes are not documented. The design does not depend on them, but they are listed in security-model.md as
unverified.

## Source format

```
-- bb-migration: <YYYYMMDDHHMMSS_name>      required, equals the file name
-- predecessor: <version | none>            required, forms a chain
--@@                                         one SQL statement follows
--@@ plpgsql                                 one nested block, DDL only inside EXECUTE strings
--@@ require <message>                       precondition, a SELECT returning boolean
--@@ assert <message>                        postcondition, a SELECT returning boolean
--@@ harden                                  revoke exposure from PUBLIC and existing platform roles
```

Lint rules (see `lintMigration`): one statement per step, allow-listed statement types, schema-qualified names, no
DROP/TRUNCATE/role management/passwords/transaction control/non-transactional commands, every function pins
`search_path = pg_catalog, pg_temp`, no dynamic SQL in `SECURITY DEFINER` functions, no semicolons in comments.
