-- bb-migration: 20261128000300_bb_audit_config
-- predecessor: 20261128000200_bb_core_tables
-- PII-free audit schema (no free text, no JSON, no IP) and the single-row provisioning config.
-- The config values below are PLACEHOLDERS and are NOT APPROVED.
--@@
set local lock_timeout = '5s';
--@@
create table bb.audit_action (
  code text primary key,
  constraint audit_action_code_format check (code ~ '^[A-Z][A-Z0-9_]*$')
);
--@@
create table bb.audit_entity_type (
  code text primary key,
  constraint audit_entity_type_code_format check (code ~ '^[A-Z][A-Z0-9_]*$')
);
--@@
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
);
--@@
create index audit_log_workspace_time_idx on bb.audit_log (workspace_id, occurred_at);
--@@
insert into bb.audit_action (code) values ('WORKSPACE_PROVISIONED');
--@@
insert into bb.audit_entity_type (code) values ('WORKSPACE'), ('EVENT'), ('GUEST');
--@@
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
);
--@@
insert into bb.provisioning_config (max_live_workspaces, max_creations_per_minute, initial_ttl, max_lifetime)
values (20, 5, interval '30 minutes', interval '2 hours');
--@@
comment on table bb.provisioning_config is 'PLACEHOLDER VALUES - NOT APPROVED. Only the owner may change this row.';
--@@
alter table bb.audit_action enable row level security;
--@@
alter table bb.audit_entity_type enable row level security;
--@@
alter table bb.audit_log enable row level security;
--@@
alter table bb.provisioning_config enable row level security;
--@@ harden
--@@ assert eight tables exist in schema bb and all have row level security
select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'bb' and c.relkind = 'r' and c.relrowsecurity) = 8
--@@ assert audit_log has exactly the approved structured columns
select (select array_agg(a.attname::text order by a.attnum) from pg_attribute a
        where a.attrelid = 'bb.audit_log'::regclass and a.attnum > 0 and not a.attisdropped)
  = array['id', 'workspace_id', 'occurred_at', 'action', 'entity_type', 'entity_id',
          'event_id', 'template_version', 'affected_count', 'request_id']
--@@ assert audit_log has no free text or JSON column beyond the two registry-governed codes
select not exists (
  select 1 from pg_attribute a
  where a.attrelid = 'bb.audit_log'::regclass and a.attnum > 0 and not a.attisdropped
    and (format_type(a.atttypid, a.atttypmod) in ('text', 'json', 'jsonb') or format_type(a.atttypid, a.atttypmod) like 'character varying%')
    and a.attname not in ('action', 'entity_type'))
--@@ assert the provisioning config has exactly one row and the registry is seeded
select (select count(*) from bb.provisioning_config) = 1
  and (select count(*) from bb.audit_action where code = 'WORKSPACE_PROVISIONED') = 1
  and (select count(*) from bb.audit_entity_type) = 3
