// Rehearsal of the live-integration migration (db/live) on a DISPOSABLE PostgreSQL: apply, verify objects and privileges, exercise every function,
// race it with parallel connections, roll it back, and apply it again. It is written against a tiny executor interface so the same code runs on the
// real driver (scripts/db/live-rehearsal.mjs) and on an in-process PostgreSQL (tests/integration/live-rehearsal.test.ts). It sends no email and
// touches nothing outside the bb_live schema and the public.bb_live_* functions. Test data uses reserved .invalid addresses.
//
// Executor: { query(text, params?) -> rows[], exec(text) -> void, transaction(fn) , close() }
//   transaction(fn): fn receives { query(text, params?) -> rows[] } and the work is committed unless fn throws.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

export const EXPECTED_FUNCTIONS = [
  "bb_live_commit_event",
  "bb_live_create_event",
  "bb_live_delivery_get",
  "bb_live_delivery_insert",
  "bb_live_delivery_insert_many",
  "bb_live_delivery_list",
  "bb_live_delivery_list_due",
  "bb_live_delivery_put",
  "bb_live_get_event",
  "bb_live_heartbeat_get",
  "bb_live_heartbeat_record",
  "bb_live_list_events",
  "bb_live_provider_event_apply",
  "bb_live_suppression_check",
];
export const EXPECTED_TABLES = [
  "audit_log",
  "deliveries",
  "events",
  "guests",
  "inbound_messages",
  "provider_events",
  "reminder_history",
  "scheduler_heartbeat",
  "soft_bounces",
  "suppressions",
];
const BASE = "20261201000100_bb_live_integration";

export function loadLiveSql(root) {
  const dir = path.join(root, "db", "live");
  return {
    up: readFileSync(path.join(dir, `${BASE}.sql`), "utf8"),
    down: readFileSync(path.join(dir, `${BASE}.down.sql`), "utf8"),
  };
}

/** The per-run approval token: it changes if either script changes. The environment can never supply it. */
export function confirmationToken(up, down) {
  return createHash("sha256")
    .update(up)
    .update("\n--down--\n")
    .update(down)
    .digest("hex")
    .slice(0, 20);
}

const guestRows = [1, 2, 3].map((n) => ({
  guestId: `G00${n}`,
  name: `Rehearsal Guest ${n}`,
  email: `guest${n}@rehearsal.invalid`,
  vip: n === 3,
  rowNumber: n + 1,
}));
const NOW = 1_800_000_000_000;
function stateFor(ref, extra = {}) {
  return {
    version: 1,
    config: {
      eventId: ref,
      eventName: "Rehearsal Dinner",
      venueCapacity: 4,
      hostEmail: "host@rehearsal.invalid",
      reminderGapMinutes: 30,
      rsvpWindowMinutes: 120,
    },
    guests: guestRows.map((g) => ({ guest: g, status: "INVITED" })),
    messages: [],
    activatedAt: NOW,
    windowEndsAt: NOW + 120 * 60_000,
    closed: false,
    closedAt: null,
    ...extra,
  };
}
const createArgs = (ref) => [
  ref,
  "Rehearsal Dinner",
  "host@rehearsal.invalid",
  4,
  30,
  120,
  NOW,
  NOW + 120 * 60_000,
  JSON.stringify(stateFor(ref)),
  JSON.stringify(guestRows),
];
const CREATE_SQL =
  "select public.bb_live_create_event($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb) as r";
const COMMIT_SQL = "select public.bb_live_commit_event($1, $2, $3::jsonb, $4::jsonb) as r";
const delivery = (ref, n, over = {}) => ({
  key: `${ref}:${n}`,
  eventId: ref,
  messageId: n,
  guestId: "G001",
  kind: "invitation",
  to: "guest1@rehearsal.invalid",
  subject: `[${ref}] Hello`,
  body: "Body",
  state: "queued",
  attempts: 0,
  dueAt: NOW,
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});
const processed = (id, guestId = "G001") => ({
  [id]: { at: NOW + 1000, outcome: { ok: true, code: "reply_processed", message: "ok" }, guestId },
});
const reminder = (id, guestId) => ({
  id,
  at: NOW + id * 1000,
  direction: "outbound",
  kind: "reminder",
  guestId,
  address: "x",
  subject: "s",
  body: "b",
});

/**
 * @param {{ connect: () => Promise<any>, up: string, down: string, reset?: boolean, finalState?: "applied" | "rolled-back", log?: (line: string) => void }} opts
 */
export async function runRehearsal({
  connect,
  up,
  down,
  reset = false,
  finalState = "applied",
  log = () => {},
}) {
  const results = [];
  const record = (name, ok, detail = "") => {
    results.push({ name, ok, detail });
    log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `: ${detail}` : ""}`);
    return ok;
  };
  const attempt = async (name, fn) => {
    try {
      const detail = await fn();
      return record(name, true, typeof detail === "string" ? detail : "");
    } catch (e) {
      return record(
        name,
        false,
        String(e?.message ?? e)
          .split("\n")[0]
          .slice(0, 200),
      );
    }
  };
  const expectEqual = (actual, expected, what) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
      throw new Error(
        `${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
      );
  };
  const expectFail = async (fn, pattern, what) => {
    let failed = null;
    try {
      await fn();
    } catch (e) {
      failed = String(e?.message ?? e);
    }
    if (failed === null) throw new Error(`${what}: expected an error, none was raised`);
    if (!pattern.test(failed))
      throw new Error(`${what}: unexpected error "${failed.slice(0, 120)}"`);
  };

  const db = await connect();
  const ref = `REH-${Date.now().toString(36).toUpperCase()}`.slice(0, 40);
  const asRole = (role, text, params = []) =>
    db.transaction(async (tx) => {
      await tx.query(`set local role ${role}`);
      return tx.query(text, params);
    });

  try {
    // ---- preflight
    const present = (await db.query("select to_regclass('bb_live.events') is not null as p"))[0].p;
    if (present && !reset) {
      record(
        "preflight: the migration is not already applied",
        false,
        "bb_live exists. Roll it back first (--reset), or use a fresh disposable project",
      );
      return { ok: false, results };
    }
    if (present && reset) {
      if (
        !(await attempt("preflight: --reset rolled the previous attempt back", async () =>
          db.exec(down),
        ))
      )
        return { ok: false, results };
    } else record("preflight: the migration is not already applied", true);

    if (!(await attempt("apply the migration", async () => db.exec(up))))
      return { ok: false, results };

    // ---- objects and privileges
    await attempt(`all ${EXPECTED_FUNCTIONS.length} public.bb_live_* functions exist`, async () => {
      const rows = await db.query(
        "select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'bb_live\\_%' order by proname",
      );
      expectEqual(
        rows.map((r) => r.proname),
        EXPECTED_FUNCTIONS,
        "functions",
      );
    });
    await attempt("every function is SECURITY DEFINER with a pinned search_path", async () => {
      const rows = await db.query(
        "select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'bb_live\\_%' and not (prosecdef and exists (select 1 from unnest(proconfig) c where c like 'search_path=pg_catalog%'))",
      );
      expectEqual(rows, [], "functions without secdef/search_path");
    });
    await attempt("all ten tables exist with row level security enabled", async () => {
      const rows = await db.query(
        "select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'bb_live' and c.relkind = 'r' order by 1",
      );
      expectEqual(
        rows.map((r) => r.relname),
        EXPECTED_TABLES,
        "tables",
      );
      if (!rows.every((r) => r.relrowsecurity))
        throw new Error("a table has row level security disabled");
    });
    await attempt(
      "execute privilege: service_role yes; anon, authenticated and PUBLIC no",
      async () => {
        const bad = [];
        for (const fn of EXPECTED_FUNCTIONS) {
          const sig = (
            await db.query(
              "select oid::regprocedure::text as s from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace",
              [fn],
            )
          )[0].s;
          const r = (
            await db.query(
              "select has_function_privilege('service_role', $1, 'execute') as s, has_function_privilege('anon', $1, 'execute') as a, has_function_privilege('authenticated', $1, 'execute') as u, has_function_privilege('public', $1, 'execute') as p",
              [sig],
            )
          )[0];
          if (!r.s) bad.push(`${fn}: service_role cannot execute`);
          if (r.a || r.u || r.p) bad.push(`${fn}: anon=${r.a} authenticated=${r.u} public=${r.p}`);
        }
        expectEqual(bad, [], "privilege problems");
      },
    );
    await attempt(
      "no platform role has any privilege on the bb_live schema or its tables",
      async () => {
        const r = (
          await db.query(
            "select has_schema_privilege('anon','bb_live','usage') a, has_schema_privilege('authenticated','bb_live','usage') u, has_schema_privilege('service_role','bb_live','usage') s, has_table_privilege('anon','bb_live.events','select') ta, has_table_privilege('authenticated','bb_live.events','select') tu, has_table_privilege('service_role','bb_live.events','select') ts",
          )
        )[0];
        expectEqual(
          Object.values(r),
          [false, false, false, false, false, false],
          "schema/table privileges",
        );
      },
    );
    for (const role of ["anon", "authenticated"]) {
      await attempt(`running as ${role}: calling a function is refused`, async () => {
        await expectFail(
          () => asRole(role, "select public.bb_live_get_event('x')"),
          /permission denied/i,
          role,
        );
        await expectFail(
          () => asRole(role, "select * from bb_live.events"),
          /permission denied/i,
          role,
        );
      });
    }
    await attempt(
      "running as service_role: the functions work and the tables stay closed",
      async () => {
        await asRole("service_role", "select public.bb_live_get_event('nope') as r");
        await expectFail(
          () => asRole("service_role", "select * from bb_live.events"),
          /permission denied/i,
          "service_role",
        );
      },
    );

    // ---- behaviour
    await attempt("create an event: persisted once, roster stored, duplicate refused", async () => {
      expectEqual((await db.query(CREATE_SQL, createArgs(ref)))[0].r, true, "first create");
      expectEqual((await db.query(CREATE_SQL, createArgs(ref)))[0].r, false, "second create");
      expectEqual(
        Number(
          (
            await db.query(
              "select count(*)::int n from bb_live.guests g join bb_live.events e on e.id = g.event_id where e.event_ref = $1",
              [ref],
            )
          )[0].n,
        ),
        3,
        "guests persisted",
      );
      const got = (await db.query("select public.bb_live_get_event($1) as r", [ref]))[0].r;
      expectEqual([got.version, got.state.config.eventId], [1, ref], "get_event");
      const list = (await db.query("select public.bb_live_list_events(50) as r"))[0].r;
      expectEqual(
        list.some((e) => e.eventId === ref && e.guests === 3 && e.status === "active"),
        true,
        "list_events",
      );
    });
    await attempt(
      "inbound reply: stored once; the same message id again changes nothing; a stale version loses",
      async () => {
        const st = stateFor(ref);
        expectEqual(
          (
            await db.query(COMMIT_SQL, [
              ref,
              1,
              JSON.stringify(st),
              JSON.stringify(processed("<m-1@rehearsal>")),
            ])
          )[0].r,
          true,
          "first commit",
        );
        expectEqual(
          (
            await db.query(COMMIT_SQL, [
              ref,
              2,
              JSON.stringify(st),
              JSON.stringify(processed("<m-1@rehearsal>")),
            ])
          )[0].r,
          true,
          "same id again",
        );
        expectEqual(
          (await db.query(COMMIT_SQL, [ref, 1, JSON.stringify(st), "{}"]))[0].r,
          false,
          "stale commit",
        );
        expectEqual(
          Number((await db.query("select count(*)::int n from bb_live.inbound_messages"))[0].n),
          1,
          "inbound rows",
        );
        const got = (await db.query("select public.bb_live_get_event($1) as r", [ref]))[0].r;
        expectEqual(
          [got.version, Object.keys(got.processed)],
          [3, ["<m-1@rehearsal>"]],
          "processed map",
        );
      },
    );
    await attempt(
      "a reply for a guest not on the roster is refused and rolls the whole change back",
      async () => {
        await expectFail(
          () =>
            db.query(COMMIT_SQL, [
              ref,
              3,
              JSON.stringify(stateFor(ref)),
              JSON.stringify(processed("<m-bad@rehearsal>", "G999")),
            ]),
          /violates|foreign key/i,
          "unknown guest",
        );
        expectEqual(
          (await db.query("select public.bb_live_get_event($1) as r", [ref]))[0].r.version,
          3,
          "version after refusal",
        );
      },
    );
    await attempt(
      "deliveries: insert once, one claim wins, finished records cannot change, provider id kept",
      async () => {
        const put = async (d) =>
          (
            await db.query("select public.bb_live_delivery_put($1::jsonb) as r", [
              JSON.stringify(d),
            ])
          )[0].r;
        expectEqual(
          (
            await db.query("select public.bb_live_delivery_insert($1::jsonb) as r", [
              JSON.stringify(delivery(ref, 1)),
            ])
          )[0].r,
          true,
          "insert",
        );
        expectEqual(
          (
            await db.query("select public.bb_live_delivery_insert($1::jsonb) as r", [
              JSON.stringify(delivery(ref, 1)),
            ])
          )[0].r,
          false,
          "insert again",
        );
        expectEqual(
          (
            await db.query("select public.bb_live_delivery_insert_many($1::jsonb) as r", [
              JSON.stringify([delivery(ref, 1), delivery(ref, 2), delivery(ref, 3)]),
            ])
          )[0].r,
          2,
          "bulk insert",
        );
        const claim = delivery(ref, 1, { state: "sending", attempts: 1, updatedAt: NOW + 1 });
        expectEqual([await put(claim), await put(claim)], [true, false], "claim twice");
        const sent = {
          ...claim,
          state: "sent",
          providerMessageId: "re_rehearsal",
          updatedAt: NOW + 2,
        };
        expectEqual(
          [await put(sent), await put(sent), await put({ ...sent, state: "failed" })],
          [true, false, false],
          "finish, finish again, change a finished record",
        );
        const row = (await db.query("select public.bb_live_delivery_get($1) as r", [`${ref}:1`]))[0]
          .r;
        expectEqual(
          [row.state, row.attempts, row.providerMessageId],
          ["sent", 1, "re_rehearsal"],
          "stored delivery",
        );
        const due = (
          await db.query("select public.bb_live_delivery_list_due($1, 10) as r", [NOW + 10_000])
        )[0].r;
        expectEqual(
          due.map((d) => d.messageId),
          [2, 3],
          "due list",
        );
      },
    );
    await attempt(
      "reminders: two rounds recorded, a replay adds nothing, a third reminder is refused",
      async () => {
        const base = stateFor(ref);
        const two = { ...base, messages: [reminder(100, "G002"), reminder(101, "G002")] };
        const v = (await db.query("select public.bb_live_get_event($1) as r", [ref]))[0].r.version;
        expectEqual(
          (await db.query(COMMIT_SQL, [ref, v, JSON.stringify(two), "{}"]))[0].r,
          true,
          "two reminders",
        );
        expectEqual(
          (await db.query(COMMIT_SQL, [ref, v + 1, JSON.stringify(two), "{}"]))[0].r,
          true,
          "replay",
        );
        expectEqual(
          Number((await db.query("select count(*)::int n from bb_live.reminder_history"))[0].n),
          2,
          "reminder rows",
        );
        await expectFail(
          () =>
            db.query(COMMIT_SQL, [
              ref,
              v + 2,
              JSON.stringify({ ...two, messages: [...two.messages, reminder(102, "G002")] }),
              "{}",
            ]),
          /violates|check constraint/i,
          "third reminder",
        );
      },
    );
    await attempt(
      "closing sets status and time; reopening is refused; the audit log is append-only and holds no addresses",
      async () => {
        const v = (await db.query("select public.bb_live_get_event($1) as r", [ref]))[0].r.version;
        expectEqual(
          (
            await db.query(COMMIT_SQL, [
              ref,
              v,
              JSON.stringify(stateFor(ref, { closed: true, closedAt: NOW + 7_200_000 })),
              "{}",
            ])
          )[0].r,
          true,
          "close",
        );
        expectEqual(
          (await db.query("select status from bb_live.events where event_ref = $1", [ref]))[0]
            .status,
          "closed",
          "status",
        );
        await expectFail(
          () => db.query(COMMIT_SQL, [ref, v + 1, JSON.stringify(stateFor(ref)), "{}"]),
          /EVENT_REOPEN_FORBIDDEN/,
          "reopen",
        );
        await expectFail(
          () => db.query("update bb_live.audit_log set detail = 'x'"),
          /append-only/,
          "audit update",
        );
        await expectFail(
          () => db.query("delete from bb_live.audit_log"),
          /append-only/,
          "audit delete",
        );
        const bad = await db.query(
          "select 1 from bb_live.audit_log where coalesce(detail, '') like '%@%'",
        );
        expectEqual(bad.length, 0, "addresses in audit log");
      },
    );

    await attempt(
      "suppression: hard bounce and complaint are permanent and never downgraded; a repeated webhook changes nothing",
      async () => {
        const apply = async (
          e,
          p = { limit: 3, windowMs: 7 * 86_400_000, suppressMs: 72 * 3_600_000 },
        ) =>
          (
            await db.query(
              "select public.bb_live_provider_event_apply($1::jsonb, $2::jsonb) as r",
              [JSON.stringify(e), JSON.stringify(p)],
            )
          )[0].r;
        const check = async (addrs, at = NOW) =>
          (
            await db.query("select public.bb_live_suppression_check($1::jsonb, $2) as r", [
              JSON.stringify(addrs),
              at,
            ])
          )[0].r;
        const hard = {
          id: `${ref}-ev1`,
          type: "hard_bounce",
          addresses: ["Guest1@Rehearsal.invalid"],
          providerMessageId: "re_1",
          at: NOW,
          detail: "permanent bounce",
        };
        expectEqual((await apply(hard)).duplicate, false, "first hard bounce");
        expectEqual((await apply(hard)).duplicate, true, "repeat of the same event");
        expectEqual(
          (await check(["guest1@rehearsal.invalid", "other@rehearsal.invalid"])).map((x) => [
            x.address,
            x.kind,
            x.untilMs,
          ]),
          [["guest1@rehearsal.invalid", "hard_bounce", null]],
          "hard bounce is permanent and matched case-insensitively",
        );
        await apply({
          id: `${ref}-ev2`,
          type: "complaint",
          addresses: ["guest1@rehearsal.invalid"],
          providerMessageId: null,
          at: NOW,
          detail: "complaint",
        });
        expectEqual(
          (await check(["guest1@rehearsal.invalid"]))[0].kind,
          "complaint",
          "a complaint outranks a hard bounce",
        );
        await apply({
          id: `${ref}-ev3`,
          type: "hard_bounce",
          addresses: ["guest1@rehearsal.invalid"],
          providerMessageId: null,
          at: NOW,
          detail: "again",
        });
        expectEqual(
          (await check(["guest1@rehearsal.invalid"]))[0].kind,
          "complaint",
          "never downgraded",
        );
        expectEqual(
          (await check(["guest1@rehearsal.invalid"], NOW + 400 * 86_400_000)).length,
          1,
          "still suppressed a year later",
        );
      },
    );
    await attempt(
      "suppression: soft bounces are strikes; the third inside the window suppresses temporarily; it expires; a permanent record is never made temporary",
      async () => {
        const policy = { limit: 3, windowMs: 7 * 86_400_000, suppressMs: 72 * 3_600_000 };
        const soft = async (n, at, addr = "soft@rehearsal.invalid") =>
          (
            await db.query(
              "select public.bb_live_provider_event_apply($1::jsonb, $2::jsonb) as r",
              [
                JSON.stringify({
                  id: `${ref}-soft${n}`,
                  type: "soft_bounce",
                  addresses: [addr],
                  providerMessageId: null,
                  at,
                  detail: "transient bounce",
                }),
                JSON.stringify(policy),
              ],
            )
          )[0].r;
        const check = async (at) =>
          (
            await db.query("select public.bb_live_suppression_check($1::jsonb, $2) as r", [
              JSON.stringify(["soft@rehearsal.invalid"]),
              at,
            ])
          )[0].r;
        expectEqual((await soft(1, NOW)).results[0].action, "soft_strike", "first strike");
        expectEqual(
          (await soft(2, NOW + 3_600_000)).results[0].action,
          "soft_strike",
          "second strike",
        );
        expectEqual((await check(NOW + 3_600_000)).length, 0, "two strikes do not suppress");
        expectEqual(
          (await soft(3, NOW + 7_200_000)).results[0].action,
          "suppressed_temporary",
          "third strike",
        );
        const live = await check(NOW + 7_200_000 + 1000);
        expectEqual(
          [live.length, live[0]?.kind, live[0]?.untilMs],
          [1, "soft_bounce_limit", NOW + 7_200_000 + 72 * 3_600_000],
          "temporary suppression",
        );
        expectEqual(
          (await check(NOW + 7_200_000 + 73 * 3_600_000)).length,
          0,
          "it expires by itself",
        );
        await db.query("select public.bb_live_provider_event_apply($1::jsonb, $2::jsonb)", [
          JSON.stringify({
            id: `${ref}-hardsoft`,
            type: "hard_bounce",
            addresses: ["soft@rehearsal.invalid"],
            providerMessageId: null,
            at: NOW,
            detail: "x",
          }),
          JSON.stringify(policy),
        ]);
        await soft(4, NOW + 8_000_000);
        expectEqual(
          (await check(NOW + 900 * 86_400_000))[0].kind,
          "hard_bounce",
          "a later soft bounce does not soften a permanent suppression",
        );
        expectEqual(
          (await soft(5, NOW + 9_000_000, "old@rehearsal.invalid")).results[0].strikes,
          1,
          "strikes are counted per address",
        );
        const bad = await db.query(
          "select 1 from bb_live.audit_log where coalesce(detail, '') like '%@%' or coalesce(detail, '') like '%rehearsal%'",
        );
        expectEqual(bad.length, 0, "addresses in the audit log");
      },
    );
    await attempt("scheduler heartbeat: one row, updated in place", async () => {
      await db.query("select public.bb_live_heartbeat_record($1, $2::jsonb)", [
        NOW,
        JSON.stringify({ events: 1 }),
      ]);
      await db.query("select public.bb_live_heartbeat_record($1, $2::jsonb)", [
        NOW + 60_000,
        JSON.stringify({ events: 2 }),
      ]);
      const hb = (await db.query("select public.bb_live_heartbeat_get() as r"))[0].r;
      expectEqual([hb.at, hb.summary.events], [NOW + 60_000, 2], "heartbeat");
      expectEqual(
        Number((await db.query("select count(*)::int n from bb_live.scheduler_heartbeat"))[0].n),
        1,
        "heartbeat rows",
      );
    });

    // ---- concurrency: real parallel connections when the driver provides them
    const race = async (n, fn) => {
      const conns = await Promise.all(Array.from({ length: n }, () => connect()));
      try {
        return await Promise.all(conns.map((c, i) => fn(c, i)));
      } finally {
        await Promise.all(conns.map((c) => (c === db ? null : c.close())));
      }
    };
    const raceRef = `${ref}-R`.slice(0, 48);
    await attempt("8 parallel commits from the same version: exactly one wins", async () => {
      await db.query(CREATE_SQL, createArgs(raceRef));
      const out = await race(8, (c, i) =>
        c.query(COMMIT_SQL, [
          raceRef,
          1,
          JSON.stringify(stateFor(raceRef)),
          JSON.stringify(processed(`<race-${i}@rehearsal>`)),
        ]),
      );
      expectEqual(out.filter((r) => r[0].r === true).length, 1, "winners");
      expectEqual(
        Number(
          (
            await db.query(
              "select count(*)::int n from bb_live.inbound_messages i join bb_live.events e on e.id = i.event_id where e.event_ref = $1",
              [raceRef],
            )
          )[0].n,
        ),
        1,
        "inbound rows",
      );
    });
    await attempt(
      "8 parallel claims of one delivery: exactly one wins; 8 parallel inserts of one key: one row",
      async () => {
        const d = delivery(raceRef, 1, { state: "sending", attempts: 1 });
        await db.query("select public.bb_live_delivery_insert($1::jsonb)", [
          JSON.stringify(delivery(raceRef, 1)),
        ]);
        const claims = await race(8, (c) =>
          c.query("select public.bb_live_delivery_put($1::jsonb) as r", [JSON.stringify(d)]),
        );
        expectEqual(claims.filter((r) => r[0].r === true).length, 1, "claim winners");
        const inserts = await race(8, (c) =>
          c.query("select public.bb_live_delivery_insert($1::jsonb) as r", [
            JSON.stringify(delivery(raceRef, 2)),
          ]),
        );
        expectEqual(inserts.filter((r) => r[0].r === true).length, 1, "insert winners");
      },
    );
    await attempt(
      "8 parallel closes of one event: it closes once and the audit log records one closure",
      async () => {
        const v = (await db.query("select public.bb_live_get_event($1) as r", [raceRef]))[0].r
          .version;
        const out = await race(8, (c) =>
          c.query(COMMIT_SQL, [
            raceRef,
            v,
            JSON.stringify(stateFor(raceRef, { closed: true, closedAt: NOW + 7_200_000 })),
            "{}",
          ]),
        );
        expectEqual(out.filter((r) => r[0].r === true).length, 1, "closers");
        expectEqual(
          Number(
            (
              await db.query(
                "select count(*)::int n from bb_live.audit_log a join bb_live.events e on e.id = a.event_id where e.event_ref = $1 and a.action = 'event_closed'",
                [raceRef],
              )
            )[0].n,
          ),
          1,
          "closure audit rows",
        );
      },
    );

    // ---- rollback and re-application
    const activeRef = `${ref}-A`.slice(0, 48);
    await attempt(
      "rollback is refused while an event is active, and drops nothing when refused",
      async () => {
        await db.query(CREATE_SQL, createArgs(activeRef));
        await expectFail(() => db.exec(down), /ROLLBACK_REFUSED/, "rollback with an active event");
        expectEqual(
          Number(
            (
              await db.query(
                "select count(*)::int n from pg_proc where proname like 'bb\\_live\\_%'",
              )
            )[0].n,
          ),
          EXPECTED_FUNCTIONS.length,
          "functions after refusal",
        );
      },
    );
    await attempt(
      "with every event closed, rollback removes the feature completely (and a second run is harmless)",
      async () => {
        const v = (await db.query("select public.bb_live_get_event($1) as r", [activeRef]))[0].r
          .version;
        await db.query(COMMIT_SQL, [
          activeRef,
          v,
          JSON.stringify(stateFor(activeRef, { closed: true, closedAt: NOW + 7_200_000 })),
          "{}",
        ]);
        await db.exec(down);
        expectEqual(
          Number(
            (
              await db.query(
                "select count(*)::int n from pg_proc where proname like 'bb\\_live\\_%'",
              )
            )[0].n,
          ),
          0,
          "functions after rollback",
        );
        expectEqual(
          (await db.query("select to_regnamespace('bb_live') is null as g"))[0].g,
          true,
          "schema after rollback",
        );
        await db.exec(down);
      },
    );
    await attempt("the migration applies again cleanly and the functions are back", async () => {
      await db.exec(up);
      expectEqual(
        Number(
          (
            await db.query("select count(*)::int n from pg_proc where proname like 'bb\\_live\\_%'")
          )[0].n,
        ),
        EXPECTED_FUNCTIONS.length,
        "functions after re-apply",
      );
      expectEqual(
        (await db.query("select public.bb_live_list_events(5) as r"))[0].r,
        [],
        "empty after re-apply",
      );
    });
    if (finalState === "rolled-back")
      await attempt("final state: rolled back (the project is clean)", async () => db.exec(down));
    else record("final state: the migration is applied and empty", true);
  } finally {
    await db.close();
  }
  return { ok: results.every((r) => r.ok), results };
}
