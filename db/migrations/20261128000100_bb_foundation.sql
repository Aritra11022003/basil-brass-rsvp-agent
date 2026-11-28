-- bb-migration: 20261128000100_bb_foundation
-- predecessor: none
-- Private schema bb, the migration ledger and the two helper functions every later migration needs.
-- Source format: statements separated by lines starting with --@@ (see docs/database/migrations.md).
--@@
set local lock_timeout = '5s';
--@@
set local statement_timeout = '60s';
--@@
create schema bb;
--@@
revoke all on schema bb from public;
--@@
create table bb.schema_migrations (
  version    text primary key check (btrim(version) <> ''),
  checksum   text not null check (btrim(checksum) <> ''),
  applied_at timestamptz not null default now(),
  applied_by name not null default current_user
);
--@@
alter table bb.schema_migrations enable row level security;
--@@
create function bb.set_updated_at() returns trigger
  language plpgsql
  set search_path = pg_catalog, pg_temp
as $fn$
begin
  new.updated_at := pg_catalog.now();
  return new;
end
$fn$;
--@@
create function bb.current_workspace_id() returns uuid
  language sql
  stable
  set search_path = pg_catalog, pg_temp
as $fn$
  select nullif(pg_catalog.current_setting('app.workspace_id', true), '')::uuid
$fn$;
--@@ harden
--@@ assert schema bb exists and PUBLIC has no privilege on it
select exists (select 1 from pg_namespace where nspname = 'bb')
  and not exists (
    select 1 from pg_namespace n
    cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
    where n.nspname = 'bb' and a.grantee = 0)
--@@ assert the ledger has row level security enabled
select relrowsecurity from pg_class where oid = 'bb.schema_migrations'::regclass
--@@ assert helper functions exist with a pinned search_path
select (
  select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'bb' and p.proname in ('set_updated_at', 'current_workspace_id')
    and exists (select 1 from unnest(p.proconfig) c where c ~ '^search_path=.*pg_catalog.*pg_temp')) = 2
