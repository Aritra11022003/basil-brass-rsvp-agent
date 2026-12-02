-- Live integration storage (Resend delivery outbox, inbound RSVP replies, reminder history, audit log).
-- STATUS: written and rehearsed ONLY against an in-process PostgreSQL (tests/integration/live-store-pglite.test.ts). It has NOT been applied to
-- any Supabase project. Apply it deliberately, after review, to the project database (see docs/integrations/RESEND-AND-INBOUND-RSVP.md).
--
-- Design: all tables live in the private schema bb_live, which is not exposed through the Supabase API. The server reaches them only through the
-- functions public.bb_live_*, which are SECURITY DEFINER, pin their search_path, and may be executed ONLY by service_role (the key that stays on the
-- server). anon and authenticated have no privilege on the tables or the functions. Row level security is enabled on every table with no policies.
-- This is a separate track from db/migrations (the M2 bb schema and its generator): nothing here touches the bb schema.

create schema if not exists bb_live;
-- Nobody but the owner can even see into the schema: the platform roles are named explicitly, not only PUBLIC.
revoke all on schema bb_live from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------------------------------------------ helpers
create function bb_live.ms_to_ts(p_ms bigint) returns timestamptz
  language sql immutable set search_path = pg_catalog, pg_temp
as $fn$ select pg_catalog.to_timestamp(p_ms / 1000.0) $fn$;

create function bb_live.ts_to_ms(p_ts timestamptz) returns bigint
  language sql immutable set search_path = pg_catalog, pg_temp
as $fn$ select pg_catalog.round(extract(epoch from p_ts) * 1000)::bigint $fn$;

-- ------------------------------------------------------------------------------------------------------------------ events and roster
-- `state` is the RSVP engine's own snapshot (guests' mutable status, party sizes and the message history). The columns beside it carry what the
-- database must enforce or query: identity, configuration, window, status and the compare-and-swap `version`.
create table bb_live.events (
  id                    uuid        primary key default gen_random_uuid(),
  event_ref             text        not null unique check (length(event_ref) between 1 and 64),
  name                  text        not null check (length(name) between 1 and 300),
  host_email            text        not null check (length(host_email) between 3 and 254),
  venue_capacity        integer     not null check (venue_capacity > 0),
  reminder_gap_minutes  integer     not null check (reminder_gap_minutes > 0),
  rsvp_window_minutes   integer     not null check (rsvp_window_minutes > 0),
  status                text        not null default 'active' check (status in ('active', 'closed')),
  activated_at          timestamptz not null,
  window_ends_at        timestamptz not null,
  closed_at             timestamptz,
  version               integer     not null default 1 check (version >= 1),
  state                 jsonb       not null check (jsonb_typeof(state) = 'object'),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint events_closed_matches_status check ((status = 'closed') = (closed_at is not null)),
  constraint events_window_after_activation check (window_ends_at > activated_at)
);

-- The roster as imported: identity only. Mutable RSVP fields stay in events.state so they are stored once.
create table bb_live.guests (
  id         uuid    primary key default gen_random_uuid(),
  event_id   uuid    not null references bb_live.events (id) on delete cascade,
  guest_ref  text    not null check (length(guest_ref) between 1 and 64),
  name       text    not null check (length(name) between 1 and 300),
  email      text    not null check (length(email) between 3 and 254),
  vip        boolean not null default false,
  sheet_row  integer check (sheet_row >= 1),
  constraint guests_event_ref_key unique (event_id, guest_ref)
);
create index guests_event_email_idx on bb_live.guests (event_id, lower(email));

-- ------------------------------------------------------------------------------------------------------------------ inbound replies
-- One row per inbound email, unique per event: the same message id can never be processed twice.
create table bb_live.inbound_messages (
  id               uuid        primary key default gen_random_uuid(),
  event_id         uuid        not null references bb_live.events (id) on delete cascade,
  message_id       text        not null check (length(message_id) between 1 and 255),
  guest_ref        text,
  outcome_ok       boolean     not null,
  outcome_code     text        not null check (length(outcome_code) <= 100),
  outcome_message  text        not null check (length(outcome_message) <= 500),
  processed_at     timestamptz not null,
  constraint inbound_event_message_key unique (event_id, message_id),
  constraint inbound_guest_fk foreign key (event_id, guest_ref) references bb_live.guests (event_id, guest_ref)
);

-- ------------------------------------------------------------------------------------------------------------------ delivery outbox
-- One row per outbound message. `key` is the idempotency key sent to the email provider and is unique. Timestamps are UTC (timestamptz).
create table bb_live.deliveries (
  id                   uuid        primary key default gen_random_uuid(),
  event_id             uuid        not null references bb_live.events (id) on delete cascade,
  key                  text        not null unique check (length(key) between 3 and 200),
  message_id           integer     not null check (message_id >= 1),
  guest_ref            text,
  kind                 text        not null check (kind in ('invitation', 'reminder', 'clarification', 'acknowledgement', 'host_notification',
                                                           'waitlist', 'final_headcount', 'reply', 'rejected_reply')),
  address              text        not null check (length(address) <= 254),
  subject              text        not null check (length(subject) <= 500),
  body                 text        not null check (length(body) <= 20000),
  state                text        not null check (state in ('queued', 'sending', 'sent', 'simulated', 'failed', 'suppressed')),
  attempts             integer     not null default 0 check (attempts >= 0),
  due_at               timestamptz not null,
  last_error           text        check (length(last_error) <= 500),
  provider_message_id  text        check (length(provider_message_id) <= 200),
  created_at           timestamptz not null,
  updated_at           timestamptz not null,
  constraint deliveries_event_message_key unique (event_id, message_id),
  constraint deliveries_guest_fk foreign key (event_id, guest_ref) references bb_live.guests (event_id, guest_ref)
);
create index deliveries_due_idx on bb_live.deliveries (due_at) where state in ('queued', 'sending');

-- ------------------------------------------------------------------------------------------------------------------ reminder history
-- At most two reminders per guest, enforced by the database as well as by the engine.
create table bb_live.reminder_history (
  id          uuid        primary key default gen_random_uuid(),
  event_id    uuid        not null references bb_live.events (id) on delete cascade,
  guest_ref   text        not null,
  round       smallint    not null check (round between 1 and 2),
  message_id  integer     not null,
  sent_at     timestamptz not null,
  constraint reminder_event_guest_round_key unique (event_id, guest_ref, round),
  constraint reminder_guest_fk foreign key (event_id, guest_ref) references bb_live.guests (event_id, guest_ref)
);

-- ------------------------------------------------------------------------------------------------------------------ audit log
-- Append-only. Holds ids, codes and counts only: no guest addresses and no reply text.
create table bb_live.audit_log (
  id         bigint      generated always as identity primary key,
  at         timestamptz not null default now(),
  event_id   uuid,
  action     text        not null check (action in ('event_created', 'inbound_processed', 'reminders_recorded', 'event_closed', 'suppression_added')),
  guest_ref  text,
  detail     text        check (length(detail) <= 300)
);
create index audit_log_event_idx on bb_live.audit_log (event_id, at);

-- ------------------------------------------------------------------------------------------------------------------ suppression
-- Addresses that must receive no further email, across every event. A hard bounce, a complaint or a provider-side suppression is PERMANENT (until_at is
-- null). Repeated soft bounces suppress an address TEMPORARILY (until_at set) and the suppression expires by itself. Keyed by the lower-cased address.
create table bb_live.suppressions (
  address_key  text        primary key check (length(address_key) between 3 and 254 and address_key = lower(address_key)),
  kind         text        not null check (kind in ('hard_bounce', 'complaint', 'provider_suppressed', 'soft_bounce_limit')),
  reason       text        not null check (length(reason) <= 300),
  until_at     timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint suppressions_soft_is_temporary check ((kind = 'soft_bounce_limit') = (until_at is not null))
);

-- One row per provider webhook delivery, keyed by the provider's event id: a retried webhook is applied once.
create table bb_live.provider_events (
  provider_event_id    text        primary key check (length(provider_event_id) between 1 and 200),
  event_type           text        not null check (event_type in ('hard_bounce', 'soft_bounce', 'complaint', 'suppressed', 'note')),
  provider_message_id  text       check (length(provider_message_id) <= 200),
  address_count        integer     not null default 0 check (address_count >= 0),
  occurred_at          timestamptz not null,
  received_at          timestamptz not null default now(),
  detail               text        check (length(detail) <= 300)
);

-- Soft-bounce strikes, counted inside a window to decide when an address is suppressed for a while.
create table bb_live.soft_bounces (
  id                 uuid        primary key default gen_random_uuid(),
  address_key        text        not null check (length(address_key) between 3 and 254),
  at                 timestamptz not null,
  provider_event_id  text        not null references bb_live.provider_events (provider_event_id) on delete cascade,
  constraint soft_bounces_event_address_key unique (provider_event_id, address_key)
);
create index soft_bounces_address_idx on bb_live.soft_bounces (address_key, at);

-- One row: when the external scheduler last called the tick endpoint, and what that call did. The dashboard warns when it goes stale.
create table bb_live.scheduler_heartbeat (
  id        smallint    primary key default 1 check (id = 1),
  last_at   timestamptz not null,
  summary   jsonb       not null check (jsonb_typeof(summary) = 'object')
);

create function bb_live.suppression_rank(p_kind text) returns integer
  language sql immutable set search_path = pg_catalog, pg_temp
as $fn$
  select case p_kind when 'complaint' then 4 when 'hard_bounce' then 3 when 'provider_suppressed' then 2 else 1 end
$fn$;

create function bb_live.audit_log_immutable() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp
as $fn$
begin
  raise exception 'bb_live.audit_log is append-only';
end
$fn$;
create trigger audit_log_no_change before update or delete on bb_live.audit_log
  for each row execute function bb_live.audit_log_immutable();

-- ------------------------------------------------------------------------------------------------------------------ access
alter table bb_live.events enable row level security;
alter table bb_live.guests enable row level security;
alter table bb_live.inbound_messages enable row level security;
alter table bb_live.deliveries enable row level security;
alter table bb_live.reminder_history enable row level security;
alter table bb_live.audit_log enable row level security;
alter table bb_live.suppressions enable row level security;
alter table bb_live.provider_events enable row level security;
alter table bb_live.soft_bounces enable row level security;
alter table bb_live.scheduler_heartbeat enable row level security;
-- No policies on purpose: nothing but the functions below can read or write these tables.
revoke all on all tables in schema bb_live from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------------------------------------------ events
create function public.bb_live_get_event(p_ref text) returns jsonb
  language sql stable security definer set search_path = pg_catalog, pg_temp
as $fn$
  select pg_catalog.jsonb_build_object(
    'version', e.version,
    'state', e.state,
    'processed', coalesce((
      select pg_catalog.jsonb_object_agg(m.message_id, pg_catalog.jsonb_build_object(
        'at', bb_live.ts_to_ms(m.processed_at),
        'outcome', pg_catalog.jsonb_build_object('ok', m.outcome_ok, 'code', m.outcome_code, 'message', m.outcome_message),
        'guestId', m.guest_ref))
      from bb_live.inbound_messages m where m.event_id = e.id), '{}'::jsonb))
  from bb_live.events e where e.event_ref = p_ref
$fn$;

-- The events list for the dashboard: columns only (no event state, no guest details), newest first.
create function public.bb_live_list_events(p_limit integer) returns jsonb
  language sql stable security definer set search_path = pg_catalog, pg_temp
as $fn$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'eventId', e.event_ref, 'name', e.name, 'status', e.status,
    'activatedAt', bb_live.ts_to_ms(e.activated_at), 'windowEndsAt', bb_live.ts_to_ms(e.window_ends_at),
    'closedAt', bb_live.ts_to_ms(e.closed_at),
    'guests', (select pg_catalog.count(*) from bb_live.guests g where g.event_id = e.id)) order by e.activated_at desc), '[]'::jsonb)
  from (select * from bb_live.events order by activated_at desc limit greatest(1, least(p_limit, 200))) e
$fn$;

create function public.bb_live_create_event(
  p_ref text, p_name text, p_host_email text, p_capacity integer, p_gap_minutes integer, p_window_minutes integer,
  p_activated_ms bigint, p_window_ends_ms bigint, p_state jsonb, p_guests jsonb
) returns boolean
  language plpgsql volatile security definer set search_path = pg_catalog, pg_temp
as $fn$
declare
  v_id uuid;
begin
  insert into bb_live.events (event_ref, name, host_email, venue_capacity, reminder_gap_minutes, rsvp_window_minutes,
                              activated_at, window_ends_at, state)
  values (p_ref, p_name, p_host_email, p_capacity, p_gap_minutes, p_window_minutes,
          bb_live.ms_to_ts(p_activated_ms), bb_live.ms_to_ts(p_window_ends_ms), p_state)
  on conflict (event_ref) do nothing
  returning id into v_id;
  if v_id is null then
    return false;
  end if;
  insert into bb_live.guests (event_id, guest_ref, name, email, vip, sheet_row)
  select v_id, g->>'guestId', g->>'name', g->>'email', coalesce((g->>'vip')::boolean, false), nullif(g->>'rowNumber', '')::integer
  from pg_catalog.jsonb_array_elements(p_guests) g;
  insert into bb_live.audit_log (event_id, action, detail)
  values (v_id, 'event_created', 'guests=' || pg_catalog.jsonb_array_length(p_guests)::text);
  return true;
end
$fn$;

-- The one write path for an event: a compare-and-swap on `version`, in one transaction with the inbound-reply, reminder and audit rows that
-- belong to the same change. Returns false when the caller's version is stale, so the caller re-reads and retries. A closed event can never be reopened.
create function public.bb_live_commit_event(p_ref text, p_expected integer, p_state jsonb, p_processed jsonb) returns boolean
  language plpgsql volatile security definer set search_path = pg_catalog, pg_temp
as $fn$
declare
  v_ev bb_live.events%rowtype;
  v_closed boolean := coalesce((p_state->>'closed')::boolean, false);
begin
  select * into v_ev from bb_live.events where event_ref = p_ref for update;
  if not found or v_ev.version <> p_expected then
    return false;
  end if;
  if v_ev.status = 'closed' and not v_closed then
    raise exception 'EVENT_REOPEN_FORBIDDEN' using errcode = 'P0001';
  end if;

  update bb_live.events
     set version = p_expected + 1,
         state = p_state,
         status = case when v_closed then 'closed' else 'active' end,
         closed_at = case when v_closed
                          then coalesce(v_ev.closed_at, bb_live.ms_to_ts(nullif(p_state->>'closedAt', '')::bigint), pg_catalog.now())
                          else null end,
         updated_at = pg_catalog.now()
   where id = v_ev.id;

  with ins as (
    insert into bb_live.inbound_messages (event_id, message_id, guest_ref, outcome_ok, outcome_code, outcome_message, processed_at)
    select v_ev.id, t.k, nullif(t.e->>'guestId', ''), coalesce((t.e#>>'{outcome,ok}')::boolean, false),
           pg_catalog.left(coalesce(t.e#>>'{outcome,code}', ''), 100), pg_catalog.left(coalesce(t.e#>>'{outcome,message}', ''), 500),
           bb_live.ms_to_ts((t.e->>'at')::bigint)
    from pg_catalog.jsonb_each(coalesce(p_processed, '{}'::jsonb)) as t(k, e)
    on conflict (event_id, message_id) do nothing
    returning guest_ref, outcome_code)
  insert into bb_live.audit_log (event_id, action, guest_ref, detail)
  select v_ev.id, 'inbound_processed', guest_ref, outcome_code from ins;

  with ins as (
    insert into bb_live.reminder_history (event_id, guest_ref, round, message_id, sent_at)
    select v_ev.id, r.guest_ref, r.round, r.mid, r.sent_at
    from (
      select m->>'guestId' as guest_ref, (m->>'id')::integer as mid, bb_live.ms_to_ts((m->>'at')::bigint) as sent_at,
             (pg_catalog.row_number() over (partition by m->>'guestId' order by (m->>'id')::integer))::smallint as round
      from pg_catalog.jsonb_array_elements(coalesce(p_state->'messages', '[]'::jsonb)) m
      where m->>'kind' = 'reminder' and m->>'direction' = 'outbound' and m->>'guestId' is not null
    ) r
    on conflict (event_id, guest_ref, round) do nothing
    returning guest_ref)
  insert into bb_live.audit_log (event_id, action, guest_ref, detail)
  select v_ev.id, 'reminders_recorded', guest_ref, 'reminder recorded' from ins;

  if v_closed and v_ev.status = 'active' then
    insert into bb_live.audit_log (event_id, action, detail) values (v_ev.id, 'event_closed', 'closed');
  end if;
  return true;
end
$fn$;

-- ------------------------------------------------------------------------------------------------------------------ deliveries
create function bb_live.delivery_json(d bb_live.deliveries) returns jsonb
  language sql stable security definer set search_path = pg_catalog, pg_temp
as $fn$
  select pg_catalog.jsonb_build_object(
    'key', d.key,
    'eventId', (select e.event_ref from bb_live.events e where e.id = d.event_id),
    'messageId', d.message_id, 'guestId', d.guest_ref, 'kind', d.kind, 'to', d.address, 'subject', d.subject, 'body', d.body,
    'state', d.state, 'attempts', d.attempts, 'dueAt', bb_live.ts_to_ms(d.due_at), 'lastError', d.last_error,
    'providerMessageId', d.provider_message_id, 'createdAt', bb_live.ts_to_ms(d.created_at), 'updatedAt', bb_live.ts_to_ms(d.updated_at))
$fn$;

create function public.bb_live_delivery_insert(p jsonb) returns boolean
  language plpgsql volatile security definer set search_path = pg_catalog, pg_temp
as $fn$
declare
  v_event uuid;
  v_id uuid;
begin
  select id into v_event from bb_live.events where event_ref = p->>'eventId';
  if v_event is null then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  insert into bb_live.deliveries (event_id, key, message_id, guest_ref, kind, address, subject, body, state, attempts, due_at, created_at, updated_at)
  values (v_event, p->>'key', (p->>'messageId')::integer, nullif(p->>'guestId', ''), p->>'kind', p->>'to', p->>'subject', p->>'body',
          p->>'state', coalesce((p->>'attempts')::integer, 0), bb_live.ms_to_ts((p->>'dueAt')::bigint),
          bb_live.ms_to_ts((p->>'createdAt')::bigint), bb_live.ms_to_ts((p->>'updatedAt')::bigint))
  on conflict do nothing
  returning id into v_id;
  return v_id is not null;
end
$fn$;

-- Inserts many deliveries in one call (an event with hundreds of guests is activated in one round trip). Existing keys are skipped.
-- Returns how many rows were inserted. An unknown event or guest rejects the whole batch.
create function public.bb_live_delivery_insert_many(p jsonb) returns integer
  language plpgsql volatile security definer set search_path = pg_catalog, pg_temp
as $fn$
declare
  v_n integer;
begin
  if exists (select 1 from pg_catalog.jsonb_array_elements(p) r
              where not exists (select 1 from bb_live.events e where e.event_ref = r->>'eventId')) then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  with ins as (
    insert into bb_live.deliveries (event_id, key, message_id, guest_ref, kind, address, subject, body, state, attempts, due_at, created_at, updated_at)
    select e.id, r->>'key', (r->>'messageId')::integer, nullif(r->>'guestId', ''), r->>'kind', r->>'to', r->>'subject', r->>'body',
           r->>'state', coalesce((r->>'attempts')::integer, 0), bb_live.ms_to_ts((r->>'dueAt')::bigint),
           bb_live.ms_to_ts((r->>'createdAt')::bigint), bb_live.ms_to_ts((r->>'updatedAt')::bigint)
    from pg_catalog.jsonb_array_elements(p) r join bb_live.events e on e.event_ref = r->>'eventId'
    on conflict do nothing
    returning 1)
  select pg_catalog.count(*)::integer into v_n from ins;
  return v_n;
end
$fn$;

create function public.bb_live_delivery_get(p_key text) returns jsonb
  language sql stable security definer set search_path = pg_catalog, pg_temp
as $fn$
  select bb_live.delivery_json(d) from bb_live.deliveries d where d.key = p_key
$fn$;

-- Compare-and-swap on the attempt counter. Claiming ('sending') must be exactly one attempt ahead of the stored row, so when two workers race for
-- the same message only one claim succeeds. Any other write must carry the claimed attempt count, and a finished record (sent, simulated, failed,
-- suppressed) can never be changed again. Returns false when the write did not apply.
create function public.bb_live_delivery_put(p jsonb) returns boolean
  language plpgsql volatile security definer set search_path = pg_catalog, pg_temp
as $fn$
declare
  v_state text := p->>'state';
  v_attempts integer := (p->>'attempts')::integer;
  v_rows integer;
begin
  update bb_live.deliveries d
     set state = v_state,
         attempts = v_attempts,
         due_at = bb_live.ms_to_ts((p->>'dueAt')::bigint),
         last_error = pg_catalog.left(p->>'lastError', 500),
         provider_message_id = pg_catalog.left(p->>'providerMessageId', 200),
         updated_at = bb_live.ms_to_ts((p->>'updatedAt')::bigint)
   where d.key = p->>'key'
     and d.state in ('queued', 'sending')
     and ((v_state = 'sending' and d.attempts = v_attempts - 1) or (v_state <> 'sending' and d.attempts = v_attempts));
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$fn$;

create function public.bb_live_delivery_list_due(p_now_ms bigint, p_limit integer) returns jsonb
  language sql stable security definer set search_path = pg_catalog, pg_temp
as $fn$
  select coalesce(pg_catalog.jsonb_agg(bb_live.delivery_json(d) order by d.due_at, d.message_id), '[]'::jsonb)
  from (select * from bb_live.deliveries
         where state in ('queued', 'sending') and due_at <= bb_live.ms_to_ts(p_now_ms)
         order by due_at, message_id
         limit greatest(1, least(p_limit, 500))) d
$fn$;

create function public.bb_live_delivery_list(p_event_ref text) returns jsonb
  language sql stable security definer set search_path = pg_catalog, pg_temp
as $fn$
  select coalesce(pg_catalog.jsonb_agg(bb_live.delivery_json(d) order by d.message_id), '[]'::jsonb)
  from bb_live.deliveries d join bb_live.events e on e.id = d.event_id
  where e.event_ref = p_event_ref
$fn$;

-- ------------------------------------------------------------------------------------------------------------------ suppression functions
-- Which of the given addresses may NOT be emailed right now (permanent suppressions, and temporary ones that have not expired).
create function public.bb_live_suppression_check(p_addresses jsonb, p_now_ms bigint) returns jsonb
  language sql stable security definer set search_path = pg_catalog, pg_temp
as $fn$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'address', s.address_key, 'kind', s.kind, 'reason', s.reason, 'untilMs', bb_live.ts_to_ms(s.until_at))), '[]'::jsonb)
  from bb_live.suppressions s
  where s.address_key in (select pg_catalog.lower(pg_catalog.btrim(x)) from pg_catalog.jsonb_array_elements_text(p_addresses) x)
    and (s.until_at is null or s.until_at > bb_live.ms_to_ts(p_now_ms))
$fn$;

-- Applies one provider webhook event exactly once (a retried delivery of the same event id changes nothing).
--   p       {id, type: hard_bounce | soft_bounce | complaint | suppressed | note, addresses: [..], providerMessageId, at (ms), detail}
--   p_policy {limit, windowMs, suppressMs}: this many soft bounces inside windowMs suppress the address for suppressMs
-- Hard bounces, complaints and provider suppressions suppress permanently and are never downgraded. A permanent suppression is never made temporary.
create function public.bb_live_provider_event_apply(p jsonb, p_policy jsonb) returns jsonb
  language plpgsql volatile security definer set search_path = pg_catalog, pg_temp
as $fn$
declare
  v_type text := p->>'type';
  v_at timestamptz := bb_live.ms_to_ts((p->>'at')::bigint);
  v_limit integer := (p_policy->>'limit')::integer;
  v_window bigint := (p_policy->>'windowMs')::bigint;
  v_for bigint := (p_policy->>'suppressMs')::bigint;
  v_new text;
  v_addr text;
  v_kind text;
  v_strikes integer;
  v_results jsonb := '[]'::jsonb;
  v_rows integer;
begin
  insert into bb_live.provider_events (provider_event_id, event_type, provider_message_id, address_count, occurred_at, detail)
  values (p->>'id', v_type, nullif(p->>'providerMessageId', ''), pg_catalog.jsonb_array_length(coalesce(p->'addresses', '[]'::jsonb)), v_at,
          pg_catalog.left(p->>'detail', 300))
  on conflict (provider_event_id) do nothing
  returning provider_event_id into v_new;
  if v_new is null then
    return pg_catalog.jsonb_build_object('duplicate', true, 'results', '[]'::jsonb);
  end if;

  for v_addr in select pg_catalog.lower(pg_catalog.btrim(x)) from pg_catalog.jsonb_array_elements_text(coalesce(p->'addresses', '[]'::jsonb)) x loop
    if pg_catalog.length(v_addr) < 3 or pg_catalog.length(v_addr) > 254 then
      continue;
    end if;
    if v_type in ('hard_bounce', 'complaint', 'suppressed') then
      v_kind := case v_type when 'complaint' then 'complaint' when 'hard_bounce' then 'hard_bounce' else 'provider_suppressed' end;
      insert into bb_live.suppressions (address_key, kind, reason, until_at)
      values (v_addr, v_kind, pg_catalog.left(coalesce(p->>'detail', v_kind), 300), null)
      on conflict (address_key) do update
        set kind = case when bb_live.suppression_rank(excluded.kind) > bb_live.suppression_rank(bb_live.suppressions.kind) then excluded.kind else bb_live.suppressions.kind end,
            reason = case when bb_live.suppression_rank(excluded.kind) > bb_live.suppression_rank(bb_live.suppressions.kind) then excluded.reason else bb_live.suppressions.reason end,
            until_at = null,
            updated_at = pg_catalog.now();
      insert into bb_live.audit_log (action, detail) values ('suppression_added', v_kind);
      v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('address', v_addr, 'action', 'suppressed_permanent', 'kind', v_kind));
    elsif v_type = 'soft_bounce' then
      insert into bb_live.soft_bounces (address_key, at, provider_event_id) values (v_addr, v_at, p->>'id') on conflict do nothing;
      select pg_catalog.count(*)::integer into v_strikes from bb_live.soft_bounces b
       where b.address_key = v_addr and b.at <= v_at and b.at > v_at - pg_catalog.make_interval(secs => v_window / 1000.0);
      if v_strikes >= v_limit then
        insert into bb_live.suppressions (address_key, kind, reason, until_at)
        values (v_addr, 'soft_bounce_limit', 'repeated soft bounces', v_at + pg_catalog.make_interval(secs => v_for / 1000.0))
        on conflict (address_key) do update
          set until_at = greatest(bb_live.suppressions.until_at, excluded.until_at), updated_at = pg_catalog.now()
          where bb_live.suppressions.until_at is not null;
        get diagnostics v_rows = row_count;
        if v_rows > 0 then
          insert into bb_live.audit_log (action, detail) values ('suppression_added', 'soft_bounce_limit');
        end if;
        v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('address', v_addr, 'action', 'suppressed_temporary', 'kind', 'soft_bounce_limit', 'strikes', v_strikes));
      else
        v_results := v_results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('address', v_addr, 'action', 'soft_strike', 'strikes', v_strikes));
      end if;
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('duplicate', false, 'results', v_results);
end
$fn$;

create function public.bb_live_heartbeat_record(p_at_ms bigint, p_summary jsonb) returns boolean
  language sql volatile security definer set search_path = pg_catalog, pg_temp
as $fn$
  insert into bb_live.scheduler_heartbeat (id, last_at, summary) values (1, bb_live.ms_to_ts(p_at_ms), p_summary)
  on conflict (id) do update set last_at = excluded.last_at, summary = excluded.summary
  returning true
$fn$;

create function public.bb_live_heartbeat_get() returns jsonb
  language sql stable security definer set search_path = pg_catalog, pg_temp
as $fn$
  select pg_catalog.jsonb_build_object('at', bb_live.ts_to_ms(h.last_at), 'summary', h.summary) from bb_live.scheduler_heartbeat h where h.id = 1
$fn$;

-- ------------------------------------------------------------------------------------------------------------------ privileges
revoke all on function bb_live.delivery_json(bb_live.deliveries) from public;
revoke all on function bb_live.ms_to_ts(bigint) from public;
revoke all on function bb_live.ts_to_ms(timestamptz) from public;
revoke all on function bb_live.audit_log_immutable() from public;
revoke all on function bb_live.suppression_rank(text) from public;
revoke all on function public.bb_live_get_event(text) from public, anon, authenticated;
revoke all on function public.bb_live_list_events(integer) from public, anon, authenticated;
revoke all on function public.bb_live_create_event(text, text, text, integer, integer, integer, bigint, bigint, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.bb_live_commit_event(text, integer, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.bb_live_delivery_insert(jsonb) from public, anon, authenticated;
revoke all on function public.bb_live_delivery_insert_many(jsonb) from public, anon, authenticated;
revoke all on function public.bb_live_delivery_get(text) from public, anon, authenticated;
revoke all on function public.bb_live_suppression_check(jsonb, bigint) from public, anon, authenticated;
revoke all on function public.bb_live_provider_event_apply(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.bb_live_heartbeat_record(bigint, jsonb) from public, anon, authenticated;
revoke all on function public.bb_live_heartbeat_get() from public, anon, authenticated;
revoke all on function public.bb_live_delivery_put(jsonb) from public, anon, authenticated;
revoke all on function public.bb_live_delivery_list_due(bigint, integer) from public, anon, authenticated;
revoke all on function public.bb_live_delivery_list(text) from public, anon, authenticated;
grant execute on function public.bb_live_get_event(text) to service_role;
grant execute on function public.bb_live_list_events(integer) to service_role;
grant execute on function public.bb_live_create_event(text, text, text, integer, integer, integer, bigint, bigint, jsonb, jsonb) to service_role;
grant execute on function public.bb_live_commit_event(text, integer, jsonb, jsonb) to service_role;
grant execute on function public.bb_live_delivery_insert(jsonb) to service_role;
grant execute on function public.bb_live_delivery_insert_many(jsonb) to service_role;
grant execute on function public.bb_live_delivery_get(text) to service_role;
grant execute on function public.bb_live_suppression_check(jsonb, bigint) to service_role;
grant execute on function public.bb_live_provider_event_apply(jsonb, jsonb) to service_role;
grant execute on function public.bb_live_heartbeat_record(bigint, jsonb) to service_role;
grant execute on function public.bb_live_heartbeat_get() to service_role;
grant execute on function public.bb_live_delivery_put(jsonb) to service_role;
grant execute on function public.bb_live_delivery_list_due(bigint, integer) to service_role;
grant execute on function public.bb_live_delivery_list(text) to service_role;
