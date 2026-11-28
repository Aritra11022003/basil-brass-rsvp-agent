-- bb catalog audit (READ-ONLY). One SELECT, one result set: (check_id, status, detail).
-- Reads system catalogs only. Safe to run as the database owner or as bb_app. Selects no secrets.
-- It reports the state at this moment. Platform default privileges can change, so re-run at each gate.
select check_id,
       case when coalesce(ok, false) then 'PASS' else 'FAIL' end as status,
       detail
from (
  select 'A01_rls_on_every_bb_table' as check_id,
         (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'bb' and c.relkind = 'r') = 8
         and not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'bb' and c.relkind = 'r' and not c.relrowsecurity) as ok,
         'eight bb tables, all with row level security enabled' as detail

  union all
  select 'A02_public_has_no_privilege_on_bb',
         not exists (select 1 from pg_namespace n
           cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
           where n.nspname = 'bb' and a.grantee = 0)
         and not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
           cross join lateral aclexplode(coalesce(c.relacl, acldefault((case when c.relkind = 'S' then 's' else 'r' end)::"char", c.relowner))) a
           where n.nspname = 'bb' and c.relkind in ('r', 'S') and a.grantee = 0)
         and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
           where n.nspname = 'bb' and a.grantee = 0),
         'PUBLIC holds nothing on the schema, tables, sequences or functions'

  union all
  select 'A03_platform_roles_have_no_privilege_on_bb',
         not exists (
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
                          where n.nspname = 'bb' and has_function_privilege(r.oid, p.oid, 'EXECUTE')))),
         'existing platform roles hold no effective privilege on bb'

  union all
  select 'A04_bb_app_attributes_are_restricted',
         exists (select 1 from pg_roles r
                 where r.rolname = 'bb_app' and not r.rolsuper and not r.rolcreatedb and not r.rolcreaterole
                   and not r.rolreplication and not r.rolbypassrls and not r.rolinherit),
         'bb_app is not superuser, createdb, createrole, replication, bypassrls or inherit'

  union all
  select 'A05_bb_app_has_no_memberships',
         not exists (select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname = 'bb_app'),
         'bb_app is a member of no role'

  union all
  select 'A06_bb_app_owns_nothing',
         not exists (select 1 from pg_class c join pg_roles r on r.oid = c.relowner where r.rolname = 'bb_app')
         and not exists (select 1 from pg_proc p join pg_roles r on r.oid = p.proowner where r.rolname = 'bb_app')
         and not exists (select 1 from pg_namespace n join pg_roles r on r.oid = n.nspowner where r.rolname = 'bb_app'),
         'bb_app owns no relation, function or schema'

  union all
  select 'A07_one_owner_for_everything_in_bb',
         (select count(distinct o) from (
            select n.nspowner as o from pg_namespace n where n.nspname = 'bb'
            union all select c.relowner from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'bb'
            union all select p.proowner from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'bb') x) = 1,
         'schema, relations and functions share a single owner'

  union all
  select 'A08_definer_functions_pinned_and_static',
         not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'bb' and p.prosecdef
             and not exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c where c ~ '^search_path=.*pg_catalog.*pg_temp'))
         and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'bb' and p.prosecdef and p.prosrc ~* '\mexecute\M'),
         'every security definer function pins search_path and uses no dynamic SQL'

  union all
  select 'A09_bb_app_privileges_are_exact',
         (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'bb' and c.relkind = 'r' and has_table_privilege('bb_app', c.oid, 'SELECT')) = 2
         and not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'bb' and c.relkind = 'r'
             and has_table_privilege('bb_app', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
         and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'bb' and has_function_privilege('bb_app', p.oid, 'EXECUTE')) = 5
         and has_schema_privilege('bb_app', 'bb', 'USAGE') and not has_schema_privilege('bb_app', 'bb', 'CREATE'),
         'bb_app: SELECT on events and guests only, five EXECUTE grants, schema USAGE without CREATE'

  union all
  select 'A10_audit_log_is_structured_and_pii_free',
         (select array_agg(a.attname::text order by a.attnum) from pg_attribute a
           where a.attrelid = 'bb.audit_log'::regclass and a.attnum > 0 and not a.attisdropped)
           = array['id', 'workspace_id', 'occurred_at', 'action', 'entity_type', 'entity_id',
                   'event_id', 'template_version', 'affected_count', 'request_id']
         and not exists (select 1 from pg_attribute a
           where a.attrelid = 'bb.audit_log'::regclass and a.attnum > 0 and not a.attisdropped
             and (format_type(a.atttypid, a.atttypmod) in ('text', 'json', 'jsonb')
               or format_type(a.atttypid, a.atttypmod) like 'character varying%')
             and a.attname not in ('action', 'entity_type')),
         'audit_log has only the approved columns and no free text or JSON'

  union all
  select 'A11_no_unique_index_on_guest_email',
         not exists (select 1 from pg_index i join pg_class c on c.oid = i.indrelid
           join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'bb' and c.relname = 'guests' and i.indisunique
             and pg_get_indexdef(i.indexrelid) ~* 'email'),
         'duplicate guest emails are not rejected by the database'

  union all
  select 'A12_bb_app_cannot_create_objects',
         not has_database_privilege('bb_app', current_database(), 'CREATE')
         and not has_schema_privilege('bb_app', 'public', 'CREATE')
         and not has_schema_privilege('bb_app', 'bb', 'CREATE'),
         'bb_app has no CREATE on the database, public or bb'

  union all
  select 'A13_policies_target_bb_app_only',
         (select count(*) from pg_policies where schemaname = 'bb') = 8
         and not exists (select 1 from pg_policies where schemaname = 'bb' and roles <> array['bb_app']::name[]),
         'eight policies, all restricted to bb_app'

  union all
  select 'I01_platform_roles_present', true,
         coalesce((select string_agg(rolname, ',' order by rolname) from pg_roles
                   where rolname in ('anon', 'authenticated', 'service_role', 'authenticator')), '(none)')

  union all
  select 'I02_server_version', true, version()
) t
order by check_id;
