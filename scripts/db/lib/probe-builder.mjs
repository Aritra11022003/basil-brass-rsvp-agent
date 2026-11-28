// Owner-run, rollback-only probe scripts.
//
// Each probe is ONE `DO` statement that ends in RAISE EXCEPTION carrying PASS/FAIL results, so the
// whole statement aborts and NOTHING persists, whatever the SQL Editor does around it. Individual
// cases run in inner BEGIN..EXCEPTION blocks, which PostgreSQL rolls back by itself.

const PROBE_TAG = "$bb_probe$";

/**
 * @typedef {{ id: string, sql: string, expect: "accept" | string }} Case
 * `expect` is "accept" or the SQLSTATE the statement must fail with.
 * Placeholders in `sql`: :W: :W2: :E: :E2: (workspace/event ids created by the probe setup).
 */

function caseBlock(c) {
  if (!/^[a-z0-9_]+$/.test(c.id)) throw new Error(`bad case id ${c.id}`);
  if (c.sql.includes("$bb_") || c.sql.includes(";")) throw new Error(`unsafe case sql ${c.id}`);
  const expr = [":W2:", ":W:", ":E2:", ":E:"].reduce((acc, tok) => {
    const v = { ":W:": "w", ":W2:": "w2", ":E:": "e", ":E2:": "e2" }[tok];
    return `pg_catalog.replace(${acc}, '${tok}', pg_catalog.quote_literal(${v}))`;
  }, `$bb_q$${c.sql}$bb_q$`);
  const accept = c.expect === "accept";
  return [
    `  -- case ${c.id}`,
    "  begin",
    `    execute ${expr};`,
    "    raise exception 'BB_PROBE_ACCEPTED';",
    "  exception when others then",
    "    if sqlerrm = 'BB_PROBE_ACCEPTED' then",
    accept ? "      v_pass := v_pass + 1;" : `      v_fail := v_fail || ' ${c.id}:accepted';`,
    accept
      ? `    else\n      v_fail := v_fail || ' ${c.id}:' || sqlstate;\n    end if;`
      : `    elsif sqlstate = '${c.expect}' then\n      v_pass := v_pass + 1;\n    else\n      v_fail := v_fail || ' ${c.id}:' || sqlstate;\n    end if;`,
    "  end;",
  ].join("\n");
}

const SETUP = `  insert into bb.workspaces (token_hash, expires_at) values (pg_catalog.repeat('a', 64), pg_catalog.clock_timestamp() + interval '1 hour') returning id into w;
  insert into bb.workspaces (token_hash, expires_at) values (pg_catalog.repeat('b', 64), pg_catalog.clock_timestamp() + interval '1 hour') returning id into w2;
  insert into bb.events (workspace_id, code, name, capacity, host_email, reminder_gap_minutes, rsvp_window_minutes) values (w, 'PRB-1', 'Probe one', 50, 'host@example.com', 30, 120) returning id into e;
  insert into bb.events (workspace_id, code, name, capacity, host_email, reminder_gap_minutes, rsvp_window_minutes) values (w, 'PRB-2', 'Probe two', 50, 'host@example.com', 30, 120) returning id into e2;
  insert into bb.guests (workspace_id, event_id, external_id, name, email, vip, rsvp_status, plus_ones, dietary) values (w, e, 'G001', 'Probe Guest', 'guest@example.com', false, 'PENDING', 0, null);`;

const EV =
  "insert into bb.events (workspace_id, code, name, capacity, host_email, reminder_gap_minutes, rsvp_window_minutes)";
const GU =
  "insert into bb.guests (workspace_id, event_id, external_id, name, email, vip, rsvp_status, plus_ones, dietary)";

/** @type {Case[]} */
export const CONSTRAINT_CASES = [
  {
    id: "ev_capacity_zero",
    expect: "23514",
    sql: `${EV} values (:W:, 'X1', 'n', 0, 'h@example.com', 30, 120)`,
  },
  {
    id: "ev_capacity_negative",
    expect: "23514",
    sql: `${EV} values (:W:, 'X1', 'n', -5, 'h@example.com', 30, 120)`,
  },
  {
    id: "ev_gap_zero",
    expect: "23514",
    sql: `${EV} values (:W:, 'X1', 'n', 10, 'h@example.com', 0, 120)`,
  },
  {
    id: "ev_window_zero",
    expect: "23514",
    sql: `${EV} values (:W:, 'X1', 'n', 10, 'h@example.com', 30, 0)`,
  },
  {
    id: "ev_window_1440_ok",
    expect: "accept",
    sql: `${EV} values (:W:, 'X1', 'n', 10, 'h@example.com', 30, 1440)`,
  },
  {
    id: "ev_gap_ge_window_ok",
    expect: "accept",
    sql: `${EV} values (:W:, 'X1', 'n', 10, 'h@example.com', 240, 90)`,
  },
  {
    id: "ev_blank_code",
    expect: "23514",
    sql: `${EV} values (:W:, '   ', 'n', 10, 'h@example.com', 30, 120)`,
  },
  {
    id: "ev_blank_name",
    expect: "23514",
    sql: `${EV} values (:W:, 'X1', '  ', 10, 'h@example.com', 30, 120)`,
  },
  {
    id: "ev_blank_host_email",
    expect: "23514",
    sql: `${EV} values (:W:, 'X1', 'n', 10, '', 30, 120)`,
  },
  {
    id: "ev_duplicate_code",
    expect: "23505",
    sql: `${EV} values (:W:, 'PRB-1', 'n', 10, 'h@example.com', 30, 120)`,
  },
  {
    id: "ev_same_code_other_workspace_ok",
    expect: "accept",
    sql: `${EV} values (:W2:, 'PRB-1', 'n', 10, 'h@example.com', 30, 120)`,
  },
  {
    id: "gu_blank_external_id",
    expect: "23514",
    sql: `${GU} values (:W:, :E:, ' ', 'n', 'a@example.com', false, 'PENDING', null, null)`,
  },
  {
    id: "gu_blank_name",
    expect: "23514",
    sql: `${GU} values (:W:, :E:, 'G9', '', 'a@example.com', false, 'PENDING', null, null)`,
  },
  {
    id: "gu_blank_email",
    expect: "23514",
    sql: `${GU} values (:W:, :E:, 'G9', 'n', ' ', false, 'PENDING', null, null)`,
  },
  {
    id: "gu_duplicate_id_same_event",
    expect: "23505",
    sql: `${GU} values (:W:, :E:, 'G001', 'n', 'z@example.com', false, 'PENDING', null, null)`,
  },
  {
    id: "gu_same_id_other_event_ok",
    expect: "accept",
    sql: `${GU} values (:W:, :E2:, 'G001', 'n', 'z@example.com', false, 'PENDING', null, null)`,
  },
  {
    id: "gu_duplicate_email_same_event_ok",
    expect: "accept",
    sql: `${GU} values (:W:, :E:, 'G002', 'n', 'guest@example.com', false, 'PENDING', null, null)`,
  },
  {
    id: "gu_padded_mixed_case_email_ok",
    expect: "accept",
    sql: `${GU} values (:W:, :E:, 'G003', ' Name ', '  A@Example.COM ', true, 'PENDING', null, null)`,
  },
  {
    id: "gu_plus_ones_negative",
    expect: "23514",
    sql: `${GU} values (:W:, :E:, 'G009', 'n', 'a@example.com', false, 'PENDING', -1, null)`,
  },
  {
    id: "gu_plus_ones_null_ok",
    expect: "accept",
    sql: `${GU} values (:W:, :E:, 'G010', 'n', 'a@example.com', false, 'CONFIRMED', null, null)`,
  },
  {
    id: "gu_plus_ones_large_ok",
    expect: "accept",
    sql: `${GU} values (:W:, :E:, 'G011', 'n', 'a@example.com', false, 'CONFIRMED', 25, null)`,
  },
  {
    id: "gu_vip_null",
    expect: "23502",
    sql: `${GU} values (:W:, :E:, 'G012', 'n', 'a@example.com', null, 'PENDING', null, null)`,
  },
  {
    id: "gu_status_null",
    expect: "23502",
    sql: `${GU} values (:W:, :E:, 'G013', 'n', 'a@example.com', false, null, null, null)`,
  },
  {
    id: "gu_wrong_workspace_for_event",
    expect: "23503",
    sql: `${GU} values (:W2:, :E:, 'G014', 'n', 'a@example.com', false, 'PENDING', null, null)`,
  },
  {
    id: "ws_template_shape",
    expect: "23514",
    sql: "insert into bb.workspaces (is_template, template_version, template_sha256, token_hash) values (true, 9, pg_catalog.repeat('c', 64), pg_catalog.repeat('d', 64))",
  },
  {
    id: "ws_bad_token_hash",
    expect: "23514",
    sql: "insert into bb.workspaces (token_hash, expires_at) values ('not-a-hash', pg_catalog.clock_timestamp() + interval '1 hour')",
  },
  {
    id: "audit_unregistered_action",
    expect: "23503",
    sql: "insert into bb.audit_log (workspace_id, action) values (:W:, 'NOT_REGISTERED')",
  },
];

const CASCADE_BLOCK = `  -- case cascade_and_audit_retention
  declare
    cw uuid;
    ce uuid;
    n_guests integer;
    n_audit integer;
    n_events integer;
  begin
    insert into bb.workspaces (token_hash, expires_at) values (pg_catalog.repeat('e', 64), pg_catalog.clock_timestamp() + interval '1 hour') returning id into cw;
    insert into bb.events (workspace_id, code, name, capacity, host_email, reminder_gap_minutes, rsvp_window_minutes) values (cw, 'CAS-1', 'Cascade', 10, 'host@example.com', 30, 120) returning id into ce;
    insert into bb.guests (workspace_id, event_id, external_id, name, email, vip, rsvp_status, plus_ones, dietary) values (cw, ce, 'G001', 'n', 'a@example.com', false, 'PENDING', null, null);
    insert into bb.audit_log (workspace_id, action, entity_type, entity_id, event_id) values (cw, 'WORKSPACE_PROVISIONED', 'EVENT', ce, ce);
    delete from bb.events where id = ce;
    select count(*) into n_guests from bb.guests where event_id = ce;
    select count(*) into n_audit from bb.audit_log where workspace_id = cw and event_id = ce;
    if n_guests = 0 and n_audit = 1 then
      v_pass := v_pass + 1;
    else
      v_fail := v_fail || ' event_delete_cascade_or_audit_retention';
    end if;
    delete from bb.workspaces where id = cw;
    select count(*) into n_events from bb.events where workspace_id = cw;
    select count(*) into n_audit from bb.audit_log where workspace_id = cw;
    if n_events = 0 and n_audit = 0 then
      v_pass := v_pass + 1;
    else
      v_fail := v_fail || ' workspace_delete_cascade';
    end if;
  exception when others then
    v_fail := v_fail || ' cascade_block_error:' || sqlstate;
  end;`;

function wrap(name, declareExtra, bodyBlocks) {
  const out = [];
  out.push(
    `-- bb owner probe: ${name} (generated by scripts/db/build-migrations.mjs) - do not edit by hand`,
  );
  out.push(
    "-- runs as the database owner, ends in RAISE EXCEPTION so nothing persists whatever the editor does",
  );
  out.push("-- read the outcome in the error text starting with BB_PROBE_RESULT");
  out.push(`do ${PROBE_TAG}`);
  out.push("declare");
  out.push("  w uuid;");
  out.push("  w2 uuid;");
  out.push("  e uuid;");
  out.push("  e2 uuid;");
  out.push("  v_pass integer := 0;");
  out.push("  v_fail text := '';");
  if (declareExtra) out.push(declareExtra);
  out.push("begin");
  out.push(...bodyBlocks);
  out.push("");
  out.push(
    "  raise exception 'BB_PROBE_RESULT pass=% failures=[%]', v_pass, pg_catalog.btrim(v_fail);",
  );
  out.push("end");
  out.push(`${PROBE_TAG};`);
  return out.join("\n") + "\n";
}

export function buildConstraintsProbe() {
  return wrap("constraints, cascades and audit retention", "", [
    SETUP,
    ...CONSTRAINT_CASES.map(caseBlock),
    CASCADE_BLOCK,
  ]);
}

/** Template probe: needs the template to be seeded. Owner-run, rollback-only. */
export function buildTemplateProbe(model) {
  const eventCount = model.events.length;
  const guestCount = model.guests.length;
  const blocks = [];
  blocks.push(`  select bb.template_workspace_id() into t;
  if t is null then
    raise exception 'BB_PROBE_RESULT template not seeded, run supabase/seed.sql first';
  end if;`);
  const T_EV = "(select id from bb.events where workspace_id = :T: order by code limit 1)";
  const tCases = [
    {
      id: "tpl_update_event_blocked",
      expect: "42501",
      sql: `update bb.events set name = name where id = ${T_EV}`,
    },
    {
      id: "tpl_delete_event_blocked",
      expect: "42501",
      sql: `delete from bb.events where id = ${T_EV}`,
    },
    {
      id: "tpl_update_guest_blocked",
      expect: "42501",
      sql: "update bb.guests set name = name where id = (select id from bb.guests where workspace_id = :T: limit 1)",
    },
    {
      id: "tpl_delete_guest_blocked",
      expect: "42501",
      sql: "delete from bb.guests where id = (select id from bb.guests where workspace_id = :T: limit 1)",
    },
    {
      id: "tpl_update_workspace_blocked",
      expect: "42501",
      sql: "update bb.workspaces set last_seen_at = last_seen_at where id = :T:",
    },
    {
      id: "tpl_delete_workspace_blocked",
      expect: "42501",
      sql: "delete from bb.workspaces where id = :T:",
    },
    {
      id: "tpl_insert_event_blocked",
      expect: "42501",
      sql: `${EV} values (:T:, 'NEW', 'n', 10, 'h@example.com', 30, 120)`,
    },
  ];
  for (const c of tCases) {
    const expr = `pg_catalog.replace($bb_q$${c.sql}$bb_q$, ':T:', pg_catalog.quote_literal(t))`;
    blocks.push(
      [
        `  -- case ${c.id}`,
        "  begin",
        `    execute ${expr};`,
        "    raise exception 'BB_PROBE_ACCEPTED';",
        "  exception when others then",
        "    if sqlerrm = 'BB_PROBE_ACCEPTED' then",
        `      v_fail := v_fail || ' ${c.id}:accepted';`,
        `    elsif sqlstate = '${c.expect}' then`,
        "      v_pass := v_pass + 1;",
        "    else",
        `      v_fail := v_fail || ' ${c.id}:' || sqlstate;`,
        "    end if;",
        "  end;",
      ].join("\n"),
    );
  }
  blocks.push(`  -- case clone_matches_template_and_leaves_it_untouched
  declare
    r record;
    n_events integer;
    n_guests integer;
    t_guests_before integer;
    t_guests_after integer;
  begin
    select count(*) into t_guests_before from bb.guests where workspace_id = t;
    select * into r from bb.create_workspace_from_template(pg_catalog.repeat('f', 64));
    if r.provision_status <> 'CREATED' then
      v_fail := v_fail || ' clone_status:' || r.provision_status;
    else
      select count(*) into n_events from bb.events where workspace_id = r.provisioned_workspace_id;
      select count(*) into n_guests from bb.guests where workspace_id = r.provisioned_workspace_id;
      select count(*) into t_guests_after from bb.guests where workspace_id = t;
      if n_events = ${eventCount} and n_guests = ${guestCount} and t_guests_before = t_guests_after then
        v_pass := v_pass + 1;
      else
        v_fail := v_fail || ' clone_counts';
      end if;
    end if;
  exception when others then
    v_fail := v_fail || ' clone_block_error:' || sqlstate;
  end;`);
  blocks.push(`  -- case purge_removes_only_expired
  declare
    pw uuid;
    n_removed integer;
    n_template integer;
  begin
    insert into bb.workspaces (token_hash, expires_at) values (pg_catalog.repeat('9', 64), pg_catalog.clock_timestamp() - interval '1 minute') returning id into pw;
    select bb.purge_expired_workspaces(100) into n_removed;
    select count(*) into n_template from bb.workspaces where id = t;
    if n_removed >= 1 and n_template = 1 and not exists (select 1 from bb.workspaces where id = pw) then
      v_pass := v_pass + 1;
    else
      v_fail := v_fail || ' purge_behaviour';
    end if;
  exception when others then
    v_fail := v_fail || ' purge_block_error:' || sqlstate;
  end;`);
  return wrap("template protection, clone fidelity and purge", "  t uuid;", blocks);
}
