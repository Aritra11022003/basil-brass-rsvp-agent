-- bb generated artifact (scripts/db/build-migrations.mjs) - do not edit by hand
-- migration: 20261128000100_bb_foundation
-- mode: REHEARSAL - always aborts and changes nothing
-- source-checksum: sha256:6d28004a5f6ec3732f2e3663dd5e93a575b3eaf4cf800bb67e442dbd25126a6f
do $bb_apply$
begin
  -- [guard] fail closed
  if to_regnamespace('bb') is not null then
    raise exception 'BB_GUARD: schema bb already exists, refusing to apply 20261128000100_bb_foundation';
  end if;

  -- [body] exactly one statement per EXECUTE
  execute $bb_c01$
    set local lock_timeout = '5s'
  $bb_c01$;
  execute $bb_c02$
    set local statement_timeout = '60s'
  $bb_c02$;
  execute $bb_c03$
    create schema bb
  $bb_c03$;
  execute $bb_c04$
    revoke all on schema bb from public
  $bb_c04$;
  execute $bb_c05$
    create table bb.schema_migrations (
      version    text primary key check (btrim(version) <> ''),
      checksum   text not null check (btrim(checksum) <> ''),
      applied_at timestamptz not null default now(),
      applied_by name not null default current_user
    )
  $bb_c05$;
  execute $bb_c06$
    alter table bb.schema_migrations enable row level security
  $bb_c06$;
  execute $bb_c07$
    create function bb.set_updated_at() returns trigger
      language plpgsql
      set search_path = pg_catalog, pg_temp
    as $fn$
    begin
      new.updated_at := pg_catalog.now();
      return new;
    end
    $fn$
  $bb_c07$;
  execute $bb_c08$
    create function bb.current_workspace_id() returns uuid
      language sql
      stable
      set search_path = pg_catalog, pg_temp
    as $fn$
      select nullif(pg_catalog.current_setting('app.workspace_id', true), '')::uuid
    $fn$
  $bb_c08$;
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

  -- [postconditions] any failure aborts everything above
  if not coalesce((select exists (select 1 from pg_namespace where nspname = 'bb')
  and not exists (
    select 1 from pg_namespace n
    cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
    where n.nspname = 'bb' and a.grantee = 0)), false) then
    raise exception 'BB_ASSERT: schema bb exists and PUBLIC has no privilege on it';
  end if;
  if not coalesce((select relrowsecurity from pg_class where oid = 'bb.schema_migrations'::regclass), false) then
    raise exception 'BB_ASSERT: the ledger has row level security enabled';
  end if;
  if not coalesce((select (
  select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'bb' and p.proname in ('set_updated_at', 'current_workspace_id')
    and exists (select 1 from unnest(p.proconfig) c where c ~ '^search_path=.*pg_catalog.*pg_temp')) = 2), false) then
    raise exception 'BB_ASSERT: helper functions exist with a pinned search_path';
  end if;

  -- [ledger] last statement, atomic with everything above
  execute $bb_ledger$
    insert into bb.schema_migrations (version, checksum) values ('20261128000100_bb_foundation', 'sha256:6d28004a5f6ec3732f2e3663dd5e93a575b3eaf4cf800bb67e442dbd25126a6f')
  $bb_ledger$;

  -- [rehearsal] deliberate abort, this exception rolls back every change above
  raise exception 'BB_REHEARSAL_OK: 20261128000100_bb_foundation executed and asserted, all changes rolled back';
end
$bb_apply$;
