"""Staff booking edits and free-cage listing against the real booking guards."""
from pathlib import Path
import uuid


def run_staff_edit_tests(sql, tenant, location, kid, coach):
    root = Path(__file__).resolve().parents[1]
    sql("""ALTER TABLE memberships
        ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
        ADD COLUMN IF NOT EXISTS expires_at timestamptz,
        ADD COLUMN IF NOT EXISTS sessions_total integer,
        ADD COLUMN IF NOT EXISTS pause_start date,
        ADD COLUMN IF NOT EXISTS pause_end date,
        ADD COLUMN IF NOT EXISTS cancel_effective_at timestamptz;""")
    debits = (root / 'supabase/migrations/20261228000000_booking_credit_debits.sql').read_text()
    sql(debits[:debits.index('CREATE OR REPLACE FUNCTION public.deduct_session_credit(')] + 'COMMIT;')
    sql((root / 'supabase/migrations/20270113000000_staff_booking_edit.sql').read_text())

    other_kid = '40000000-0000-0000-0000-000000000002'
    lesson = '60000000-0000-0000-0000-000000000001'
    rental = '60000000-0000-0000-0000-000000000002'
    clinic = '60000000-0000-0000-0000-000000000003'
    second = '50000000-0000-0000-0000-000000000002'
    sql(f"""INSERT INTO scheduling_resources(tenant_id,location_id,cage_number,purpose) VALUES
        ('{tenant}','{location}','E1','rental'),('{tenant}','{location}','E2','rental'),
        ('{tenant}','{location}','EI','instruction') ON CONFLICT (location_id,cage_number) DO NOTHING;
        UPDATE scheduling_location_rules SET lesson_capacity=5,rental_capacity=5 WHERE location_id='{location}';
        DELETE FROM memberships;""")
    pack = sql(f"INSERT INTO memberships(tenant_id,kid_id,plan_type,status,sessions_remaining) VALUES"
               f"('{tenant}','{kid}','otc','active',0) RETURNING id;")

    def seed(start, end, kind=lesson, coach_id=coach, cage='NULL', athlete=kid, debit=True):
        start, end = (v if v.startswith('now()') else f"'{v}'" for v in (start, end))
        booking = sql(f"INSERT INTO bookings(tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,"
                      f"scheduled_end,cage_number,status) VALUES('{tenant}','{location}','{athlete}','{coach_id}',"
                      f"'{kind}',{start},{end},{cage},'confirmed') RETURNING id;")
        if debit:
            sql(f"INSERT INTO booking_credit_debits(booking_id,membership_id) VALUES('{booking}','{pack}');")
        return booking

    def edit(booking, start, end, kind=lesson, coach_id=coach, cage='NULL', **kwargs):
        coach_sql = f"'{coach_id}'" if coach_id else 'NULL'
        return sql(f"SET ROLE authenticated; SELECT public.update_staff_booking('{booking}','{location}','{kind}',"
                   f"'{start}','{end}',{coach_sql},{cage})->>'id';", **kwargs)

    def row(booking):
        return sql(f"SELECT scheduled_start,coach_id,cage_number,session_type_id FROM bookings WHERE id='{booking}';")

    mine = seed('2150-03-02 10:00Z', '2150-03-02 11:00Z')
    # Why the function exists: the app's earlier direct update is refused.
    sql(f"SET ROLE authenticated; UPDATE bookings SET scheduled_start='2150-03-03 10:00Z' WHERE id='{mine}';",
        fail='permission denied for table bookings')

    # Move day and time after the last credit was used; no credit moves.
    moved = ('2150-03-03 14:00Z', '2150-03-03 15:00Z')
    assert edit(mine, *moved) == mine
    assert '2150-03-03 14:00' in row(mine)
    assert edit(mine, *moved) == mine  # replay
    assert sql(f"SELECT sessions_remaining FROM memberships WHERE id='{pack}';") == '0'
    assert sql(f"SELECT count(*) FROM booking_credit_debits WHERE booking_id='{mine}' AND restored_at IS NULL;") == '1'

    before = row(mine)
    for role in ['parent', 'coach']:
        edit(mine, '2150-03-04 10:00Z', '2150-03-04 11:00Z', role=role, fail='PERMISSION_DENIED')
    edit(mine, '2150-03-04 10:00Z', '2150-03-04 11:00Z', tenant='10000000-0000-0000-0000-000000000002',
         fail='PERMISSION_DENIED')
    edit(mine, '2150-03-04 10:00Z', '2150-03-04 10:30Z', fail='invalid_booking_dates_or_duration')
    edit(mine, '2000-03-04 10:00Z', '2000-03-04 11:00Z', fail='invalid_booking_dates_or_duration')
    edit(mine, '2150-03-04 10:00Z', '2150-03-04 11:00Z', kind=clinic, fail='camp_or_clinic_event_workflow_required')

    # Coach and cage conflicts are refused and nothing changes.
    seed('2150-03-05 10:00Z', '2150-03-05 11:00Z', athlete=other_kid, coach_id=second, cage="'EI'", debit=False)
    edit(mine, '2150-03-05 10:30Z', '2150-03-05 11:30Z', coach_id=second, fail='slot_not_available')
    edit(mine, '2150-03-05 10:00Z', '2150-03-05 11:00Z', cage="'EI'", fail='resource_not_available')
    assert row(mine) == before

    # Change session type to a rental and pick a cage.
    seed('2150-03-06 10:00Z', '2150-03-06 11:00Z', kind=rental, coach_id=second, cage="'E1'",
         athlete=other_kid, debit=False)
    edit(mine, '2150-03-06 10:00Z', '2150-03-06 11:00Z', kind=rental, fail='rental_cage_required')
    edit(mine, '2150-03-06 10:00Z', '2150-03-06 11:00Z', kind=rental, cage="'EI'", fail='resource_policy_required')

    def free(kind, start, end, exclude='NULL', **kwargs):
        return sql(f"SET ROLE authenticated; SELECT public.staff_free_cages('{location}','{kind}','{start}','{end}',"
                   f"{exclude});", **kwargs).split()

    slot = ('2150-03-06 10:00Z', '2150-03-06 11:00Z')
    cages = free(rental, *slot)
    assert 'E2' in cages and 'E1' not in cages and 'EI' not in cages, cages
    assert edit(mine, *slot, kind=rental, cage="'E2'") == mine
    assert 'E2' not in free(rental, *slot)
    assert 'E2' in free(rental, *slot, exclude=f"'{mine}'")
    instruction = free(lesson, *slot)
    assert 'EI' in instruction and 'E2' not in instruction, instruction
    free(rental, *slot, role='parent', fail='PERMISSION_DENIED')

    # Membership must still cover the new date.
    later = ('2150-05-01 10:00Z', '2150-05-01 11:00Z')
    sql(f"UPDATE memberships SET expires_at='2150-04-01' WHERE id='{pack}';")
    edit(mine, *later, fail='booking_past_pack_expiration')
    sql(f"UPDATE memberships SET expires_at=NULL,pause_start='2150-04-15' WHERE id='{pack}';")
    edit(mine, *later, fail='membership_paused')
    sql(f"UPDATE memberships SET pause_start=NULL,cancel_effective_at='2150-04-15' WHERE id='{pack}';")
    edit(mine, *later, fail='membership_cancelled')
    sql(f"UPDATE memberships SET cancel_effective_at=NULL,status='payment_overdue' WHERE id='{pack}';")
    edit(mine, *later, fail='membership_payment_overdue')
    sql(f"UPDATE memberships SET status='active' WHERE id='{pack}';")

    # A weekly plan counts the week of booking, so moving weeks changes nothing.
    sql(f"UPDATE memberships SET plan_type='eft',sessions_per_week=1,weekly_sessions_used=1,"
        f"weekly_period_start=date_trunc('week',current_date)::date WHERE id='{pack}';")
    assert edit(mine, *later) == mine
    assert sql(f"SELECT weekly_sessions_used FROM memberships WHERE id='{pack}';") == '1'

    # Another athlete at the same site with no membership cannot be moved.
    bare = seed('2150-06-01 10:00Z', '2150-06-01 11:00Z', athlete=other_kid, debit=False)
    edit(bare, '2150-06-02 10:00Z', '2150-06-02 11:00Z', fail='no_active_membership')

    edit(str(uuid.uuid4()), *later, fail='booking_not_found')
    lead = sql("SELECT booking_id FROM crm_lead_appointments LIMIT 1;")
    edit(lead, *later, fail='booking_not_editable')
    # Coach assignment for a whole session: all bookings move, or none.
    sql((root / 'supabase/migrations/20270111000000_staff_assign_coach.sql').read_text())
    sql(f"UPDATE session_types SET capacity=3 WHERE id='{lesson}';")
    group = [seed('2150-07-01 10:00Z', '2150-07-01 11:00Z', athlete=a, debit=False) for a in (kid, other_kid)]
    ids = "ARRAY['" + "','".join(group) + "']::uuid[]"

    def assign(coach_id, targets=ids, **kwargs):
        return sql(f"SET ROLE authenticated; SELECT public.assign_session_coach({targets},'{coach_id}');", **kwargs)

    def coaches():
        return sql(f"SELECT string_agg(DISTINCT coach_id::text,',') FROM bookings WHERE id=ANY({ids});")

    sql(f"SET ROLE authenticated; UPDATE bookings SET coach_id='{second}' WHERE id=ANY({ids});",
        fail='permission denied for table bookings')
    for role in ['parent', 'coach']:
        assign(second, role=role, fail='PERMISSION_DENIED')
    assign(second, tenant='10000000-0000-0000-0000-000000000002', fail='booking_not_found')
    assign('50000000-0000-0000-0000-000000000003', fail='coach_not_eligible_at_location')
    assert assign(second) == '2' and coaches() == second
    seed('2150-07-01 10:30Z', '2150-07-01 11:30Z', athlete=other_kid, debit=False)  # first coach now busy
    assign(coach, fail='slot_not_available')
    assert coaches() == second
    assign(second, targets=f"ARRAY['{group[0]}','{mine}']::uuid[]", fail='PERMISSION_DENIED')
    assign(second, targets="ARRAY[]::uuid[]", fail='booking_not_found')
    sql(f"UPDATE session_types SET capacity=1 WHERE id='{lesson}';")
    # Moving one athlete into another of today's sessions, even once started.
    sql((root / 'supabase/migrations/20270112000000_staff_move_booking.sql').read_text())
    third_kid = '40000000-0000-0000-0000-000000000003'
    sql(f"""INSERT INTO kids SELECT (jsonb_populate_record(k, jsonb_build_object('id','{third_kid}'))).*
        FROM kids k WHERE id='{kid}' ON CONFLICT DO NOTHING;
        DELETE FROM bookings WHERE scheduled_start::date='2150-08-01';""")
    source = seed('2150-08-01 10:00Z', '2150-08-01 11:00Z', cage="'EI'")
    target = seed('2150-08-01 14:00Z', '2150-08-01 15:00Z', athlete=other_kid, coach_id=second, debit=False)

    def move(booking, into, **kwargs):
        return sql(f"SET ROLE authenticated; SELECT public.move_staff_booking('{booking}','{into}')->>'id';", **kwargs)

    start_row = row(source)
    for role in ['parent', 'coach']:
        move(source, target, role=role, fail='PERMISSION_DENIED')
    move(source, target, tenant='10000000-0000-0000-0000-000000000002', fail='booking_not_found')
    move(source, str(uuid.uuid4()), fail='booking_not_found')
    move(source, seed('2150-08-02 14:00Z', '2150-08-02 15:00Z', athlete=third_kid, debit=False),
         fail='move_same_day_only')
    move(source, target, fail='session_full')  # capacity 1
    sql(f"UPDATE session_types SET capacity=3 WHERE id='{lesson}';")
    sql(f"UPDATE memberships SET expires_at='2150-08-01 12:00Z' WHERE id='{pack}';")
    move(source, target, fail='membership_ends_before_session')
    sql(f"UPDATE memberships SET expires_at=NULL WHERE id='{pack}';")
    assert row(source) == start_row
    assert move(source, target) == source
    assert '2150-08-01 14:00' in row(source) and second in row(source) and '|EI|' in row(source)
    assert move(source, target) == source  # replay
    assert sql(f"SELECT count(*) FROM booking_credit_debits WHERE booking_id='{source}' AND restored_at IS NULL;") == '1'

    # The same athlete twice in one hour is refused; a taken cage is given up.
    again = seed('2150-08-01 17:00Z', '2150-08-01 18:00Z', debit=False)
    move(again, target, fail='athlete_already_booked')
    caged = seed('2150-08-01 19:00Z', '2150-08-01 20:00Z', athlete=third_kid, cage="'EI'", debit=False)
    seed('2150-08-01 21:00Z', '2150-08-01 22:00Z', athlete=other_kid, cage="'EI'", debit=False)
    busy = seed('2150-08-01 21:00Z', '2150-08-01 22:00Z', athlete=kid, cage='NULL', debit=False)
    assert move(caged, busy) == caged and row(caged).split('|')[2] == ''

    # A started session still accepts a move; a finished one and a checked-in athlete do not.
    sql(f"UPDATE memberships SET status='active' WHERE id='{pack}';")
    sql("ALTER TABLE bookings DISABLE TRIGGER USER;")
    live = seed("now()-interval '20 minutes'", "now()+interval '40 minutes'", athlete=other_kid, coach_id=second, debit=False)
    late = seed("now()-interval '10 minutes'", "now()+interval '50 minutes'", athlete=third_kid, debit=False)
    over = seed("now()-interval '50 minutes'", "now()-interval '30 minutes'", athlete=kid, coach_id=second, debit=False)
    sql("ALTER TABLE bookings ENABLE TRIGGER USER;")
    zone_day = sql(f"SELECT count(DISTINCT (b.scheduled_start AT TIME ZONE l.timezone)::date) FROM bookings b "
                   f"JOIN locations l ON l.id=b.location_id WHERE b.id IN ('{live}','{late}','{over}');")
    if zone_day == '1':  # skipped in the few minutes around local midnight
        move(late, over, fail='session_ended')
        assert move(late, live) == late and second in row(late)
        sql(f"ALTER TABLE bookings DISABLE TRIGGER USER; UPDATE bookings SET attended_at=now(),status='completed' "
            f"WHERE id='{late}'; ALTER TABLE bookings ENABLE TRIGGER USER;")
        move(late, target, fail='undo_check_in_first')
    sql(f"UPDATE session_types SET capacity=1 WHERE id='{lesson}';")
    print('PASS: staff move between sessions (scope, same day, capacity, cage, membership, started and ended sessions)')
    print('PASS: staff session coach assignment (scope, eligibility, conflicts, all-or-nothing)')
    print('PASS: staff booking edits (direct update refused, scope, duration, camp, coach/cage conflicts, '
          'membership dates, unchanged credits) and free-cage listing')
