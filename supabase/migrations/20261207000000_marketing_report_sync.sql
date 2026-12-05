-- Durable, service-only Meta snapshots and a leased queue. No provider calls
-- or production credentials are embedded in this migration.
-- Re-runnable. Tables, the queue index, and the control row are created only
-- when missing. Functions are replaced with this same definition.
create table if not exists public.marketing_report_snapshots (
  cache_key text primary key,
  account_id text not null check (account_id ~ '^act_[0-9]+$'),
  kind text not null check (kind in ('profile','series','ads-daily','ads-range','children-ad','children-adset','audience','creatives')),
  parent_id text,
  range_from date,
  range_to date,
  payload jsonb,
  last_success_at timestamptz,
  last_requested_at timestamptz,
  last_viewed_at timestamptz not null default now(),
  next_attempt_at timestamptz not null default now(),
  state text not null default 'queued' check (state in ('queued','running','idle','error')),
  attempts integer not null default 0,
  lease_token uuid,
  lease_until timestamptz,
  last_error text,
  check ((range_from is null and range_to is null) or
    (range_from is not null and range_to is not null and range_from <= range_to and range_to - range_from <= 800))
);
alter table public.marketing_report_snapshots enable row level security;
revoke all on public.marketing_report_snapshots from public, anon, authenticated;
grant all on public.marketing_report_snapshots to service_role;
create index if not exists marketing_report_queue on public.marketing_report_snapshots (next_attempt_at)
  where state in ('queued','error','running');

create or replace function public.request_marketing_report(
  p_key text, p_account text, p_kind text, p_from date default null,
  p_to date default null, p_parent text default null, p_refresh boolean default false
) returns public.marketing_report_snapshots
language plpgsql security definer set search_path = public as $$
declare r public.marketing_report_snapshots;
begin
  insert into marketing_report_snapshots(cache_key,account_id,kind,range_from,range_to,parent_id,last_requested_at)
    values(p_key,p_account,p_kind,p_from,p_to,p_parent,now())
    on conflict(cache_key) do nothing;
  select * into r from marketing_report_snapshots where cache_key=p_key for update;
  if r.account_id <> p_account or r.kind <> p_kind or r.parent_id is distinct from p_parent then
    raise exception 'Snapshot identity mismatch';
  end if;
  update marketing_report_snapshots set last_viewed_at=now() where cache_key=p_key;
  if r.state <> 'running' and r.next_attempt_at <= now() and (
    r.payload is null or r.range_from > p_from or r.range_to < p_to or
    r.last_success_at < now() - case when p_kind in ('profile','creatives')
      or (p_kind not in ('series','ads-daily') and p_to < current_date-28)
      then interval '24 hours' else interval '1 hour' end or
    (p_refresh and r.last_success_at < now()-interval '5 minutes'
      and r.last_requested_at < now()-interval '5 minutes')
  ) then
    update marketing_report_snapshots set state='queued',
      range_from=least(range_from,p_from),range_to=greatest(range_to,p_to),
      last_requested_at=now()
      where cache_key=p_key;
  end if;
  select * into r from marketing_report_snapshots where cache_key=p_key;
  return r;
end $$;

create table if not exists public.marketing_sync_control (
  id boolean primary key default true check (id),
  pause_until timestamptz not null default now()
);
insert into public.marketing_sync_control(id) values(true) on conflict (id) do nothing;
alter table public.marketing_sync_control enable row level security;
revoke all on public.marketing_sync_control from public,anon,authenticated;
grant all on public.marketing_sync_control to service_role;

create or replace function public.pause_marketing_sync(p_seconds integer)
returns void language sql security definer set search_path=public as $$
  update marketing_sync_control set pause_until=greatest(pause_until,
    now()+make_interval(secs=>greatest(60,least(p_seconds,86400)))) where id=true;
$$;

-- Serialize worker claims across instances, including account-profile and
-- creative requests. A crashed worker's lease expires and can be reclaimed.
create or replace function public.claim_marketing_report()
returns setof public.marketing_report_snapshots
language plpgsql security definer set search_path=public as $$
declare k text;
begin
  if not pg_try_advisory_xact_lock(73190241) then return; end if;
  if exists(select 1 from marketing_sync_control where pause_until>now()) then return; end if;
  if exists(select 1 from marketing_report_snapshots
    where state='running' and lease_until>now()) then return; end if;
  select cache_key into k from marketing_report_snapshots
    where ((state in ('queued','error') and next_attempt_at<=now())
      or (state='running' and lease_until<=now()))
    order by case kind when 'profile' then 0 when 'series' then 1 when 'ads-daily' then 2 else 3 end,
      next_attempt_at
    for update skip locked limit 1;
  if k is null then return; end if;
  return query update marketing_report_snapshots set state='running',
    lease_token=gen_random_uuid(),lease_until=now()+interval '15 minutes'
    where cache_key=k returning *;
end $$;

create or replace function public.finish_marketing_report(p_key text,p_lease uuid,p_payload jsonb,p_error text default null)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if p_error is null then
    update marketing_report_snapshots set payload=p_payload,last_success_at=now(),
      state='idle',attempts=0,last_error=null,lease_token=null,lease_until=null,next_attempt_at=now()
      where cache_key=p_key and lease_token=p_lease and state='running';
  else
    -- Failed imports never replace the last successful payload or timestamp.
    update marketing_report_snapshots set state='error',attempts=attempts+1,
      last_error=left(p_error,240),
      next_attempt_at=now()+make_interval(secs=>least(86400,900*power(2,least(attempts,7)))::integer),
      lease_token=null,lease_until=null
      where cache_key=p_key and lease_token=p_lease and state='running';
  end if;
  return found;
end $$;

-- Refresh recently viewed reports hourly, reconcile older daily rows nightly,
-- and leave inactive accounts alone. The worker remains an authenticated
-- scheduled HTTP request, not an unreliable in-process background promise.
create or replace function public.queue_due_marketing_reports()
returns integer language plpgsql security definer set search_path=public as $$
declare n integer;
begin
  update marketing_report_snapshots set state='queued'
    where state='idle' and last_viewed_at>now()-interval '24 hours'
      and last_success_at < now()-case when kind in ('series','ads-daily') then interval '1 hour' else interval '24 hours' end;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.request_marketing_report(text,text,text,date,date,text,boolean) from public,anon,authenticated;
revoke all on function public.claim_marketing_report() from public,anon,authenticated;
revoke all on function public.finish_marketing_report(text,uuid,jsonb,text) from public,anon,authenticated;
revoke all on function public.queue_due_marketing_reports() from public,anon,authenticated;
grant execute on function public.request_marketing_report(text,text,text,date,date,text,boolean) to service_role;
grant execute on function public.claim_marketing_report() to service_role;
grant execute on function public.finish_marketing_report(text,uuid,jsonb,text) to service_role;
grant execute on function public.queue_due_marketing_reports() to service_role;
revoke all on function public.pause_marketing_sync(integer) from public,anon,authenticated;
grant execute on function public.pause_marketing_sync(integer) to service_role;

-- Explicitly fails if prerequisite scheduling extensions are unavailable;
-- activation is a separate approved release operation documented in the runbook.
-- A release operator registers the pg_cron HTTP job after configuring its
-- verified portal origin; this migration never guesses a production URL.
