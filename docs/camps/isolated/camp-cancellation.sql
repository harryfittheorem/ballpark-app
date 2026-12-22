-- NOT a normal migration (billing-safety holds those). Installed on the shared database 2026-12-22 with the
-- owner's approval. Any other database needs this one file, again only with approval. Safe to run twice.
--
-- Adds: camp_cancellations, cancel_camp(), camp_booking_is_cancelled(), camp_cancellation_ready().
-- Amends, in place, three live booking trigger functions so that a booking of a cancelled camp
-- (a) may be cancelled and (b) does not start family messaging. Each amendment adds one condition
-- to whatever version is installed and stops the whole install if that line is not there.
-- A later migration that redefines guard_camp_booking removes (a); camp_cancellation_ready()
-- then reports false and the portal refuses before asking anyone. Run this file again to restore it.
--
-- Undo (drops the record of which camps were cancelled; cancelled bookings stay cancelled):
--   run camp-cancellation.previous.sql (the three live definitions from before the install), then
--   drop function public.cancel_camp(uuid), public.camp_cancellation_ready(), public.camp_booking_is_cancelled(uuid);
--   drop table public.camp_cancellations;
begin;
set local lock_timeout = '5s';

create table if not exists public.camp_cancellations (
  event_id uuid primary key references public.camp_events(id),
  tenant_id uuid not null references public.tenants(id),
  location_id uuid not null references public.locations(id),
  cancelled_by uuid not null,
  cancelled_at timestamptz not null default now(),
  registered_count integer not null,
  cancelled_booking_count integer not null default 0,
  -- Cages the upcoming days held before they were freed.
  released_cages jsonb not null default '[]'::jsonb
);
alter table public.camp_cancellations enable row level security;
revoke all on public.camp_cancellations from public, anon, authenticated;
grant select on public.camp_cancellations to authenticated;
grant all on public.camp_cancellations to service_role;
drop policy if exists camp_cancellations_staff_read on public.camp_cancellations;
create policy camp_cancellations_staff_read on public.camp_cancellations for select to authenticated
  using (public.can_manage_booking_location(tenant_id, location_id));

-- True only for a roster booking whose day had not ended when its camp was cancelled.
create or replace function public.camp_booking_is_cancelled(p_booking_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.camp_roster_entries r
    join public.camp_event_days d on d.id = r.day_id
    join public.camp_cancellations c on c.event_id = d.event_id
    where r.booking_id = p_booking_id and d.ends_at > c.cancelled_at);
$$;
revoke all on function public.camp_booking_is_cancelled(uuid) from public, anon, authenticated;

do $patch$
declare
  target record;
  definition text;
  patched text;
begin
  for target in select * from (values
    ('public.guard_camp_booking()',
     $re$(NEW\.status\s*=\s*'cancelled'\s+AND\s+OLD\.status\s*<>\s*'cancelled')(\s+THEN)$re$,
     $new$\1 AND NOT public.camp_booking_is_cancelled(OLD.id)\2$new$, true),
    -- CRM workflow triggers on cancelled appointments could message the family without approval.
    ('public.crm_booking_emit_appointment_status_on_update()',
     $re$(IF\s+NEW\.status\s+IS\s+NOT\s+DISTINCT\s+FROM\s+OLD\.status)(\s+THEN)$re$,
     $new$\1 OR public.camp_booking_is_cancelled(NEW.id)\2$new$, false),
    ('public.crm_suite_booking_event()',
     $re$(IF\s+NOT\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+(?:public\.)?crm_evaluation_services\s+WHERE\s+location_id\s*=\s*NEW\.location_id\s+AND\s+session_type_id\s*=\s*NEW\.session_type_id\s*\))(\s+THEN)$re$,
     $new$\1 OR public.camp_booking_is_cancelled(NEW.id)\2$new$, false)
  ) as t(signature, pattern, replacement, required)
  loop
    -- The CRM functions exist only where the CRM is installed.
    if to_regprocedure(target.signature) is null then
      if target.required then raise exception 'camp_cancellation_needs %', target.signature; end if;
      continue;
    end if;
    definition := pg_get_functiondef(to_regprocedure(target.signature));
    if position('camp_booking_is_cancelled' in definition) > 0 then continue; end if;
    patched := regexp_replace(definition, target.pattern, target.replacement, 'i');
    if patched = definition then raise exception 'camp_cancellation_unexpected_definition %', target.signature; end if;
    execute patched;
  end loop;
end
$patch$;

create or replace function public.camp_cancellation_ready()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(position('camp_booking_is_cancelled' in pg_get_functiondef(to_regprocedure('public.guard_camp_booking()'))) > 0, false);
$$;
revoke all on function public.camp_cancellation_ready() from public, anon;
grant execute on function public.camp_cancellation_ready() to authenticated, service_role;

create or replace function public.cancel_camp(p_event_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_event public.camp_events%rowtype;
  v_done public.camp_cancellations%rowtype;
  v_registered integer;
  v_bookings integer;
begin
  select * into v_event from public.camp_events where id = p_event_id;
  -- Same people as archive_camp_draft.
  if not found or coalesce(auth.jwt()->>'app_role', '') not in ('owner', 'admin', 'super_admin')
    or not coalesce(public.can_manage_booking_location(v_event.tenant_id, v_event.location_id), false)
  then raise exception 'PERMISSION_DENIED'; end if;
  -- Checkout fulfilment takes the same lock, so an enrolment lands wholly before or is refused after.
  perform pg_advisory_xact_lock(hashtextextended('booking:' || v_event.tenant_id::text, 0));
  select * into v_event from public.camp_events where id = p_event_id for update;

  select * into v_done from public.camp_cancellations where event_id = p_event_id;
  if found then
    return jsonb_build_object('already_cancelled', true, 'registered', v_done.registered_count,
      'cancelled_bookings', v_done.cancelled_booking_count);
  end if;
  if v_event.status = 'archived' then raise exception 'camp_already_archived'; end if;
  if not exists (select 1 from public.camp_event_days where event_id = p_event_id and ends_at > now())
    then raise exception 'camp_already_finished'; end if;
  select count(*) into v_registered from public.camp_enrollments where event_id = p_event_id;
  if v_registered = 0
    and not exists (select 1 from public.camp_purchase_confirmations where event_id = p_event_id and status = 'confirmed')
    and not exists (select 1 from public.camp_checkout_intents where event_id = p_event_id and status = 'pending')
  then raise exception 'camp_has_no_registrations'; end if;

  insert into public.camp_cancellations (event_id, tenant_id, location_id, cancelled_by, registered_count, released_cages)
  values (p_event_id, v_event.tenant_id, v_event.location_id, auth.uid(), v_registered,
    coalesce((select jsonb_agg(jsonb_build_object('day_id', id, 'day_number', day_number, 'cage_number', cage_number) order by day_number)
      from public.camp_event_days where event_id = p_event_id and ends_at > now() and cage_number is not null), '[]'::jsonb));

  update public.camp_events set status = 'archived', sales_enabled = false, updated_by = auth.uid(),
    updated_at = now(), version = version + 1 where id = p_event_id;

  perform set_config('app.booking_cancellation', 'on', true);
  update public.bookings b set status = 'cancelled', cancelled_at = now(), cancellation_reason = 'Camp cancelled: ' || v_event.name
    from public.camp_roster_entries r join public.camp_event_days d on d.id = r.day_id
    where r.booking_id = b.id and d.event_id = p_event_id and d.ends_at > now() and b.status in ('pending', 'confirmed');
  get diagnostics v_bookings = row_count;
  perform set_config('app.booking_cancellation', 'off', true);

  update public.camp_event_days set cage_number = null where event_id = p_event_id and ends_at > now();
  update public.camp_cancellations set cancelled_booking_count = v_bookings where event_id = p_event_id;
  return jsonb_build_object('already_cancelled', false, 'registered', v_registered, 'cancelled_bookings', v_bookings);
end;
$$;
revoke all on function public.cancel_camp(uuid) from public, anon, service_role;
grant execute on function public.cancel_camp(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
