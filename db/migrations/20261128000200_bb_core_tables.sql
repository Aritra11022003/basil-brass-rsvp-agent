-- bb-migration: 20261128000200_bb_core_tables
-- predecessor: 20261128000100_bb_foundation
-- workspaces, events and guests with the source-validated constraints, plus template protection.
-- Provisional columns (rsvp_status, plus_ones, dietary) mirror the M1 fixture and define no lifecycle.
--@@
set local lock_timeout = '5s';
--@@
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
);
--@@
create unique index workspaces_token_hash_key on bb.workspaces (token_hash) where token_hash is not null;
--@@
create unique index workspaces_template_version_key on bb.workspaces (template_version) where is_template;
--@@
create index workspaces_live_idx on bb.workspaces (expires_at) where not is_template;
--@@
create index workspaces_recent_idx on bb.workspaces (created_at) where not is_template;
--@@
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
);
--@@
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
);
--@@
create index guests_event_status_idx on bb.guests (event_id, rsvp_status);
--@@
create index guests_event_email_idx on bb.guests (event_id, lower(email));
--@@
create index guests_workspace_idx on bb.guests (workspace_id);
--@@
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
$fn$;
--@@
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
$fn$;
--@@
create trigger workspaces_protect_template before update or delete on bb.workspaces
  for each row execute function bb.protect_template_rows();
--@@
create trigger events_protect_template before update or delete on bb.events
  for each row execute function bb.protect_template_rows();
--@@
create trigger guests_protect_template before update or delete on bb.guests
  for each row execute function bb.protect_template_rows();
--@@
create trigger events_protect_template_insert before insert on bb.events
  for each row execute function bb.protect_template_inserts();
--@@
create trigger guests_protect_template_insert before insert on bb.guests
  for each row execute function bb.protect_template_inserts();
--@@
create trigger events_set_updated_at before update on bb.events
  for each row execute function bb.set_updated_at();
--@@
create trigger guests_set_updated_at before update on bb.guests
  for each row execute function bb.set_updated_at();
--@@
alter table bb.workspaces enable row level security;
--@@
alter table bb.events enable row level security;
--@@
alter table bb.guests enable row level security;
--@@ harden
--@@ assert four tables exist in schema bb
select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'bb' and c.relkind = 'r') = 4
--@@ assert every bb table has row level security enabled
select not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                   where n.nspname = 'bb' and c.relkind = 'r' and not c.relrowsecurity)
--@@ assert the source-validated constraints exist
select (select count(*) from pg_constraint where conname in (
  'guests_event_external_id_key', 'events_workspace_code_key', 'guests_event_fk',
  'workspaces_template_shape', 'events_rsvp_window_positive', 'guests_plus_ones_non_negative')) = 6
--@@ assert no unique index on guests involves email (duplicates are warnings, not errors)
select not exists (
  select 1 from pg_index i
  join pg_class c on c.oid = i.indrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'bb' and c.relname = 'guests' and i.indisunique
    and pg_get_indexdef(i.indexrelid) ~* 'email')
--@@ assert seven template and timestamp triggers exist
select (select count(*) from pg_trigger
        where not tgisinternal
          and tgrelid in ('bb.workspaces'::regclass, 'bb.events'::regclass, 'bb.guests'::regclass)) = 7
--@@ assert PUBLIC holds no privilege on any bb table
select not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
  where n.nspname = 'bb' and c.relkind = 'r' and a.grantee = 0)
