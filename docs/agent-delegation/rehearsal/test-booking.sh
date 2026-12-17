#!/usr/bin/env bash
# Private socket, disposable database only. Never use a project connection.
set -euo pipefail
cd "$(dirname "$0")"
db=$(mktemp -d)
trap 'pg_ctl -D "$db/data" -m immediate stop >/dev/null || true; rm -rf "$db"' EXIT
initdb -U postgres -A trust -D "$db/data" >/dev/null
pg_ctl -D "$db/data" -o "-h '' -k $db" -l "$db/log" start >/dev/null
m=../../../supabase/migrations
{
cat <<'SQL'
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT '10000000-0000-4000-8000-000000000001'::uuid$$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_build_object('tenant_id',auth.uid(),'app_role','owner')$$;
CREATE FUNCTION can_manage_booking_location(uuid,uuid) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE TABLE bookings(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kid_id uuid,tenant_id uuid,location_id uuid,coach_id uuid,actual_coach_id uuid,session_type_id uuid,scheduled_start timestamptz,scheduled_end timestamptz,status text,cage_number text,notes text,attended_at timestamptz,cancelled_at timestamptz,cancellation_reason text,updated_at timestamptz,session_credit_restored boolean default false);
CREATE TABLE memberships(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kid_id uuid default auth.uid(),tenant_id uuid default auth.uid(),status text default 'active',plan_type text default 'otc',plan_name text,sessions_total int default 4,sessions_remaining int default 4,sessions_per_week int,weekly_period_start date,weekly_sessions_used int,pause_start date,pause_end date,cancel_effective_at timestamptz,started_at timestamptz default now(),created_at timestamptz,updated_at timestamptz);
CREATE TABLE coaches(id uuid,tenant_id uuid,user_id uuid,capabilities jsonb,is_active boolean);
CREATE TABLE kids(id uuid,family_id uuid,points_balance int);
CREATE TABLE families(id uuid,tenant_id uuid,primary_location_id uuid,parent_user_id uuid);
CREATE TABLE session_types(id uuid,tenant_id uuid,type_category text,duration_minutes int,is_active boolean);
CREATE TABLE booking_creation_requests(tenant_id uuid,actor_id uuid,request_id uuid,payload jsonb,booking_id uuid);
CREATE TABLE tenant_config(tenant_id uuid,booking_cancel_window_hours int,booking_cancel_fee_cents int);
CREATE TABLE points_ledger(tenant_id uuid,kid_id uuid,delta int,balance_after int,reason text,reference_id uuid);
INSERT INTO kids VALUES(auth.uid(),auth.uid(),0);
INSERT INTO families VALUES(auth.uid(),auth.uid(),auth.uid(),auth.uid());
INSERT INTO session_types VALUES(auth.uid(),auth.uid(),'private',60,true);
SQL
sed -n '/^CREATE FUNCTION public.create_staff_booking(/,/^\$\$;/p' "$m"/20261120000010_*.sql
sed -n '/^CREATE OR REPLACE FUNCTION public.cancel_booking(/,/^\$\$;/p' "$m"/20260602000004_*.sql
cat "$m"/20261120000013_*.sql "$m"/20261120000026_*.sql "$m"/20261226000000_*.sql booking-credit.sql
cat <<'SQL'
DO $$
DECLARE bid uuid; result jsonb; date_start timestamptz; scenario text;
BEGIN
  FOREACH scenario IN ARRAY ARRAY['timely','late','no_show','completed','undo','expired'] LOOP
    UPDATE memberships SET status='cancelled';
    INSERT INTO memberships DEFAULT VALUES;
    date_start:=now() + CASE WHEN scenario='late' THEN interval '23 hours' ELSE interval '6 days' END;
    bid:=(create_staff_booking(auth.uid(),auth.uid(),auth.uid(),date_start,date_start+interval '1 hour',p_request_id=>gen_random_uuid())->>'id')::uuid;
    ASSERT (SELECT sessions_remaining=3 FROM memberships WHERE status='active');
    IF scenario='expired' THEN UPDATE memberships SET expires_at=now()-interval '1 day'; END IF;
    IF scenario IN ('completed','no_show') THEN UPDATE bookings SET status=scenario WHERE id=bid; END IF;
    IF scenario='undo' THEN
      UPDATE bookings SET status='completed',attended_at=now() WHERE id=bid;
      UPDATE bookings SET status='confirmed',attended_at=NULL WHERE id=bid;
    END IF;
    ASSERT restore_session_credit(bid)<0;
    INSERT INTO memberships(started_at,sessions_remaining) VALUES(now()+interval '1 second',1);
    result:=cancel_booking(bid,NULL,true);
    IF scenario IN ('timely','undo') THEN
      ASSERT result @> '{"credit_restored":true,"sessions_remaining":4}'::jsonb, result::text;
    ELSE ASSERT NOT COALESCE((result->>'credit_restored')::boolean,false); END IF;
    PERFORM cancel_booking(bid,NULL,true);
    ASSERT restore_session_credit(bid)<0;
    ASSERT (SELECT sessions_remaining=1 FROM memberships WHERE started_at>now() AND status='active');
    ASSERT (SELECT sessions_remaining=CASE WHEN scenario IN ('timely','undo') THEN 4 ELSE 3 END FROM memberships WHERE started_at=now() AND status='active');
  END LOOP;
END; $$;
SQL
} | psql -U postgres -X -q -h "$db" -d postgres -v ON_ERROR_STOP=1
