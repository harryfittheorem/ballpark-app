#!/usr/bin/env python3
"""Isolated, persistent PostgreSQL rehearsal. No shared DB or provider access.

Uses the scheduler's actual migrations and guards, NOT another capacity engine.
Run: python scripts/crm-preview.py [start|stop]
Data lives under ignored generated-artifacts/crm-preview; start is repeatable.
"""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import secrets
import hashlib
from datetime import datetime

ROOT = Path(__file__).resolve().parents[1]
PROFILE = os.environ.get('CRM_REHEARSAL_PROFILE', 'preview')
if not re.fullmatch(r'[a-z][a-z0-9-]{0,32}', PROFILE):
    raise ValueError('Invalid isolated rehearsal profile')
BASE = ROOT / f'generated-artifacts/crm-{PROFILE}'
DATA = BASE / 'data'
SOCKET = '/tmp/clubhouse-crm-pg' if PROFILE == 'preview' else f'/tmp/crm-{PROFILE}-pg'
PORT = '15439'
CALENDAR_UPGRADES = [
    ('20261129000002_crm_lead_calendars.sql', "to_regclass('public.crm_lead_calendars')"),
    ('20261129000003_crm_calendar_staff_reschedule.sql', "to_regprocedure('public.crm_calendar_reschedule(uuid,uuid,timestamptz,uuid)')"),
    ('20261129000004_crm_lead_cancellation_contract.sql', "to_regprocedure('public.crm_lead_execute_reservation(text,jsonb,text)')"),
    ('20261129000005_crm_lead_resource_buffers.sql', "to_regprocedure('public.is_scheduling_resource_free_without_lead_buffers(uuid,uuid,text,timestamptz,timestamptz,uuid,uuid)')"),
    ('20261129000006_crm_calendar_configuration_lock.sql', "obj_description('public.crm_lead_execute(text,jsonb,text)'::regprocedure,'pg_proc')"),
    ('20261129000007_crm_lead_management_duration.sql', "obj_description('public.crm_lead_summary(uuid)'::regprocedure,'pg_proc')"),
    ('20270104000000_coachless_lead_calendars.sql', "obj_description('public.crm_calendar_save(uuid,jsonb)'::regprocedure,'pg_proc')"),
]

def run(*args, **kwargs):
    return subprocess.run(args, check=True, text=True, capture_output=True, **kwargs).stdout

def sql(text):
    return run('psql', '-XqAt', '-h', SOCKET, '-p', PORT, '-U', 'postgres',
               '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', input=text)

def upgrade_calendars():
    """Upgrade an existing private rehearsal, without bootstrap or fixture writes."""
    if not (DATA.exists() and (BASE/'ready').exists()
            and Path(SOCKET, '.s.PGSQL.' + PORT).exists()):
        raise RuntimeError('Calendar upgrade requires an existing running private rehearsal')
    # Fail closed if a stale socket points at another profile or database.
    actual = sql("SELECT current_setting('data_directory');").strip()
    if Path(actual).resolve() != DATA.resolve():
        raise RuntimeError('Calendar upgrade target does not match the private rehearsal profile')
    for name, marker in CALENDAR_UPGRADES:
        if sql(f"SELECT {marker} IS NOT NULL;").strip() == 'f':
            sql((ROOT/'supabase/migrations'/name).read_text())
            print(f'Private calendar schema applied: {name}')
    if sql("SELECT to_regprocedure('public.crm_calendar_snapshot(uuid)') IS NOT NULL;").strip() != 't':
        raise RuntimeError('Private calendar snapshot function is still missing')
    print('Private calendar schema ready; existing data and provider configuration were not reseeded.')

def upgrade_diagnostics():
    """Add private diagnostic storage only; never reseed staging or change routing."""
    if not (DATA.exists() and (BASE/'ready').exists()
            and Path(SOCKET, '.s.PGSQL.' + PORT).exists()):
        raise RuntimeError('Diagnostic upgrade requires an existing running private rehearsal')
    if Path(sql("SELECT current_setting('data_directory');").strip()).resolve() != DATA.resolve():
        raise RuntimeError('Diagnostic target does not match the private rehearsal profile')
    if sql("SELECT to_regclass('public.crm_channel_diagnostics') IS NOT NULL;").strip() == 'f':
        sql((ROOT/'supabase/migrations/20261204235959_crm_channel_diagnostics.sql').read_text())
    if sql("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='crm_google_oauth_states' AND column_name='correlation_id');").strip() == 'f':
        sql((ROOT/'supabase/migrations/20261205000001_crm_channel_oauth_correlation.sql').read_text())
    print('Private diagnostic storage ready; no provider or fixture data changed.')

def upgrade_calling():
    """Install contact-call helpers on the isolated socket only; never reseed."""
    if not Path(SOCKET, '.s.PGSQL.' + PORT).exists():
        raise RuntimeError('Start this isolated CRM profile before upgrading calling')
    if Path(sql("SELECT current_setting('data_directory');").strip()).resolve() != DATA.resolve():
        raise RuntimeError('Calling upgrade target does not match the private rehearsal profile')
    if sql("SELECT to_regprocedure('public.crm_contact_call_start(uuid,uuid,text,integer)') IS NOT NULL;").strip() == 'f':
        sql((ROOT/'scripts/fixtures/crm-contact-calls.sql').read_text())
    installed = sql("SELECT to_regprocedure('public.crm_voice_schema_version()') IS NOT NULL;").strip() == 't'
    if not installed or int(sql("SELECT crm_voice_schema_version();").strip()) < 9:
        # Explicit local socket target, never supabase db push. The calendar
        # service must exist before its thin, exact-thread staff adapter.
        upgrade_calendars()
        for name in ['schema.sql', 'commands.sql', 'events.sql', 'tools.sql', 'setup.sql']:
            sql((ROOT/'scripts/fixtures/crm-voice'/name).read_text())
    print('Isolated contact-call helpers ready; no provider or shared schema changed.')

def start():
    BASE.mkdir(parents=True, exist_ok=True)
    Path(SOCKET).mkdir(mode=0o700, exist_ok=True)
    fresh = not DATA.exists()
    if fresh:
        run('initdb', '-D', str(DATA), '-U', 'postgres', '-A', 'trust', '--no-locale')
    # A sandbox resume can reuse a dead postmaster's PID for a Node process.
    # Never signal that process or reset the database to recover its socket.
    marker = DATA / 'postmaster.pid'
    if marker.exists() and not Path(SOCKET, '.s.PGSQL.' + PORT).exists():
        before = marker.read_bytes()
        pid = before.decode().splitlines()[0]
        proc = Path('/proc') / pid / 'comm'
        name = proc.read_text().strip() if proc.exists() else ''
        owners = []
        for process in Path('/proc').iterdir():
            if not process.name.isdigit():
                continue
            try:
                if (process/'comm').read_text().strip() in ('postgres','postmaster'):
                    owners.append((process/'cmdline').read_bytes())
            except (FileNotFoundError, PermissionError, ProcessLookupError):
                continue
        if name not in ('postgres','postmaster') and not any(str(DATA).encode() in args for args in owners):
            if marker.read_bytes() == before:
                marker.unlink()
    if subprocess.run(['pg_ctl', '-D', str(DATA), 'status'], capture_output=True).returncode:
        run('pg_ctl', '-D', str(DATA), '-l', str(BASE/'postgres.log'), '-o',
            f"-k {SOCKET} -p {PORT} -c listen_addresses=''", '-w', 'start')
    if not (BASE/'ready').exists():
        sql((ROOT/'scripts/fixtures/scheduling.sql').read_text())
        # Exact existing credit function, not a replacement.
        credit=(ROOT/'supabase/migrations/20260616000004_eft_weekly_credits.sql').read_text()
        sql(re.search(r'CREATE OR REPLACE FUNCTION public.deduct_session_credit\(.*?\$\$;', credit, re.S).group())
        for name in ['20261120000010_scheduling_integrity.sql','20261120000015_manual_location_capacity.sql',
                     '20261120000019_dated_capacity_guards.sql','20261120000020_dated_capacity_actions.sql',
                     '20261120000021_location_resources.sql','20261121000000_crm_inquiry_journey.sql',
                     '20261121000001_crm_provider_events.sql']:
            sql((ROOT/'supabase/migrations'/name).read_text())
        sql((ROOT/'scripts/fixtures/crm.sql').read_text())
        (BASE/'ready').write_text('isolated-synthetic-only\n')
    # Incremental local-only upgrade: do not reset an existing rehearsal just
    # because a later staging migration was added. PostgreSQL commits atomically.
    if sql("SELECT to_regprocedure('public.custom_access_token_hook(jsonb)') IS NOT NULL;").strip() == 'f':
        sql((ROOT/'scripts/fixtures/crm-auth.sql').read_text())
        sql((ROOT/'supabase/migrations/20260715000001_fix_hook_super_admin_branch.sql').read_text())
    if sql("SELECT to_regprocedure('public.crm_pilot_status(uuid)') IS NOT NULL;").strip() == 'f':
        sql((ROOT/'supabase/migrations/20261122000000_crm_staff_pilot.sql').read_text())
    if sql("SELECT to_regprocedure('public.crm_pilot_inbound(text,jsonb)') IS NOT NULL;").strip() == 'f':
        sql((ROOT/'supabase/migrations/20261122000001_crm_pilot_provider_evidence.sql').read_text())
    # Ordered, incremental upgrades. The last migration commits each marker.
    if os.environ.get('CRM_REHEARSAL_BASELINE_ONLY') == '1':
        if PROFILE != 'upgrade-check':
            raise RuntimeError('Baseline checkpoint requires the upgrade-check fixture profile')
        print('Isolated legacy CRM checkpoint ready; no external connections.')
        return
    for name, marker in [
        ('20261126000000_crm_suite_core.sql', "to_regclass('public.crm_suite_records')"),
        ('20261126000001_crm_suite_workflows.sql', "to_regprocedure('public.crm_suite_advance(uuid)')"),
        ('20261126000002_crm_suite_actions.sql', "to_regprocedure('public.crm_suite_command(uuid,jsonb)')"),
        ('20261126000003_crm_suite_reports.sql', "to_regprocedure('public.crm_suite_execute(uuid,jsonb)')"),
        ('20261126000004_crm_ingress.sql', "to_regprocedure('public.crm_ingress(text,text,uuid,jsonb)')"),
        # CREATE OR REPLACE-only helper: safely refresh an unshipped definition
        # without resetting any fixture data or replaying table migrations.
        ('20261126000005_crm_import_details.sql', None),
        ('20261126000006_crm_native_projection.sql', "to_regprocedure('public.crm_suite_booking_projection()')"),
        ('20261127000000_crm_self_service_connections.sql', "to_regprocedure('public.crm_connection_setup_version()')"),
        ('20261127000001_crm_google_mailbox.sql', "to_regclass('public.crm_google_mailboxes')"),
        ('20261128000000_crm_contact_experience.sql', "to_regprocedure('public.crm_contact_experience_version()')"),
        ('20261129000000_crm_contacts_lists.sql', "to_regprocedure('public.crm_contacts_snapshot(uuid)')"),
        ('20261129000001_crm_contact_smart_lists.sql', "to_regprocedure('public.crm_contacts_smart_lists_version()')"),
        ('20261204235959_crm_channel_diagnostics.sql', "to_regclass('public.crm_channel_diagnostics')"),
        ('20261205000001_crm_channel_oauth_correlation.sql', "(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='crm_google_oauth_states' AND column_name='correlation_id')"),
    ]:
        if marker is None or sql(f"SELECT {marker} IS NOT NULL;").strip() == 'f':
            sql((ROOT/'supabase/migrations'/name).read_text())
    # Coachless calendars wrap the booking roster helper. The isolated fixture
    # does not install the staff check-in migrations, so provide the renamed
    # helper before 20270104 creates the lead-aware wrapper.
    if sql("SELECT to_regprocedure('public.get_bookings_staff_checkin_roster(timestamptz,timestamptz)') IS NOT NULL;").strip() == 'f':
        if sql("SELECT to_regprocedure('public.get_staff_checkin_roster(timestamptz,timestamptz)') IS NOT NULL;").strip() == 't':
            sql("ALTER FUNCTION public.get_staff_checkin_roster(timestamptz,timestamptz) RENAME TO get_bookings_staff_checkin_roster;")
        else:
            sql("""CREATE FUNCTION public.get_bookings_staff_checkin_roster(p_start timestamptz, p_end timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT '[]'::jsonb;
$$;""")
    if sql("SELECT to_regclass('public.camp_events') IS NOT NULL;").strip() == 'f':
        sql("""CREATE TABLE public.camp_events (
  id uuid PRIMARY KEY,
  offering_category text,
  name text
);
CREATE TABLE public.camp_event_days (
  id uuid PRIMARY KEY,
  event_id uuid,
  day_number integer,
  cage_number integer
);
CREATE TABLE public.camp_roster_entries (
  booking_id uuid,
  day_id uuid
);""")
    upgrade_calendars()
    upgrade_calling()
    # Private-only feature schema. Intentionally excluded from shared auto-push.
    sql((ROOT/'docs/crm-design/sql/google-reviews.sql').read_text())
    # This fixture is intentionally outside shared migrations. The private
    # socket/data-directory checks above must pass before it can be installed.
    sql((ROOT/'scripts/fixtures/crm-contact-workspace.sql').read_text())
    sql((ROOT/'scripts/fixtures/crm-custom-data.sql').read_text())
    sql(f"SET crm.fixture_profile='{PROFILE}';"+(ROOT/'scripts/fixtures/crm-suite.sql').read_text())
    if PROFILE == 'staging' and sql("SELECT EXISTS(SELECT 1 FROM crm_suite_records WHERE kind='stage' AND external_key='fixture-timezone');").strip() == 'f':
        sql("""BEGIN;
        UPDATE locations SET timezone='America/Chicago' WHERE id='20000000-0000-0000-0000-000000000001';
        UPDATE crm_locations SET timezone='America/Chicago',account_sid='AC_SYNTH_FRISCO',
          dispatch_policy='{"start_hour":0,"end_hour":24,"daily_cap":3,"approval":"Synthetic test-only timing; NOT a live location policy"}'
          WHERE location_id='20000000-0000-0000-0000-000000000001';
        -- Non-deferrable uniqueness must not collide with the next fixture slot.
        UPDATE crm_evaluation_openings SET starts_at=starts_at+interval '100 years',ends_at=ends_at+interval '100 years'
          WHERE location_id='20000000-0000-0000-0000-000000000001';
        UPDATE crm_evaluation_openings SET starts_at=starts_at-interval '100 years'+interval '1 hour',ends_at=ends_at-interval '100 years'+interval '1 hour'
          WHERE location_id='20000000-0000-0000-0000-000000000001';
        SELECT crm_suite_record('20000000-0000-0000-0000-000000000001','stage','fixture-timezone',
          '{"reason":"Synthetic Frisco inventory converted once to America/Chicago; existing preview untouched"}'); COMMIT;""")
    access = BASE/'staging-access.json'
    if not access.exists():
        accounts = []
        for suffix, email in [(10,'manager@frisco.staging.test'),(11,'frontdesk@frisco.staging.test'),
                              (12,'frontdesk@other.staging.test'),(13,'corporate@staging.test')]:
            accounts.append({'user_id':f'90000000-0000-0000-0000-{suffix:012d}',
                             'email':email,'password':secrets.token_urlsafe(20)})
        # Local fixture credentials only. Never printed or committed.
        with open(access, 'x', opener=lambda p, f: os.open(p, f, 0o600)) as out:
            json.dump({'key':secrets.token_hex(32),'accounts':accounts},out)
    config=json.loads(access.read_text())
    for account in config['accounts']:
        salt=secrets.token_hex(16)
        digest=hashlib.scrypt(account['password'].encode(),salt=salt.encode(),n=16384,r=8,p=1).hex()
        uid=account['user_id'];email=account['email']
        # Generated controlled fixture fields, not externally supplied SQL.
        sql(f"INSERT INTO crm_staging_accounts(user_id,email,password_hash) VALUES('{uid}','{email}','{salt}:{digest}') ON CONFLICT(user_id) DO NOTHING; SELECT true;")
        # Synthetic UI labels only; leave existing human-edited display names intact.
        label = {'90000000-0000-0000-0000-000000000010':'Frisco Manager (staging)',
                 '90000000-0000-0000-0000-000000000011':'Frisco Front Desk (staging)',
                 '90000000-0000-0000-0000-000000000012':'Other Location Staff (staging)',
                 '90000000-0000-0000-0000-000000000013':'Corporate Reviewer (staging)'}.get(uid)
        if label:
            sql(f"UPDATE auth.users SET raw_user_meta_data=COALESCE(raw_user_meta_data,'{{}}'::jsonb)||jsonb_build_object('full_name','{label}') WHERE id='{uid}' AND NULLIF(raw_user_meta_data->>'full_name','') IS NULL; SELECT true;")
    (BASE/'suite-ready').write_text('isolated-suite-ready\n')
    # Private sales schema and explicit synthetic-data mapping. Never db-push.
    run(sys.executable, str(ROOT/'scripts/crm-sales-upgrade.py'))
    if sql("SELECT to_regclass('public.crm_messaging_attempts') IS NOT NULL;").strip() == 't' and sql("SELECT to_regclass('public.crm_bulk_batches') IS NOT NULL;").strip() == 'f':
        sql((ROOT/'supabase/migrations/20261213000000_crm_bulk_messaging.sql').read_text())
    if sql("SELECT to_regclass('public.crm_lead_forms') IS NOT NULL;").strip() == 'f':
        sql((ROOT/'supabase/migrations/20261214000000_crm_lead_forms.sql').read_text())
    if sql("SELECT to_regclass('public.crm_meta_page_connections') IS NOT NULL;").strip() == 'f':
        sql((ROOT/'supabase/migrations/20261215000000_crm_facebook_lead_ads.sql').read_text())
    if sql("SELECT to_regprocedure('public.crm_normalize_thread_data(jsonb)') IS NOT NULL;").strip() == 'f':
        sql((ROOT/'supabase/migrations/20261216000000_crm_thread_defaults_and_snapshot_hardening.sql').read_text())
    print('Private CRM PostgreSQL ready. Simulation is the default; real staff-only transport requires an approved UI binding. Portal: /crm-staging/login')

if __name__ == '__main__':
    try:
        if len(sys.argv)>1 and sys.argv[1]=='upgrade-calendars':
            upgrade_calendars()
        elif len(sys.argv)>1 and sys.argv[1]=='upgrade-diagnostics':
            upgrade_diagnostics()
        elif len(sys.argv)>1 and sys.argv[1]=='upgrade-calling':
            upgrade_calling()
        elif len(sys.argv)>1 and sys.argv[1]=='stop':
            run('pg_ctl','-D',str(DATA),'-m','fast','-w','stop')
        else:
            if len(sys.argv)>1 and sys.argv[1]=='reset' and BASE.exists():
                subprocess.run(['pg_ctl','-D',str(DATA),'-m','fast','-w','stop'],capture_output=True)
                BASE.rename(BASE.with_name(f'crm-{PROFILE}-archive-'+datetime.now().strftime('%Y%m%d%H%M%S%f')))
            start()
    except subprocess.CalledProcessError as error:
        print(error.stderr, file=sys.stderr)
        sys.exit(1)
