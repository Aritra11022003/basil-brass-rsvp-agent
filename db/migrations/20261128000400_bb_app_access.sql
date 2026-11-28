-- bb-migration: 20261128000400_bb_app_access
-- predecessor: 20261128000300_bb_audit_config
-- Row level security policies and the minimal grants for the restricted application role bb_app.
-- This migration never creates or alters roles: bb_app must already exist, created by the bootstrap artifact.
-- RLS keyed to app.workspace_id guards against accidental query mistakes only. The role can set that
-- value itself, so it gives no protection against arbitrary SQL executed as bb_app.
--@@ require bb_app exists with exact restricted attributes and no memberships (run the bootstrap first)
select exists (
    select 1 from pg_roles r
    where r.rolname = 'bb_app' and not r.rolsuper and not r.rolcreatedb and not r.rolcreaterole
      and not r.rolreplication and not r.rolbypassrls and not r.rolinherit)
  and not exists (
    select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname = 'bb_app')
--@@
set local lock_timeout = '5s';
--@@
create function bb.is_template_workspace(p_workspace uuid) returns boolean
  language sql
  stable
  security definer
  set search_path = pg_catalog, pg_temp
as $fn$
  select coalesce((select w.is_template from bb.workspaces w where w.id = p_workspace), false)
$fn$;
--@@
create function bb.template_workspace_id() returns uuid
  language sql
  stable
  security definer
  set search_path = pg_catalog, pg_temp
as $fn$
  select w.id from bb.workspaces w where w.is_template order by w.template_version desc limit 1
$fn$;
--@@ harden
--@@
create policy events_select_own on bb.events for select to bb_app
  using (workspace_id = bb.current_workspace_id());
--@@
create policy events_insert_own on bb.events for insert to bb_app
  with check (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id));
--@@
create policy events_update_own on bb.events for update to bb_app
  using (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id))
  with check (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id));
--@@
create policy events_delete_own on bb.events for delete to bb_app
  using (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id));
--@@
create policy guests_select_own on bb.guests for select to bb_app
  using (workspace_id = bb.current_workspace_id());
--@@
create policy guests_insert_own on bb.guests for insert to bb_app
  with check (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id));
--@@
create policy guests_update_own on bb.guests for update to bb_app
  using (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id))
  with check (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id));
--@@
create policy guests_delete_own on bb.guests for delete to bb_app
  using (workspace_id = bb.current_workspace_id() and not bb.is_template_workspace(workspace_id));
--@@
grant usage on schema bb to bb_app;
--@@
grant select on bb.events, bb.guests to bb_app;
--@@
grant execute on function bb.current_workspace_id() to bb_app;
--@@
grant execute on function bb.is_template_workspace(uuid) to bb_app;
--@@
grant execute on function bb.template_workspace_id() to bb_app;
--@@ assert eight policies exist and all target bb_app only
select (select count(*) from pg_policies where schemaname = 'bb') = 8
  and not exists (select 1 from pg_policies where schemaname = 'bb' and roles <> array['bb_app']::name[])
--@@ assert bb_app has schema USAGE but not CREATE
select has_schema_privilege('bb_app', 'bb', 'USAGE') and not has_schema_privilege('bb_app', 'bb', 'CREATE')
--@@ assert bb_app can only SELECT from events and guests and nothing else
select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'bb' and c.relkind = 'r' and has_table_privilege('bb_app', c.oid, 'SELECT')) = 2
  and not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'bb' and c.relkind = 'r'
          and has_table_privilege('bb_app', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
--@@ assert bb_app can execute exactly three bb functions
select (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'bb' and has_function_privilege('bb_app', p.oid, 'EXECUTE')) = 3
--@@ assert no existing platform role holds any privilege on bb
select not exists (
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
                 where n.nspname = 'bb' and has_function_privilege(r.oid, p.oid, 'EXECUTE'))))
--@@ assert PUBLIC holds no privilege on any bb function or sequence
select not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  where n.nspname = 'bb' and a.grantee = 0)
  and not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(coalesce(c.relacl, acldefault('s', c.relowner))) a
  where n.nspname = 'bb' and c.relkind = 'S' and a.grantee = 0)
