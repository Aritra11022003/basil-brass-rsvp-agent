-- PROPOSED production schema (v2). DESIGN DOCUMENT ONLY.
-- Status: never executed, never applied, not connected to any database. It is deliberately NOT in db/migrations/.
-- Grammar-checked offline with libpg-query (parse only). Semantics, privileges and RLS have NOT been reviewed against a live server.
-- Assumes the model in docs/production/design/PRODUCTION-ARCHITECTURE.md. The identity tables (host_users, memberships) exist only if
-- blocker B-1 is resolved in favour of authentication; the capability-token alternative is noted inline.
-- It does not reuse the M2 `bb` schema as-is: that schema stores guest status as three provisional columns and has no messages,
-- interpretations, state history, deliveries, jobs or audit of host actions.

create schema if not exists bb2;

-- ---------------------------------------------------------------- identity and tenancy
create table bb2.workspaces (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (btrim(name) <> ''),
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

-- Only if B-1 chooses authentication. user_id references the auth provider's subject; no passwords are ever stored here.
create table bb2.memberships (
  workspace_id uuid not null references bb2.workspaces (id) on delete cascade,
  user_id      uuid not null,
  role         text not null check (role in ('owner', 'manager', 'viewer')),
  created_at   timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index memberships_user_idx on bb2.memberships (user_id);

-- ---------------------------------------------------------------- events and guests
create table bb2.events (
  id                    uuid primary key default gen_random_uuid(),
  workspace_id          uuid not null references bb2.workspaces (id) on delete cascade,
  code                  text not null check (code ~ '^[A-Za-z0-9_-]{1,40}$'),
  name                  text not null check (btrim(name) <> ''),
  host_email            text not null check (position('@' in host_email) > 1),
  capacity              integer not null check (capacity > 0),
  reminder_gap_minutes  integer not null check (reminder_gap_minutes > 0),
  rsvp_window_minutes   integer not null check (rsvp_window_minutes > 0),
  lifecycle             text not null default 'draft' check (lifecycle in ('draft', 'active', 'closing', 'closed')),
  activated_at          timestamptz,
  window_closes_at      timestamptz,
  closed_at             timestamptz,
  version               integer not null default 1,
  created_at            timestamptz not null default now(),
  unique (workspace_id, code),
  unique (id, workspace_id),
  check ((lifecycle = 'draft') = (activated_at is null)),
  check ((lifecycle = 'closed') = (closed_at is not null))
);
create index events_due_idx on bb2.events (window_closes_at) where lifecycle = 'active';

create table bb2.guests (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  event_id      uuid not null,
  external_id   text not null check (btrim(external_id) <> ''),
  name          text not null check (btrim(name) <> ''),
  email         text not null check (position('@' in email) > 1),
  vip           boolean not null default false,
  status        text not null default 'NOT_INVITED' check (status in
    ('NOT_INVITED', 'INVITED', 'CONFIRMED', 'DECLINED', 'MAYBE', 'CONDITIONAL', 'UNCLEAR', 'OPTED_OUT')),
  plus_ones            integer not null default 0 check (plus_ones between 0 and 20),
  plus_one_unresolved  boolean not null default false,
  confirmed_seq        integer,
  reply_count          integer not null default 0,
  clarifications_sent  integer not null default 0 check (clarifications_sent between 0 and 1),
  reminders_sent       integer not null default 0 check (reminders_sent between 0 and 2),
  escalated            boolean not null default false,
  late_reply           boolean not null default false,
  waitlist_notice      text not null default 'none' check (waitlist_notice in ('none', 'waitlisted', 'promoted')),
  version              integer not null default 1,
  foreign key (event_id, workspace_id) references bb2.events (id, workspace_id) on delete cascade,
  unique (event_id, external_id),
  unique (id, event_id, workspace_id),
  check ((status = 'CONFIRMED') = (confirmed_seq is not null))
);

create unique index guests_event_email_key on bb2.guests (event_id, lower(email));

create table bb2.dietary_needs (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  event_id      uuid not null,
  guest_id      uuid not null,
  requirement   text not null check (length(requirement) between 1 and 200),
  kind          text not null check (kind in ('allergy', 'preference', 'medical')),
  evidence      text not null check (length(evidence) <= 1000),
  verified      boolean not null,
  message_id    uuid,
  foreign key (guest_id, event_id, workspace_id) references bb2.guests (id, event_id, workspace_id) on delete cascade
);

-- ---------------------------------------------------------------- communication history (the evidence trail)
create table bb2.messages (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  event_id      uuid not null,
  guest_id      uuid,
  direction     text not null check (direction in ('inbound', 'outbound')),
  kind          text not null check (kind in ('invitation', 'reminder', 'clarification', 'acknowledgement',
                  'host_notification', 'waitlist', 'final_headcount', 'reply', 'rejected_reply')),
  address       text not null,
  subject       text not null check (length(subject) <= 300),
  body          text not null check (length(body) <= 20000),
  provider_message_id text,
  idempotency_key     text,
  created_at    timestamptz not null default now(),
  foreign key (event_id, workspace_id) references bb2.events (id, workspace_id) on delete cascade,
  foreign key (guest_id, event_id, workspace_id) references bb2.guests (id, event_id, workspace_id) on delete cascade
);
create index messages_event_time_idx on bb2.messages (event_id, created_at);
create unique index messages_inbound_dedupe_idx on bb2.messages (event_id, provider_message_id) where direction = 'inbound' and provider_message_id is not null;
create unique index messages_idem_idx on bb2.messages (event_id, idempotency_key) where idempotency_key is not null;

create table bb2.interpretations (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  event_id      uuid not null,
  message_id    uuid not null references bb2.messages (id) on delete cascade,
  provider      text not null check (provider in ('gemini', 'deterministic-fallback')),
  model         text,
  schema_valid  boolean not null,
  raw_output    jsonb,
  decision      jsonb not null,
  thresholds    jsonb not null,
  created_at    timestamptz not null default now(),
  foreign key (event_id, workspace_id) references bb2.events (id, workspace_id) on delete cascade
);
create index interpretations_message_idx on bb2.interpretations (message_id);

create table bb2.status_history (
  id            bigint generated always as identity primary key,
  workspace_id  uuid not null,
  event_id      uuid not null,
  guest_id      uuid not null,
  from_status   text,
  to_status     text not null,
  cause         text not null check (cause in ('activation', 'reply', 'clarification_exhausted', 'window_close', 'host_action', 'optout')),
  message_id    uuid references bb2.messages (id),
  created_at    timestamptz not null default now(),
  foreign key (guest_id, event_id, workspace_id) references bb2.guests (id, event_id, workspace_id) on delete cascade
);
create index status_history_guest_idx on bb2.status_history (guest_id, created_at);

-- ---------------------------------------------------------------- outbound delivery and retries
create table bb2.email_deliveries (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  event_id      uuid not null,
  message_id    uuid not null unique references bb2.messages (id) on delete cascade,
  state         text not null default 'queued' check (state in ('queued', 'sending', 'sent', 'delivered', 'bounced', 'failed', 'suppressed')),
  attempts      integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz,
  last_error    text check (length(last_error) <= 500),
  updated_at    timestamptz not null default now(),
  foreign key (event_id, workspace_id) references bb2.events (id, workspace_id) on delete cascade
);
create index email_deliveries_due_idx on bb2.email_deliveries (next_attempt_at) where state in ('queued', 'failed');

create table bb2.suppressions (
  workspace_id uuid not null references bb2.workspaces (id) on delete cascade,
  email        text not null,
  reason       text not null check (reason in ('opt_out', 'bounce', 'complaint')),
  created_at   timestamptz not null default now(),
  primary key (workspace_id, email)
);

-- ---------------------------------------------------------------- scheduler (database-backed job queue)
create table bb2.jobs (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  event_id      uuid not null,
  kind          text not null check (kind in ('send_reminders', 'close_window', 'escalate_vips', 'send_email')),
  run_at        timestamptz not null,
  state         text not null default 'pending' check (state in ('pending', 'running', 'done', 'failed')),
  locked_until  timestamptz,
  attempts      integer not null default 0,
  dedupe_key    text not null,
  foreign key (event_id, workspace_id) references bb2.events (id, workspace_id) on delete cascade,
  unique (event_id, dedupe_key)
);
create index jobs_due_idx on bb2.jobs (run_at) where state = 'pending';

-- ---------------------------------------------------------------- final report and audit
create table bb2.final_reports (
  event_id      uuid primary key,
  workspace_id  uuid not null,
  report        jsonb not null,
  report_sha256 text not null check (report_sha256 ~ '^[0-9a-f]{64}$'),
  created_at    timestamptz not null default now(),
  foreign key (event_id, workspace_id) references bb2.events (id, workspace_id) on delete cascade
);

create table bb2.audit_log (
  id            bigint generated always as identity primary key,
  workspace_id  uuid,
  actor_kind    text not null check (actor_kind in ('host', 'system', 'guest', 'provider')),
  actor_id      text,
  action        text not null check (length(action) <= 80),
  target_kind   text,
  target_id     text,
  detail        jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);
create index audit_log_ws_time_idx on bb2.audit_log (workspace_id, created_at);

-- ---------------------------------------------------------------- row level security (sketch)
alter table bb2.events enable row level security;
alter table bb2.guests enable row level security;
alter table bb2.messages enable row level security;
-- Every tenant table gets the same shape; shown once for events. app.workspace_id is set per transaction by the server,
-- never by a client, and the application role has no BYPASSRLS and no ownership.
create policy events_isolation on bb2.events
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
-- audit_log is append-only for the application role: INSERT and SELECT granted, UPDATE and DELETE not granted.
