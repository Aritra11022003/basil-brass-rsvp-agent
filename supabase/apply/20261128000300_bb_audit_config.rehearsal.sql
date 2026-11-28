-- bb generated artifact (scripts/db/build-migrations.mjs) - do not edit by hand
-- migration: 20261128000300_bb_audit_config
-- mode: REHEARSAL - always aborts and changes nothing
-- source-checksum: sha256:d0fd58f68f4f2673d820782e6a9ae3f25731fa5941ac7fb4932fa4b61ec5428a
do $bb_apply$
begin
  -- [guard] fail closed
  if to_regclass('bb.schema_migrations') is null then
    raise exception 'BB_GUARD: ledger table missing, apply earlier migrations first';
  end if;
  execute $bb_lock$
    lock table bb.schema_migrations in share row exclusive mode
  $bb_lock$;
  if exists (select 1 from bb.schema_migrations where version = '20261128000300_bb_audit_config') then
    raise exception 'BB_GUARD: 20261128000300_bb_audit_config already applied';
  end if;
  if not exists (select 1 from bb.schema_migrations where version = '20261128000200_bb_core_tables') then
    raise exception 'BB_GUARD: predecessor 20261128000200_bb_core_tables not applied';
  end if;

  -- [body] exactly one statement per EXECUTE
  execute $bb_c01$
    set local lock_timeout = '5s'
  $bb_c01$;
  execute $bb_c02$
    create table bb.audit_action (
      code text primary key,
      constraint audit_action_code_format check (code ~ '^[A-Z][A-Z0-9_]*$')
    )
  $bb_c02$;
  execute $bb_c03$
    create table bb.audit_entity_type (
      code text primary key,
      constraint audit_entity_type_code_format check (code ~ '^[A-Z][A-Z0-9_]*$')
    )
  $bb_c03$;
  execute $bb_c04$
    create table bb.audit_log (
      id               bigint generated always as identity primary key,
      workspace_id     uuid not null references bb.workspaces (id) on delete cascade,
      occurred_at      timestamptz not null default now(),
      action           text not null references bb.audit_action (code),
      entity_type      text references bb.audit_entity_type (code),
      entity_id        uuid,
      event_id         uuid,
      template_version smallint,
      affected_count   integer,
      request_id       uuid,
      constraint audit_log_affected_count_non_negative check (affected_count is null or affected_count >= 0)
    )
  $bb_c04$;
  execute $bb_c05$
    create index audit_log_workspace_time_idx on bb.audit_log (workspace_id, occurred_at)
  $bb_c05$;
  execute $bb_c06$
    insert into bb.audit_action (code) values ('WORKSPACE_PROVISIONED')
  $bb_c06$;
  execute $bb_c07$
    insert into bb.audit_entity_type (code) values ('WORKSPACE'), ('EVENT'), ('GUEST')
  $bb_c07$;
  execute $bb_c08$
    create table bb.provisioning_config (
      singleton                boolean primary key default true,
      environment_label        text not null default 'UNSET',
      max_live_workspaces      integer not null,
      max_creations_per_minute integer not null,
      initial_ttl              interval not null,
      max_lifetime             interval not null,
      constraint provisioning_config_singleton check (singleton),
      constraint provisioning_config_label_not_blank check (btrim(environment_label) <> ''),
      constraint provisioning_config_cap_positive check (max_live_workspaces > 0),
      constraint provisioning_config_rate_positive check (max_creations_per_minute > 0),
      constraint provisioning_config_ttl_exceeds_rate_window check (initial_ttl > interval '1 minute'),
      constraint provisioning_config_lifetime_order check (max_lifetime >= initial_ttl)
    )
  $bb_c08$;
  execute $bb_c09$
    insert into bb.provisioning_config (max_live_workspaces, max_creations_per_minute, initial_ttl, max_lifetime)
    values (20, 5, interval '30 minutes', interval '2 hours')
  $bb_c09$;
  execute $bb_c10$
    comment on table bb.provisioning_config is 'PLACEHOLDER VALUES - NOT APPROVED. Only the owner may change this row.'
  $bb_c10$;
  execute $bb_c11$
    alter table bb.audit_action enable row level security
  $bb_c11$;
  execute $bb_c12$
    alter table bb.audit_entity_type enable row level security
  $bb_c12$;
  execute $bb_c13$
    alter table bb.audit_log enable row level security
  $bb_c13$;
  execute $bb_c14$
    alter table bb.provisioning_config enable row level security
  $bb_c14$;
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
  if not coalesce((select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'bb' and c.relkind = 'r' and c.relrowsecurity) = 8), false) then
    raise exception 'BB_ASSERT: eight tables exist in schema bb and all have row level security';
  end if;
  if not coalesce((select (select array_agg(a.attname::text order by a.attnum) from pg_attribute a
        where a.attrelid = 'bb.audit_log'::regclass and a.attnum > 0 and not a.attisdropped)
  = array['id', 'workspace_id', 'occurred_at', 'action', 'entity_type', 'entity_id',
          'event_id', 'template_version', 'affected_count', 'request_id']), false) then
    raise exception 'BB_ASSERT: audit_log has exactly the approved structured columns';
  end if;
  if not coalesce((select not exists (
  select 1 from pg_attribute a
  where a.attrelid = 'bb.audit_log'::regclass and a.attnum > 0 and not a.attisdropped
    and (format_type(a.atttypid, a.atttypmod) in ('text', 'json', 'jsonb') or format_type(a.atttypid, a.atttypmod) like 'character varying%')
    and a.attname not in ('action', 'entity_type'))), false) then
    raise exception 'BB_ASSERT: audit_log has no free text or JSON column beyond the two registry-governed codes';
  end if;
  if not coalesce((select (select count(*) from bb.provisioning_config) = 1
  and (select count(*) from bb.audit_action where code = 'WORKSPACE_PROVISIONED') = 1
  and (select count(*) from bb.audit_entity_type) = 3), false) then
    raise exception 'BB_ASSERT: the provisioning config has exactly one row and the registry is seeded';
  end if;

  -- [ledger] last statement, atomic with everything above
  execute $bb_ledger$
    insert into bb.schema_migrations (version, checksum) values ('20261128000300_bb_audit_config', 'sha256:d0fd58f68f4f2673d820782e6a9ae3f25731fa5941ac7fb4932fa4b61ec5428a')
  $bb_ledger$;

  -- [rehearsal] deliberate abort, this exception rolls back every change above
  raise exception 'BB_REHEARSAL_OK: 20261128000300_bb_audit_config executed and asserted, all changes rolled back';
end
$bb_apply$;
