-- bb-migration: 20261128000500_bb_provisioning
-- predecessor: 20261128000400_bb_app_access
-- Capability-token workspace functions. Global provisioning limits are serialised by a row lock on the
-- single provisioning_config row, with a bounded lock wait. No dynamic SQL in any definer function.
--@@
set local lock_timeout = '5s';
--@@
create function bb.resolve_workspace(p_token_hash text) returns uuid
  language plpgsql
  volatile
  security definer
  set search_path = pg_catalog, pg_temp
as $fn$
declare
  v_workspace uuid;
  v_cfg bb.provisioning_config%rowtype;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select w.id into v_workspace
  from bb.workspaces w
  where w.token_hash = p_token_hash and not w.is_template and w.expires_at > pg_catalog.clock_timestamp();
  if v_workspace is null then
    return null;
  end if;
  select * into v_cfg from bb.provisioning_config c where c.singleton;
  if not found then
    raise exception 'BB_CONFIG_MISSING: provisioning configuration row is missing' using errcode = '55000';
  end if;
  update bb.workspaces w
     set last_seen_at = pg_catalog.clock_timestamp(),
         expires_at = least(w.created_at + v_cfg.max_lifetime, pg_catalog.clock_timestamp() + v_cfg.initial_ttl)
   where w.id = v_workspace
     and w.expires_at > pg_catalog.clock_timestamp()
     and w.last_seen_at < pg_catalog.clock_timestamp() - interval '1 minute';
  select w.id into v_workspace
  from bb.workspaces w
  where w.id = v_workspace and w.expires_at > pg_catalog.clock_timestamp();
  return v_workspace;
end
$fn$;
--@@
create function bb.create_workspace_from_template(p_token_hash text)
  returns table (provision_status text, provisioned_workspace_id uuid)
  language plpgsql
  volatile
  security definer
  set search_path = pg_catalog, pg_temp
  set lock_timeout = '2s'
as $fn$
declare
  v_cfg bb.provisioning_config%rowtype;
  v_template uuid;
  v_workspace uuid;
  v_live integer;
  v_recent integer;
  v_now timestamptz;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'BB_INVALID_TOKEN_HASH' using errcode = '22023';
  end if;

  select * into v_cfg from bb.provisioning_config c where c.singleton for update;
  if not found then
    raise exception 'BB_CONFIG_MISSING: provisioning configuration row is missing' using errcode = '55000';
  end if;

  select w.id into v_workspace
  from bb.workspaces w
  where w.token_hash = p_token_hash and not w.is_template and w.expires_at > pg_catalog.clock_timestamp();
  if found then
    return query select 'EXISTING'::text, v_workspace;
    return;
  end if;

  select count(*) into v_live
  from bb.workspaces w
  where not w.is_template and w.expires_at > pg_catalog.clock_timestamp();
  if v_live >= v_cfg.max_live_workspaces then
    return query select 'AT_CAPACITY'::text, null::uuid;
    return;
  end if;

  select count(*) into v_recent
  from bb.workspaces w
  where not w.is_template and w.created_at > pg_catalog.clock_timestamp() - interval '1 minute';
  if v_recent >= v_cfg.max_creations_per_minute then
    return query select 'RATE_LIMITED'::text, null::uuid;
    return;
  end if;

  v_template := bb.template_workspace_id();
  if v_template is null then
    return query select 'NO_TEMPLATE'::text, null::uuid;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  delete from bb.workspaces w
  where w.token_hash = p_token_hash and not w.is_template and w.expires_at <= v_now;
  insert into bb.workspaces (token_hash, expires_at, created_at, last_seen_at)
  values (p_token_hash, v_now + v_cfg.initial_ttl, v_now, v_now)
  returning id into v_workspace;

  with new_events as (
    insert into bb.events (workspace_id, code, name, capacity, host_email, reminder_gap_minutes, rsvp_window_minutes)
    select v_workspace, e.code, e.name, e.capacity, e.host_email, e.reminder_gap_minutes, e.rsvp_window_minutes
    from bb.events e
    where e.workspace_id = v_template
    returning id, code
  )
  insert into bb.guests (workspace_id, event_id, external_id, name, email, vip, rsvp_status, plus_ones, dietary)
  select v_workspace, ne.id, g.external_id, g.name, g.email, g.vip, g.rsvp_status, g.plus_ones, g.dietary
  from bb.guests g
  join bb.events oe on oe.id = g.event_id and oe.workspace_id = v_template
  join new_events ne on ne.code = oe.code
  where g.workspace_id = v_template;

  insert into bb.audit_log (workspace_id, action, entity_type, entity_id, template_version)
  select v_workspace, 'WORKSPACE_PROVISIONED', 'WORKSPACE', v_workspace, t.template_version::smallint
  from bb.workspaces t
  where t.id = v_template;

  return query select 'CREATED'::text, v_workspace;
end
$fn$;
--@@
create function bb.purge_expired_workspaces(p_limit integer default 100) returns integer
  language plpgsql
  volatile
  security invoker
  set search_path = pg_catalog, pg_temp
  set lock_timeout = '2s'
as $fn$
declare
  v_deleted integer;
begin
  if p_limit is null or p_limit < 1 or p_limit > 10000 then
    raise exception 'BB_INVALID_LIMIT' using errcode = '22023';
  end if;
  perform 1 from bb.provisioning_config c where c.singleton for update;
  with doomed as (
    select w.id from bb.workspaces w
    where not w.is_template and w.expires_at <= pg_catalog.clock_timestamp()
    order by w.expires_at
    limit p_limit
    for update skip locked
  )
  delete from bb.workspaces w using doomed d where w.id = d.id;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end
$fn$;
--@@ harden
--@@
grant execute on function bb.resolve_workspace(text) to bb_app;
--@@
grant execute on function bb.create_workspace_from_template(text) to bb_app;
--@@ assert bb_app can execute exactly five bb functions
select (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'bb' and has_function_privilege('bb_app', p.oid, 'EXECUTE')) = 5
--@@ assert purge is not executable by bb_app
select not has_function_privilege('bb_app', 'bb.purge_expired_workspaces(integer)', 'EXECUTE')
--@@ assert every definer function pins search_path
select not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'bb' and p.prosecdef
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c where c ~ '^search_path=.*pg_catalog.*pg_temp'))
--@@ assert no definer function uses dynamic SQL
select not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'bb' and p.prosecdef and p.prosrc ~* '\mexecute\M')
--@@ assert all bb functions are owned by the schema owner
select not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'bb' and p.proowner <> n.nspowner)
--@@ assert bb_app owns nothing in schema bb
select not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  join pg_roles r on r.oid = c.relowner where n.nspname = 'bb' and r.rolname = 'bb_app')
  and not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  join pg_roles r on r.oid = p.proowner where n.nspname = 'bb' and r.rolname = 'bb_app')
