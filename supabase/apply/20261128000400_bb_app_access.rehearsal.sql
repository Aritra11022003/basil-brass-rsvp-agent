-- bb generated artifact (scripts/db/build-migrations.mjs) - do not edit by hand
-- migration: 20261128000400_bb_app_access
-- mode: REHEARSAL - always aborts and changes nothing
-- source-checksum: sha256:552d44cab98a40358c103017fef92217bcb939f5f5349c19626a25d6b6c28967
do $bb_apply$
begin
  -- [guard] fail closed
  if to_regclass('bb.schema_migrations') is null then
    raise exception 'BB_GUARD: ledger table missing, apply earlier migrations first';
  end if;
  execute $bb_lock$
    lock table bb.schema_migrations in share row exclusive mode
  $bb_lock$;
  if exists (select 1 from bb.schema_migrations where version = '20261128000400_bb_app_access') then
    raise exception 'BB_GUARD: 20261128000400_bb_app_access already applied';
  end if;
  if not exists (select 1 from bb.schema_migrations where version = '20261128000300_bb_audit_config') then
    raise exception 'BB_GUARD: predecessor 20261128000300_bb_audit_config not applied';
  end if;
  if not coalesce((select exists (
    select 1 from pg_roles r
    where r.rolname = 'bb_app' and not r.rolsuper and not r.rolcreatedb and not r.rolcreaterole
      and not r.rolreplication and not r.rolbypassrls and not r.rolinherit)
  and not exists (
    select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname = 'bb_app')), false) then
    raise exception 'BB_REQUIRE: bb_app exists with exact restricted attributes and no memberships (run the bootstrap first)';
  end if;

  -- [body] exactly one statement per EXECUTE
  execute $bb_c01$
    set local lock_timeout = '5s'
  $bb_c01$;
  execute $bb_c02$
    create function bb.is_template_workspace(p_workspace uuid) returns boolean
      language sql
      stable
      security definer
      set search_path = pg_catalog, pg_temp
    as $fn$
      select coalesce((select w.is_template from bb.workspaces w where w.id = p_workspace), false)
    $fn$
  $bb_c02$;
  execute $bb_c03$
    create function bb.template_workspace_id() returns uuid
      language sql
      stable
      security definer
      set search_path = pg_catalog, pg_temp
    as $fn$
      select w.id from bb.workspaces w where w.is_template order by w.template_version desc limit 1
    $fn$
  $bb_c03$;
  -- [harden] revoke exposure from PUBLIC and from existing platform roles (conditional)
  declare
    r text;
  begin
    foreach r in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      if exists (select 1 from pg_catalog.pg_roles where rolname = r) then
        execute pg_catalog.format('revoke all on schema bb from %I', r);
        execute pg_catalog.format('revoke all on all tables in schema bb from %I', r);
        execute pg_catalog.format('revoke all on all sequences in schema bb from %I', r);
        execute pg_catalog.format('revoke all on all functions in schema bb from %I', r);
      end if;
    end loop;
    execute 'revoke all on all tables in schema bb from public';
    execute 'revoke all on all sequences in schema bb from public';
    execute 'revoke all on all functions in schema bb from public';
  end;
  execute $bb_c04$
    create policy events_select_own on bb.events for select to bb_app
      using (workspace_id = bb.current_workspace_id())
  $bb_c04$;
  execute $bb_c05$
    create policy events_insert_own on bb.events for insert to bb_app
      with check (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id))
  $bb_c05$;
  execute $bb_c06$
    create policy events_update_own on bb.events for update to bb_app
      using (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id))
      with check (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id))
  $bb_c06$;
  execute $bb_c07$
    create policy events_delete_own on bb.events for delete to bb_app
      using (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id))
  $bb_c07$;
  execute $bb_c08$
    create policy guests_select_own on bb.guests for select to bb_app
      using (workspace_id = bb.current_workspace_id())
  $bb_c08$;
  execute $bb_c09$
    create policy guests_insert_own on bb.guests for insert to bb_app
      with check (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id))
  $bb_c09$;
  execute $bb_c10$
    create policy guests_update_own on bb.guests for update to bb_app
      using (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id))
      with check (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id))
  $bb_c10$;
  execute $bb_c11$
    create policy guests_delete_own on bb.guests for delete to bb_app
      using (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id))
  $bb_c11$;
  execute $bb_c12$
    grant usage on schema bb to bb_app
  $bb_c12$;
  execute $bb_c13$
    grant select on bb.events, bb.guests to bb_app
  $bb_c13$;
  execute $bb_c14$
    grant execute on function bb.current_workspace_id() to bb_app
  $bb_c14$;
  execute $bb_c15$
    grant execute on function bb.is_template_workspace(uuid) to bb_app
  $bb_c15$;
  execute $bb_c16$
    grant execute on function bb.template_workspace_id() to bb_app
  $bb_c16$;

  -- [postconditions] any failure aborts everything above
  if not coalesce((select (select count(*) from pg_policies where schemaname = 'bb') = 8
  and not exists (select 1 from pg_policies where schemaname = 'bb' and roles <> array['bb_app']::name[])), false) then
    raise exception 'BB_ASSERT: eight policies exist and all target bb_app only';
  end if;
  if not coalesce((select has_schema_privilege('bb_app', 'bb', 'USAGE') and not has_schema_privilege('bb_app', 'bb', 'CREATE')), false) then
    raise exception 'BB_ASSERT: bb_app has schema USAGE but not CREATE';
  end if;
  if not coalesce((select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'bb' and c.relkind = 'r' and has_table_privilege('bb_app', c.oid, 'SELECT')) = 2
  and not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'bb' and c.relkind = 'r'
          and has_table_privilege('bb_app', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))), false) then
    raise exception 'BB_ASSERT: bb_app can only SELECT from events and guests and nothing else';
  end if;
  if not coalesce((select (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'bb' and has_function_privilege('bb_app', p.oid, 'EXECUTE')) = 3), false) then
    raise exception 'BB_ASSERT: bb_app can execute exactly three bb functions';
  end if;
  if not coalesce((select not exists (
  select 1 from pg_roles r
  where r.rolname in ('anon', 'authenticated', 'service_role', 'authenticator')
    and (has_schema_privilege(r.oid, 'bb', 'USAGE,CREATE')
      or exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                 where n.nspname = 'bb' and c.relkind = 'r'
                   and has_table_privilege(r.oid, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
      or exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                 where n.nspname = 'bb' and c.relkind = 'S'
                   and has_sequence_privilege(r.oid, c.oid, 'USAGE,SELECT,UPDATE'))
      or exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname = 'bb' and has_function_privilege(r.oid, p.oid, 'EXECUTE'))))), false) then
    raise exception 'BB_ASSERT: no existing platform role holds any privilege on bb';
  end if;
  if not coalesce((select not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  where n.nspname = 'bb' and a.grantee = 0)
  and not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(coalesce(c.relacl, acldefault('s', c.relowner))) a
  where n.nspname = 'bb' and c.relkind = 'S' and a.grantee = 0)), false) then
    raise exception 'BB_ASSERT: PUBLIC holds no privilege on any bb function or sequence';
  end if;

  -- [ledger] last statement, atomic with everything above
  execute $bb_ledger$
    insert into bb.schema_migrations (version, checksum) values ('20261128000400_bb_app_access', 'sha256:552d44cab98a40358c103017fef92217bcb939f5f5349c19626a25d6b6c28967')
  $bb_ledger$;

  -- [rehearsal] deliberate abort, this exception rolls back every change above
  raise exception 'BB_REHEARSAL_OK: 20261128000400_bb_app_access executed and asserted, all changes rolled back';
end
$bb_apply$;
