-- bb platform diagnostic (READ-ONLY). One SELECT, one result set: (section, item, detail).
-- Reads system catalogs only. Selects no passwords, keys, tokens or connection strings.
-- Setting values are shown only for a short allow-list of keys, everything else is hidden.
select section, item, detail
from (
  select '01_server' as section, 'version' as item, version() as detail
  union all select '01_server', 'server_version_num', current_setting('server_version_num')
  union all select '01_server', 'database', current_database()
  union all select '01_server', 'current_user / session_user', current_user || ' / ' || session_user
  union all select '01_server', 'is_superuser (session)', current_setting('is_superuser')
  union all select '01_server', 'createrole_self_grant', coalesce(current_setting('createrole_self_grant', true), '(not available)')
  union all select '01_server', 'row_security', current_setting('row_security')
  union all select '01_server', 'search_path', current_setting('search_path')
  union all select '01_server', 'max_connections', current_setting('max_connections')
  union all select '01_server', 'statement_timeout', current_setting('statement_timeout')
  union all select '01_server', 'lock_timeout', current_setting('lock_timeout')
  union all select '01_server', 'idle_in_transaction_session_timeout', current_setting('idle_in_transaction_session_timeout')
  union all select '01_server', 'password_encryption', current_setting('password_encryption')
  union all select '01_server', 'timezone', current_setting('TimeZone')

  union all
  select '02_current_role', r.rolname,
         format('super=%s createrole=%s createdb=%s replication=%s bypassrls=%s inherit=%s login=%s connlimit=%s valid_until=%s',
                r.rolsuper, r.rolcreaterole, r.rolcreatedb, r.rolreplication, r.rolbypassrls,
                r.rolinherit, r.rolcanlogin, r.rolconnlimit, coalesce(r.rolvaliduntil::text, 'none'))
  from pg_roles r
  where r.rolname = current_user

  union all
  select '03_roles', r.rolname,
         format('super=%s createrole=%s createdb=%s replication=%s bypassrls=%s inherit=%s login=%s connlimit=%s',
                r.rolsuper, r.rolcreaterole, r.rolcreatedb, r.rolreplication, r.rolbypassrls,
                r.rolinherit, r.rolcanlogin, r.rolconnlimit)
  from pg_roles r
  where r.rolname !~ '^pg_'

  union all
  select '04_memberships', mem.rolname || ' -> ' || r.rolname,
         format('admin=%s inherit=%s set=%s', m.admin_option, m.inherit_option, m.set_option)
  from pg_auth_members m
  join pg_roles r on r.oid = m.roleid
  join pg_roles mem on mem.oid = m.member
  where mem.rolname !~ '^pg_'

  union all
  select '05_databases', d.datname,
         format('owner=%s encoding=%s connlimit=%s', pg_get_userbyid(d.datdba), pg_encoding_to_char(d.encoding), d.datconnlimit)
  from pg_database d

  union all
  select '05_current_database_acl', coalesce(case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end, '?'),
         a.privilege_type || case when a.is_grantable then ' (grantable)' else '' end
  from pg_database d
  cross join lateral aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a
  where d.datname = current_database()

  union all
  select '06_schemas', n.nspname, 'owner=' || pg_get_userbyid(n.nspowner)
  from pg_namespace n
  where n.nspname !~ '^pg_' and n.nspname <> 'information_schema'

  union all
  select '07_schema_acl', n.nspname,
         coalesce(case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end, '?') || ': ' || a.privilege_type
  from pg_namespace n
  cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
  where n.nspname !~ '^pg_' and n.nspname <> 'information_schema'

  union all
  select '08_default_acl',
         pg_get_userbyid(d.defaclrole) || ' | ' || coalesce(n.nspname, '(all schemas)') || ' | objtype=' || d.defaclobjtype,
         coalesce(case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end, '?') || ': ' || a.privilege_type
  from pg_default_acl d
  left join pg_namespace n on n.oid = d.defaclnamespace
  cross join lateral aclexplode(d.defaclacl) a

  union all
  select '09_extensions_installed', e.extname, e.extversion || ' (schema ' || n.nspname || ')'
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace

  union all
  select '09_extensions_available', a.name, coalesce(a.installed_version, '(not installed)') || ' / default ' || coalesce(a.default_version, '?')
  from pg_available_extensions a
  where a.name in ('pg_cron', 'pgcrypto', 'pg_graphql', 'pg_net', 'pg_stat_statements', 'supabase_vault', 'pgsodium')

  union all
  select '09_event_triggers', t.evtname,
         format('event=%s owner=%s enabled=%s', t.evtevent, pg_get_userbyid(t.evtowner), t.evtenabled)
  from pg_event_trigger t

  union all
  select '10_role_db_settings',
         coalesce(r.rolname, '(all roles)') || ' @ ' || case when s.setdatabase = 0 then '(all dbs)' else current_database() end,
         split_part(c.cfg, '=', 1) || ' = ' ||
         case when split_part(c.cfg, '=', 1) in ('pgrst.db_schemas', 'pgrst.db_extra_search_path', 'pgrst.db_max_rows',
                                                 'pgrst.db_pre_request', 'search_path', 'statement_timeout', 'lock_timeout',
                                                 'idle_in_transaction_session_timeout', 'row_security', 'session_replication_role',
                                                 'timezone', 'log_statement')
              then substr(c.cfg, strpos(c.cfg, '=') + 1)
              else '<value hidden>' end
  from pg_db_role_setting s
  left join pg_roles r on r.oid = s.setrole
  cross join lateral unnest(s.setconfig) as c(cfg)
  where s.setdatabase in (0, (select oid from pg_database where datname = current_database()))

  union all
  select '11_relation_counts', n.nspname, count(*)::text || ' relation(s)'
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'f') and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
  group by n.nspname

  union all
  select '12_baseline', 'pre-existing bb_* roles',
         coalesce((select string_agg(rolname, ', ' order by rolname) from pg_roles
                   where rolname in ('bb_app', 'bb_test_admin', 'bb_test_migrator')), '(none)')
  union all
  select '12_baseline', 'schema bb exists', exists(select 1 from pg_namespace where nspname = 'bb')::text

  union all select '13_current_user_privileges', 'CREATE on database', has_database_privilege(current_user, current_database(), 'CREATE')::text
  union all select '13_current_user_privileges', 'TEMP on database', has_database_privilege(current_user, current_database(), 'TEMP')::text
  union all select '13_current_user_privileges', 'CREATE on schema public', has_schema_privilege(current_user, 'public', 'CREATE')::text
  union all select '13_current_user_privileges', 'USAGE on schema public', has_schema_privilege(current_user, 'public', 'USAGE')::text
) t
order by section, item, detail;
