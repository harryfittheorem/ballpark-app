"""Cancelling a booked camp (docs/camps/isolated/camp-cancellation.sql) on the disposable cluster.

Invented records only; no payment provider or message service is reached.
"""
import concurrent.futures
import json
from pathlib import Path
import re
import uuid

ROOT = Path(__file__).resolve().parents[1]


def run_camp_cancel_tests(sql, tenant, location, kid, user):
    group_type = '60000000-0000-0000-0000-000000000003'
    kid2 = '40000000-0000-0000-0000-000000000002'
    kid3 = '40000000-0000-0000-0000-000000000003'
    family = '30000000-0000-0000-0000-000000000001'
    checkout_source = (ROOT/'supabase/migrations/20261220000000_announcements_and_camp_sales.sql').read_text()
    sql(re.search(r'CREATE TABLE public.camp_checkout_intents \(.*?\n\);', checkout_source, re.S).group())
    install = (ROOT/'docs/camps/isolated/camp-cancellation.sql').read_text()
    sql(install)
    sql(install)  # Safe to run again.
    assert sql("SELECT camp_cancellation_ready();") == 't'
    sql(f"SELECT set_scheduling_resource('{location}','C1','both',true,'Fixture camp cage');")

    def camp(month, sales=True):
        days = json.dumps([{'starts_at': f'2110-{month:02}-0{d}T10:00:00Z', 'ends_at': f'2110-{month:02}-0{d}T11:00:00Z',
                            'cage_number': 'C1'} for d in (1, 2)])
        event = sql(f"SELECT save_camp_draft(NULL,'{location}','Cancel fixture','camp','{group_type}',3,"
                    f"'{days}'::jsonb,'{uuid.uuid4()}',NULL);")
        if sales:
            sql(f"UPDATE camp_events SET status='ready',sales_enabled=true,financial_policy_reference='Fixture only',"
                f" financial_policy_approved_by='{user}',financial_policy_approved_at=now() WHERE id='{event}';")
        return event

    def purchase(event, athlete):
        return sql(f"INSERT INTO camp_purchase_confirmations(tenant_id,event_id,kid_id,external_reference,status)"
                   f" VALUES('{tenant}','{event}','{athlete}','pi_fixture_{uuid.uuid4().hex}','confirmed') RETURNING id;")

    def fulfill(confirmation, **kwargs):
        return sql(f"SET ROLE service_role; SELECT fulfill_confirmed_camp_purchase('{confirmation}');",
                   jwt_role='service_role', **kwargs)

    def cancel(event, **kwargs):
        out = sql(f"SET ROLE authenticated; SELECT cancel_camp('{event}');", **kwargs)
        return None if kwargs.get('fail') else json.loads(out)

    def bookings(event, what='b.status'):
        return sql(f"SELECT string_agg({what}::text, ',' ORDER BY d.day_number, b.kid_id) FROM bookings b"
                   f" JOIN camp_roster_entries r ON r.booking_id=b.id JOIN camp_event_days d ON d.id=r.day_id"
                   f" WHERE d.event_id='{event}';")

    def free(day=1, month=1):
        return sql(f"SELECT is_scheduling_resource_free('{tenant}','{location}','C1',"
                   f"'2110-{month:02}-0{day}T10:00Z','2110-{month:02}-0{day}T11:00Z');")

    event = camp(1)
    fulfill(purchase(event, kid))
    fulfill(purchase(event, kid2))
    assert free() == 'f'
    # The pre-existing paths still refuse.
    sql(f"SELECT archive_camp_draft('{event}');", fail='camp_schedule_locked')
    sql(f"UPDATE bookings SET status='cancelled' WHERE id IN (SELECT booking_id FROM camp_roster_entries);",
        jwt_role='service_role', fail='camp_cancellation_policy_required')

    for role in ['parent', 'coach']:
        cancel(event, role=role, fail='PERMISSION_DENIED')
    cancel(event, role='admin', user='90000000-0000-0000-0000-000000000003', fail='PERMISSION_DENIED')
    cancel(event, tenant='10000000-0000-0000-0000-000000000002', fail='PERMISSION_DENIED')
    assert bookings(event) == 'confirmed,confirmed,confirmed,confirmed'

    # Day 1 is over and was recorded; it must survive the cancellation untouched.
    first = sql(f"SELECT r.booking_id FROM camp_roster_entries r JOIN camp_event_days d ON d.id=r.day_id"
                f" WHERE d.event_id='{event}' AND d.day_number=1 ORDER BY r.booking_id LIMIT 1;")
    sql(f"SELECT record_booking_attendance('{first}','noshow');")
    sql(f"UPDATE camp_event_days SET starts_at=now()-interval '2 days',ends_at=now()-interval '2 days'+interval '1 hour'"
        f" WHERE event_id='{event}' AND day_number=1;")

    late = purchase(event, kid3)  # Money taken while the camp is being cancelled.
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: cancel(event, role='admin'), range(2)))
    assert sorted(r['already_cancelled'] for r in results) == [False, True]
    assert all(r['registered'] == 2 and r['cancelled_bookings'] == 2 for r in results), results
    state = f"SELECT status||','||sales_enabled||','||version FROM camp_events WHERE id='{event}';"
    after = sql(state)
    assert after.startswith('archived,false,')
    statuses = bookings(event).split(',')
    assert sorted(statuses[:2]) == ['confirmed', 'no_show'] and statuses[2:] == ['cancelled', 'cancelled'], statuses
    assert bookings(event, "COALESCE(b.cancellation_reason,'-')").endswith('Camp cancelled: Cancel fixture,Camp cancelled: Cancel fixture')
    assert sql(f"SELECT string_agg(COALESCE(cage_number,'-'),',' ORDER BY day_number) FROM camp_event_days WHERE event_id='{event}';") == 'C1,-'
    assert sql(f"SELECT released_cages->0->>'cage_number' FROM camp_cancellations WHERE event_id='{event}';") == 'C1'
    assert free(day=2) == 't'
    assert sql(f"SELECT count(*) FROM camp_enrollments WHERE event_id='{event}';") == '2'
    assert sql(f"SELECT count(*) FROM camp_purchase_confirmations WHERE event_id='{event}';") == '3'
    fulfill(late, fail='camp_sales_disabled')
    assert cancel(event)['already_cancelled'] is True and sql(state) == after

    # Visible to the location's staff only, and writable by nobody but the function.
    count = "SET ROLE authenticated; SELECT count(*) FROM camp_cancellations;"
    assert sql(count) == '1' and sql(count, role='parent', user='90000000-0000-0000-0000-000000000003') == '0'
    sql("SET ROLE authenticated; DELETE FROM camp_cancellations;", fail='permission denied')

    # Cancelling against a checkout finishing at the same moment: enrolled then cancelled, or refused.
    race = camp(2)
    fulfill(purchase(race, kid))
    pending = purchase(race, kid2)

    def finish():
        try:
            fulfill(pending)
            return True
        except AssertionError as error:
            assert 'camp_sales_disabled' in str(error)
            return False
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        enrolled, cancelled = pool.submit(finish), pool.submit(cancel, race)
        enrolled, cancelled = enrolled.result(), cancelled.result()
    assert cancelled['registered'] == (2 if enrolled else 1)
    assert set(bookings(race).split(',')) == {'cancelled'} and free(month=2) == 't'

    empty = camp(3, sales=False)
    cancel(empty, fail='camp_has_no_registrations')
    sql(f"SELECT archive_camp_draft('{empty}');")  # Draft archive is unchanged.
    cancel(empty, fail='camp_already_archived')
    checkout = camp(4)
    sql(f"INSERT INTO camp_checkout_intents(tenant_id,location_id,event_id,family_id,kid_id,amount_cents,stripe_account_id,"
        f"stripe_payment_intent_id,idempotency_key) VALUES('{tenant}','{location}','{checkout}','{family}','{kid}',5000,"
        f"'acct_fixture','pi_open_fixture','open-fixture');")
    assert cancel(checkout)['registered'] == 0
    over = camp(5)
    fulfill(purchase(over, kid))
    sql(f"UPDATE camp_event_days SET starts_at=now()-interval '3 days'+day_number*interval '1 hour',"
        f"ends_at=now()-interval '3 days'+day_number*interval '2 hours' WHERE event_id='{over}';")
    cancel(over, fail='camp_already_finished')
    print('PASS: booked-camp cancellation permissions, repeats, checkout race, kept history, freed cages and staff-only record')
