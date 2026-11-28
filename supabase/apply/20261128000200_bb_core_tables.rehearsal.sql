-- bb generated artifact (scripts/db/build-migrations.mjs) - do not edit by hand
-- migration: 20261128000200_bb_core_tables
-- mode: REHEARSAL - always aborts and changes nothing
-- source-checksum: sha256:54e2c47ce82595ee1b14411a4d468c4a6f2939eccf1d35af140e37b6d06570bc
do $bb_apply$
begin
  -- [guard] fail closed
  if to_regclass('bb.schema_migrations') is null then
    raise exception 'BB_GUARD: ledger table missing, apply earlier migrations first';
  end if;
  execute $bb_lock$
    lock table bb.schema_migrations in share row exclusive mode
  $bb_lock$;
  if exists (select 1 from bb.schema_migrations where version = '20261128000200_bb_core_tables') then
    raise exception 'BB_GUARD: 20261128000200_bb_core_tables already applied';
  end if;
  if not exists (select 1 from bb.schema_migrations where version = '20261128000100_bb_foundation') then
    raise exception 'BB_GUARD: predecessor 20261128000100_bb_foundation not applied';
  end if;

  -- [body] exactly one statement per EXECUTE
  execute $bb_c01$
    set local lock_timeout = '5s'
  $bb_c01$;
  execute $bb_c02$
    create table bb.workspaces (
      id               uuid primary key default gen_random_uuid(),
      is_template      boolean not null default false,
      template_version integer,
      template_sha256  text,
      token_hash       text,
      created_at       timestamptz not null default now(),
      last_seen_at     timestamptz not null default now(),
      expires_at       timestamptz,
      constraint workspaces_template_shape check (
        (is_template and template_version is not null and template_sha256 is not null
          and token_hash is null and expires_at is null)
        or (not is_template and template_version is null and template_sha256 is null
          and token_hash is not null and expires_at is not null)),
      constraint workspaces_template_version_positive check (template_version is null or template_version > 0),
      constraint workspaces_template_sha_format check (template_sha256 is null or template_sha256 ~ '^[0-9a-f]{64}$'),
      constraint workspaces_token_hash_format check (token_hash is null or token_hash ~ '^[0-9a-f]{64}$')
    )
  $bb_c02$;
  execute $bb_c03$
    create unique index workspaces_token_hash_key on bb.workspaces (token_hash) where token_hash is not null
  $bb_c03$;
  execute $bb_c04$
    create unique index workspaces_template_version_key on bb.workspaces (template_version) where is_template
  $bb_c04$;
  execute $bb_c05$
    create index workspaces_live_idx on bb.workspaces (expires_at) where not is_template
  $bb_c05$;
  execute $bb_c06$
    create index workspaces_recent_idx on bb.workspaces (created_at) where not is_template
  $bb_c06$;
  execute $bb_c07$
    create table bb.events (
      id                   uuid primary key default gen_random_uuid(),
      workspace_id         uuid not null references bb.workspaces (id) on delete cascade,
      code                 text not null,
      name                 text not null,
      capacity             integer not null,
      host_email           text not null,
      reminder_gap_minutes integer not null,
      rsvp_window_minutes  integer not null,
      created_at           timestamptz not null default now(),
      updated_at           timestamptz not null default now(),
      constraint events_code_not_blank check (btrim(code) <> ''),
      constraint events_name_not_blank check (btrim(name) <> ''),
      constraint events_host_email_not_blank check (btrim(host_email) <> ''),
      constraint events_capacity_positive check (capacity > 0),
      constraint events_reminder_gap_positive check (reminder_gap_minutes > 0),
      constraint events_rsvp_window_positive check (rsvp_window_minutes > 0),
      constraint events_workspace_code_key unique (workspace_id, code),
      constraint events_id_workspace_key unique (id, workspace_id)
    )
  $bb_c07$;
  execute $bb_c08$
    create table bb.guests (
      id           uuid primary key default gen_random_uuid(),
      workspace_id uuid not null,
      event_id     uuid not null,
      external_id  text not null,
      name         text not null,
      email        text not null,
      vip          boolean not null,
      rsvp_status  text not null,
      plus_ones    integer,
      dietary      text,
      created_at   timestamptz not null default now(),
      updated_at   timestamptz not null default now(),
      constraint guests_event_fk foreign key (event_id, workspace_id)
        references bb.events (id, workspace_id) on delete cascade,
      constraint guests_external_id_not_blank check (btrim(external_id) <> ''),
      constraint guests_name_not_blank check (btrim(name) <> ''),
      constraint guests_email_not_blank check (btrim(email) <> ''),
      constraint guests_status_not_blank check (btrim(rsvp_status) <> ''),
      constraint guests_plus_ones_non_negative check (plus_ones is null or plus_ones >= 0),
      constraint guests_event_external_id_key unique (event_id, external_id)
    )
  $bb_c08$;
  execute $bb_c09$
    create index guests_event_status_idx on bb.guests (event_id, rsvp_status)
  $bb_c09$;
  execute $bb_c10$
    create index guests_event_email_idx on bb.guests (event_id, lower(email))
  $bb_c10$;
  execute $bb_c11$
    create index guests_workspace_idx on bb.guests (workspace_id)
  $bb_c11$;
  execute $bb_c12$
    create function bb.protect_template_rows() returns trigger
      language plpgsql
      set search_path = pg_catalog, pg_temp
    as $fn$
    declare
      v_is_template boolean;
    begin
      if tg_table_name = 'workspaces' then
        v_is_template := old.is_template;
      else
        select w.is_template into v_is_template from bb.workspaces w where w.id = old.workspace_id;
      end if;
      if coalesce(v_is_template, false) then
        raise exception 'BB_TEMPLATE_IMMUTABLE: template rows cannot be modified or deleted' using errcode = '42501';
      end if;
      if tg_op = 'DELETE' then
        return old;
      end if;
      return new;
    end
    $fn$
  $bb_c12$;
  execute $bb_c13$
    create function bb.protect_template_inserts() returns trigger
      language plpgsql
      set search_path = pg_catalog, pg_temp
    as $fn$
    begin
      if coalesce((select w.is_template from bb.workspaces w where w.id = new.workspace_id), false)
         and coalesce(pg_catalog.current_setting('bb.seeding', true), '') <> 'on' then
        raise exception 'BB_TEMPLATE_IMMUTABLE: rows cannot be added to a template' using errcode = '42501';
      end if;
      return new;
    end
    $fn$
  $bb_c13$;
  execute $bb_c14$
    create trigger workspaces_protect_template before update or delete on bb.workspaces
      for each row execute function bb.protect_template_rows()
  $bb_c14$;
  execute $bb_c15$
    create trigger events_protect_template before update or delete on bb.events
      for each row execute function bb.protect_template_rows()
  $bb_c15$;
  execute $bb_c16$
    create trigger guests_protect_template before update or delete on bb.guests
      for each row execute function bb.protect_template_rows()
  $bb_c16$;
  execute $bb_c17$
    create trigger events_protect_template_insert before insert on bb.events
      for each row execute function bb.protect_template_inserts()
  $bb_c17$;
  execute $bb_c18$
    create trigger guests_protect_template_insert before insert on bb.guests
      for each row execute function bb.protect_template_inserts()
  $bb_c18$;
  execute $bb_c19$
    create trigger events_set_updated_at before update on bb.events
      for each row execute function bb.set_updated_at()
  $bb_c19$;
  execute $bb_c20$
    create trigger guests_set_updated_at before update on bb.guests
      for each row execute function bb.set_updated_at()
  $bb_c20$;
  execute $bb_c21$
    alter table bb.workspaces enable row level security
  $bb_c21$;
  execute $bb_c22$
    alter table bb.events enable row level security
  $bb_c22$;
  execute $bb_c23$
    alter table bb.guests enable row level security
  $bb_c23$;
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
        where n.nspname = 'bb' and c.relkind = 'r') = 4), false) then
    raise exception 'BB_ASSERT: four tables exist in schema bb';
  end if;
  if not coalesce((select not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                   where n.nspname = 'bb' and c.relkind = 'r' and not c.relrowsecurity)), false) then
    raise exception 'BB_ASSERT: every bb table has row level security enabled';
  end if;
  if not coalesce((select (select count(*) from pg_constraint where conname in (
  'guests_event_external_id_key', 'events_workspace_code_key', 'guests_event_fk',
  'workspaces_template_shape', 'events_rsvp_window_positive', 'guests_plus_ones_non_negative')) = 6), false) then
    raise exception 'BB_ASSERT: the source-validated constraints exist';
  end if;
  if not coalesce((select not exists (
  select 1 from pg_index i
  join pg_class c on c.oid = i.indrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'bb' and c.relname = 'guests' and i.indisunique
    and pg_get_indexdef(i.indexrelid) ~* 'email')), false) then
    raise exception 'BB_ASSERT: no unique index on guests involves email (duplicates are warnings, not errors)';
  end if;
  if not coalesce((select (select count(*) from pg_trigger
        where not tgisinternal
          and tgrelid in ('bb.workspaces'::regclass, 'bb.events'::regclass, 'bb.guests'::regclass)) = 7), false) then
    raise exception 'BB_ASSERT: seven template and timestamp triggers exist';
  end if;
  if not coalesce((select not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
  where n.nspname = 'bb' and c.relkind = 'r' and a.grantee = 0)), false) then
    raise exception 'BB_ASSERT: PUBLIC holds no privilege on any bb table';
  end if;

  -- [ledger] last statement, atomic with everything above
  execute $bb_ledger$
    insert into bb.schema_migrations (version, checksum) values ('20261128000200_bb_core_tables', 'sha256:54e2c47ce82595ee1b14411a4d468c4a6f2939eccf1d35af140e37b6d06570bc')
  $bb_ledger$;

  -- [rehearsal] deliberate abort, this exception rolls back every change above
  raise exception 'BB_REHEARSAL_OK: 20261128000200_bb_core_tables executed and asserted, all changes rolled back';
end
$bb_apply$;
