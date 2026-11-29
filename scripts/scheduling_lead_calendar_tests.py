"""CRM adapter checks against the complete current scheduling contract."""
import json
from pathlib import Path
import uuid


def run_lead_calendar_tests(sql, tenant, location, kid, coach):
    root = Path(__file__).resolve().parents[1]
    sql((root / 'scripts/fixtures/crm-auth.sql').read_text())
    sql((root / 'supabase/migrations/20260715000001_fix_hook_super_admin_branch.sql').read_text())
    for name in [
        '20261121000000_crm_inquiry_journey.sql',
        '20261121000001_crm_provider_events.sql',
        '20261122000000_crm_staff_pilot.sql',
        '20261122000001_crm_pilot_provider_evidence.sql',
        '20261126000000_crm_suite_core.sql',
        '20261126000001_crm_suite_workflows.sql',
        '20261126000002_crm_suite_actions.sql',
        '20261126000003_crm_suite_reports.sql',
        '20261129000002_crm_lead_calendars.sql',
        '20261129000003_crm_calendar_staff_reschedule.sql',
        '20261129000004_crm_lead_cancellation_contract.sql',
        '20261129000005_crm_lead_resource_buffers.sql',
        '20261129000006_crm_calendar_configuration_lock.sql',
        '20261129000007_crm_lead_management_duration.sql',
    ]:
        sql((root / 'supabase/migrations' / name).read_text())
    service = '60000000-0000-0000-0000-000000000001'
    # Dedicated far-future window and synthetic resource, no live policy.
    sql(f"""INSERT INTO crm_locations(location_id,tenant_id,timezone) VALUES('{location}','{tenant}','UTC');
        INSERT INTO crm_evaluation_services VALUES('{location}','{tenant}','{service}');
        UPDATE locations SET timezone='UTC' WHERE id='{location}';
        INSERT INTO scheduling_resources(tenant_id,location_id,cage_number,purpose) VALUES('{tenant}','{location}','Lead compatibility','instruction');
        INSERT INTO coach_availability(coach_id,tenant_id,location_id,day_of_week,start_time,end_time)
        SELECT '{coach}','{tenant}','{location}',d,'00:00','23:59' FROM generate_series(0,6) d;""")
    cfg = dict(id='', slug='scheduler-compatibility', name='Synthetic compatibility',
               kind='Assessment', mode='Personal', active=True, description='Synthetic only',
               timezone='UTC', duration=60, before=10, after=10, notice=0, horizon=100000,
               hosts=[coach], service_id=service, cage='Lead compatibility',
               weekly=[dict(day=d, windows=[dict(start='00:00', end='23:59')]) for d in range(7)], exceptions=[])
    sql(f"SELECT crm_calendar_save('{location}','{json.dumps(cfg)}');")
    cmd = dict(kind='book', key=str(uuid.uuid4()), starts_at='2199-01-01T12:00Z', adult_name='Synthetic guardian',
               athlete_name='Synthetic athlete', age=10, email='synthetic@example.test', phone='+15005550988')
    result = json.loads(sql(f"SELECT crm_lead_execute('scheduler-compatibility','{json.dumps(cmd)}','synthetic-test-capability-hash');"))
    assert result['status'] == 'confirmed'
    assert sql(f"SELECT is_scheduling_resource_free('{tenant}','{location}','Lead compatibility','2199-01-01T13:05Z','2199-01-01T14:05Z');") == 'f'
    sql(f"""INSERT INTO bookings(tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,scheduled_end,status)
        VALUES('{tenant}','{location}','{kid}','{coach}','{service}','2199-01-01T13:05Z','2199-01-01T14:05Z','confirmed');""",
        fail='lead_or_member_resource_conflict')
    # Latest booking mutation policy must still require its member cancellation RPC.
    booking = sql(f"SELECT booking_id FROM crm_lead_appointments WHERE id='{result['id']}';")
    sql(f"UPDATE bookings SET status='cancelled' WHERE id='{booking}';", fail='cancellation_rpc_required')
    cancel = dict(kind='cancel', key=str(uuid.uuid4()))
    cancelled = json.loads(sql(f"SELECT crm_lead_execute('scheduler-compatibility','{json.dumps(cancel)}','synthetic-test-capability-hash');"))
    assert cancelled['status'] == 'cancelled'
    assert sql(f"SELECT is_scheduling_resource_free('{tenant}','{location}','Lead compatibility','2199-01-01T13:05Z','2199-01-01T14:05Z');") == 't'
    assert sql("SELECT COALESCE(current_setting('app.booking_cancellation',true),'off');") != 'on'
    assert sql(f"SELECT data->>'verified' FROM crm_threads WHERE phone='{cmd['phone']}';") == 'false'
    assert sql("SELECT has_table_privilege('authenticated','bookings','INSERT');") == 'f'
    print('PASS: lead calendars with complete member scheduler, buffer conflicts, scoped cancellation and unchanged direct-write revocation')
