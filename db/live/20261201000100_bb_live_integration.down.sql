-- Rollback for 20261201000100_bb_live_integration.sql. DESTRUCTIVE: it deletes every live event, delivery, inbound reply, reminder record and
-- audit row. Take a backup first. Run it only to undo the migration (for example after a failed rehearsal), never to "reset" a running event.
-- Safety guard: it REFUSES to run while any live event is still active, so a running event cannot be destroyed by accident. Close the events first
-- (POST /api/v1/integrations/events/{id}/close), or, if you truly intend to discard them, edit the guard deliberately. Running it twice is harmless.

do $guard$
declare
  v_active bigint := 0;
begin
  if to_regclass('bb_live.events') is not null then
    execute 'select count(*) from bb_live.events where status = ''active''' into v_active;
    if v_active > 0 then
      raise exception 'ROLLBACK_REFUSED: % active live event(s) exist. Close them first.', v_active;
    end if;
  end if;
end
$guard$;

drop function if exists public.bb_live_heartbeat_get();
drop function if exists public.bb_live_heartbeat_record(bigint, jsonb);
drop function if exists public.bb_live_provider_event_apply(jsonb, jsonb);
drop function if exists public.bb_live_suppression_check(jsonb, bigint);
drop function if exists public.bb_live_delivery_list(text);
drop function if exists public.bb_live_delivery_list_due(bigint, integer);
drop function if exists public.bb_live_delivery_put(jsonb);
drop function if exists public.bb_live_delivery_insert_many(jsonb);
drop function if exists public.bb_live_delivery_get(text);
drop function if exists public.bb_live_delivery_insert(jsonb);
drop function if exists public.bb_live_commit_event(text, integer, jsonb, jsonb);
drop function if exists public.bb_live_create_event(text, text, text, integer, integer, integer, bigint, bigint, jsonb, jsonb);
drop function if exists public.bb_live_list_events(integer);
drop function if exists public.bb_live_get_event(text);
drop schema if exists bb_live cascade;
