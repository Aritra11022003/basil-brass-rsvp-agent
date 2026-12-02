-- PROPOSED Phase 3 migrations (v3), extending the reviewed M2 `bb` schema. DESIGN ONLY.
-- Never executed, never applied, no database was contacted. Grammar-checked offline with libpg-query (parse only).
-- It would be split into small atomic migrations in db/migrations/ with the existing generator and gated apply tool, each independently reviewed.
-- Model: capability-token workspaces (no accounts), exactly as M2 already implements. Reuses bb.workspaces, bb.events, bb.guests, bb.audit_log,
-- bb.current_workspace_id(), the bb_app role (no DML), and SECURITY DEFINER write functions with a pinned search_path.

-- ---------------------------------------------------------------- M3-1: event aggregate columns (additive, nullable or defaulted: safe on live data)
alter table bb.events
  add column timezone              text        not null default 'UTC',
  add column lifecycle             text        not null default 'active' check (lifecycle in ('draft', 'active', 'closed')),
  add column activated_at          timestamptz,
  add column window_ends_at        timestamptz,
  add column closed_at             timestamptz,
  add column source                text        not null default '' check (length(source) <= 200),
  add column confirm_seq           integer     not null default 0 check (confirm_seq >= 0),
  add column message_seq           integer     not null default 0 check (message_seq >= 0),
  add column version               integer     not null default 1 check (version >= 1);

alter table bb.guests
  add column vip                   boolean     not null default false,
  add column status                text        not null default 'INVITED' check (status in
    ('NOT_INVITED', 'INVITED', 'CONFIRMED', 'DECLINED', 'MAYBE', 'CONDITIONAL', 'UNCLEAR', 'OPTED_OUT')),
  add column plus_one_count        integer     not null default 0 check (plus_one_count between 0 and 10),
  add column plus_one_unresolved   boolean     not null default false,
  add column confirmed_seq         integer,
  add column reply_count           integer     not null default 0,
  add column clarifications_sent   smallint    not null default 0 check (clarifications_sent between 0 and 1),
  add column reminders_sent        smallint    not null default 0 check (reminders_sent between 0 and 2),
  add column last_contact_at       timestamptz,
  add column escalated             boolean     not null default false,
  add column late_reply            boolean     not null default false,
  add column waitlist_notice       text        not null default 'none' check (waitlist_notice in ('none', 'waitlisted', 'promoted')),
  add constraint guests_confirmed_seq_matches_status check ((status = 'CONFIRMED') = (confirmed_seq is not null));

-- ---------------------------------------------------------------- M3-2: communication history, interpretations, status history
create table bb.messages (
  id            bigint generated always as identity primary key,
  workspace_id  uuid        not null,
  event_id      uuid        not null,
  seq           integer     not null,
  guest_id      uuid,
  direction     text        not null check (direction in ('inbound', 'outbound')),
  kind          text        not null check (kind in ('invitation', 'reminder', 'clarification', 'acknowledgement', 'host_notification',
                                                    'waitlist', 'final_headcount', 'reply', 'rejected_reply')),
  address_hash  text        not null check (address_hash ~ '^[0-9a-f]{64}$'),
  address       text        not null check (length(address) <= 254),
  subject       text        not null check (length(subject) <= 300),
  body          text        not null check (length(body) <= 20000),
  note          text        check (length(note) <= 500),
  provider      text        check (provider in ('gemini', 'deterministic-fallback')),
  created_at    timestamptz not null default now(),
  constraint messages_event_fk foreign key (event_id, workspace_id) references bb.events (id, workspace_id) on delete cascade,
  constraint messages_event_seq_key unique (event_id, seq)
);
create index messages_event_time_idx on bb.messages (event_id, created_at);
create index messages_guest_idx on bb.messages (event_id, guest_id);

create table bb.interpretations (
  id            bigint generated always as identity primary key,
  workspace_id  uuid        not null,
  event_id      uuid        not null,
  message_id    bigint      not null references bb.messages (id) on delete cascade,
  provider      text        not null check (provider in ('gemini', 'deterministic-fallback')),
  model         text,
  schema_valid  boolean     not null,
  result        jsonb       not null,
  decision      jsonb       not null,
  thresholds    jsonb       not null,
  latency_ms    integer     check (latency_ms >= 0),
  attempts      smallint    not null default 1 check (attempts between 1 and 5),
  created_at    timestamptz not null default now(),
  constraint interpretations_event_fk foreign key (event_id, workspace_id) references bb.events (id, workspace_id) on delete cascade
);

create table bb.dietary_needs (
  id            bigint generated always as identity primary key,
  workspace_id  uuid        not null,
  event_id      uuid        not null,
  guest_id      uuid        not null references bb.guests (id) on delete cascade,
  requirement   text        not null check (length(requirement) between 1 and 200),
  kind          text        not null check (kind in ('allergy', 'preference', 'medical')),
  evidence      text        not null check (length(evidence) <= 1000),
  verified      boolean     not null,
  message_id    bigint      references bb.messages (id) on delete set null,
  constraint dietary_event_fk foreign key (event_id, workspace_id) references bb.events (id, workspace_id) on delete cascade
);

create table bb.status_history (
  id            bigint generated always as identity primary key,
  workspace_id  uuid        not null,
  event_id      uuid        not null,
  guest_id      uuid        not null references bb.guests (id) on delete cascade,
  from_status   text,
  to_status     text        not null,
  cause         text        not null check (cause in ('activation', 'reply', 'clarification_exhausted', 'window_close', 'optout')),
  message_id    bigint      references bb.messages (id) on delete set null,
  created_at    timestamptz not null default now(),
  constraint status_history_event_fk foreign key (event_id, workspace_id) references bb.events (id, workspace_id) on delete cascade
);
create index status_history_guest_idx on bb.status_history (guest_id, created_at);

create table bb.final_reports (
  event_id      uuid primary key,
  workspace_id  uuid        not null,
  report        jsonb       not null,
  report_sha256 text        not null check (report_sha256 ~ '^[0-9a-f]{64}$'),
  created_at    timestamptz not null default now(),
  constraint final_reports_event_fk foreign key (event_id, workspace_id) references bb.events (id, workspace_id) on delete cascade
);

-- ---------------------------------------------------------------- M3-3: email deliveries and suppressions (mirrors lib/email)
create table bb.email_deliveries (
  key                 text primary key check (length(key) <= 80),
  workspace_id        uuid        not null,
  event_id            uuid        not null,
  message_seq         integer     not null,
  guest_id            uuid,
  kind                text        not null,
  state               text        not null default 'queued' check (state in ('queued', 'sending', 'sent', 'simulated', 'failed', 'suppressed')),
  attempts            smallint    not null default 0 check (attempts between 0 and 10),
  due_at              timestamptz not null,
  last_error          text        check (length(last_error) <= 300),
  provider_message_id text        check (length(provider_message_id) <= 200),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint email_deliveries_event_fk foreign key (event_id, workspace_id) references bb.events (id, workspace_id) on delete cascade,
  constraint email_deliveries_message_key unique (event_id, message_seq)
);
create index email_deliveries_due_idx on bb.email_deliveries (due_at) where state in ('queued', 'sending');

create table bb.suppressions (
  workspace_id  uuid        not null references bb.workspaces (id) on delete cascade,
  address_hash  text        not null check (address_hash ~ '^[0-9a-f]{64}$'),
  reason        text        not null check (reason in ('opt_out', 'bounce', 'complaint')),
  created_at    timestamptz not null default now(),
  primary key (workspace_id, address_hash)
);

-- ---------------------------------------------------------------- M3-4: scheduler jobs (mirrors lib/scheduler)
create table bb.jobs (
  key           text primary key check (length(key) <= 80),
  workspace_id  uuid        not null,
  event_id      uuid        not null,
  kind          text        not null check (kind in ('remind', 'close')),
  run_at        timestamptz not null,
  state         text        not null default 'pending' check (state in ('pending', 'running', 'done', 'failed')),
  attempts      smallint    not null default 0 check (attempts between 0 and 10),
  lease_until   timestamptz not null default 'epoch',
  last_error    text        check (length(last_error) <= 300),
  result        text        check (length(result) <= 300),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint jobs_event_fk foreign key (event_id, workspace_id) references bb.events (id, workspace_id) on delete cascade
);
create index jobs_due_idx on bb.jobs (run_at) where state in ('pending', 'running');

-- ---------------------------------------------------------------- M3-5: audit registry additions (the existing bb.audit_log stays structured, no free text)
insert into bb.audit_action (code) values
  ('EVENT_ACTIVATED'), ('REPLY_PROCESSED'), ('REPLY_REJECTED'), ('REMINDERS_SENT'), ('EVENT_CLOSED'),
  ('EMAIL_SENT'), ('EMAIL_FAILED'), ('JOB_RUN'), ('WORKSPACE_PURGED');

-- ---------------------------------------------------------------- M3-6: row level security on every new table (same shape as M2)
alter table bb.messages          enable row level security;
alter table bb.interpretations   enable row level security;
alter table bb.dietary_needs     enable row level security;
alter table bb.status_history    enable row level security;
alter table bb.final_reports     enable row level security;
alter table bb.email_deliveries  enable row level security;
alter table bb.suppressions      enable row level security;
alter table bb.jobs              enable row level security;

create policy messages_isolation on bb.messages for select using (workspace_id = bb.current_workspace_id());
create policy interpretations_isolation on bb.interpretations for select using (workspace_id = bb.current_workspace_id());
create policy dietary_isolation on bb.dietary_needs for select using (workspace_id = bb.current_workspace_id());
create policy status_history_isolation on bb.status_history for select using (workspace_id = bb.current_workspace_id());
create policy final_reports_isolation on bb.final_reports for select using (workspace_id = bb.current_workspace_id());
create policy email_deliveries_isolation on bb.email_deliveries for select using (workspace_id = bb.current_workspace_id());
create policy suppressions_isolation on bb.suppressions for select using (workspace_id = bb.current_workspace_id());
create policy jobs_isolation on bb.jobs for select using (workspace_id = bb.current_workspace_id());

-- bb_app keeps NO write privilege. It reads through RLS and writes only through the definer functions below.
grant select on bb.messages, bb.interpretations, bb.dietary_needs, bb.status_history, bb.final_reports, bb.email_deliveries to bb_app;

-- ---------------------------------------------------------------- M3-7: the single, atomic write path (sketch of the contract)
-- One transition = one transaction: lock the event row, compare the expected version, apply the guest changes and new messages the pure engine
-- produced, write history and audit rows, bump the version. A stale version raises BB_VERSION_CONFLICT and the caller reloads and re-applies.
create function bb.apply_event_transition(
  p_token_hash       text,
  p_event_id         uuid,
  p_expected_version integer,
  p_event_patch      jsonb,
  p_guest_patches    jsonb,
  p_new_messages     jsonb,
  p_audit_action     text
) returns integer
  language plpgsql
  security definer
  set search_path = pg_catalog, pg_temp
as $fn$
declare
  v_workspace uuid;
  v_version   integer;
begin
  v_workspace := bb.resolve_workspace(p_token_hash);
  if v_workspace is null then
    raise exception 'BB_NO_WORKSPACE' using errcode = '42501';
  end if;
  select version into v_version from bb.events where id = p_event_id and workspace_id = v_workspace for update;
  if v_version is null then
    raise exception 'BB_NO_EVENT' using errcode = 'P0002';
  end if;
  if v_version <> p_expected_version then
    raise exception 'BB_VERSION_CONFLICT' using errcode = '40001';
  end if;
  -- (field-by-field updates from the jsonb patches, message inserts, history and audit rows are specified in the migration review)
  update bb.events set version = version + 1, updated_at = now() where id = p_event_id and workspace_id = v_workspace;
  return v_version + 1;
end
$fn$;
revoke all on function bb.apply_event_transition(text, uuid, integer, jsonb, jsonb, jsonb, text) from public;
grant execute on function bb.apply_event_transition(text, uuid, integer, jsonb, jsonb, jsonb, text) to bb_app;

-- ---------------------------------------------------------------- M3-8: retention (the M2 purge function is extended, never a cron on application data)
-- bb.purge_expired_workspaces already deletes expired workspaces; every new table cascades from bb.events, so a purge removes all guest data,
-- messages, interpretations, deliveries and jobs together.
