const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

const run = promisify(execFile);

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.join(__dirname, '..', relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  const customRequire = (spec) => {
    if (spec in mocks) return mocks[spec];
    return require(spec);
  };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

test('resolveBookingSessionTypes maps active session types to Hitting Lesson and Cage Rental', () => {
  const waitlistMod = loadTsModule('src/api/waitlist.ts', {
    '@/lib/supabase': { supabase: {} },
  });
  const displayMod = loadTsModule('src/screens/Book/utils/bookingDisplay.ts', {
    '@/api/waitlist': waitlistMod,
  });

  const types = [
    { id: 'st-eval', name: 'Free Evaluation', type_category: 'private', is_active: true, capacity: 1, duration_minutes: 30, base_price_cents: 0 },
    { id: 'st-hitting', name: 'Hitting Lesson', type_category: 'private', is_active: true, capacity: 4, duration_minutes: 60, base_price_cents: 6500 },
    { id: 'st-cage', name: 'Cage Rental', type_category: 'cage', is_active: true, capacity: 2, duration_minutes: 30, base_price_cents: 3500 },
    { id: 'st-inactive', name: 'Hitting Lesson', type_category: 'private', is_active: false, capacity: 4, duration_minutes: 60, base_price_cents: 6500 },
  ];

  const resolved = displayMod.resolveBookingSessionTypes(types);
  assert.equal(resolved.hittingLesson.id, 'st-hitting');
  assert.equal(resolved.cageRental.id, 'st-cage');

  const groupOnly = [
    { id: 'st-grp', name: 'Small Group Hitting', type_category: 'group', is_active: true, capacity: 4, duration_minutes: 60, base_price_cents: 5000 },
  ];
  const resolvedGroup = displayMod.resolveBookingSessionTypes(groupOnly);
  assert.equal(resolvedGroup.hittingLesson.id, 'st-grp');
  assert.equal(resolvedGroup.cageRental, null);
});

test('computeSlotSpotStatus renders available/total and 2-spot waitlist states', () => {
  const waitlistMod = loadTsModule('src/api/waitlist.ts', {
    '@/lib/supabase': { supabase: {} },
  });
  const displayMod = loadTsModule('src/screens/Book/utils/bookingDisplay.ts', {
    '@/api/waitlist': waitlistMod,
  });

  // Unbooked slot (no row returned by get_day_slot_availability)
  const open = displayMod.computeSlotSpotStatus(undefined, 4);
  assert.equal(open.spotLabel, '4/4');
  assert.equal(open.isFull, false);
  assert.equal(open.waitlistLabel, null);
  assert.equal(open.waitlistIsFull, false);

  // Partially booked slot
  const partial = displayMod.computeSlotSpotStatus(
    { session_slot_key: 'k', confirmed_count: 2, waitlist_count: 0, capacity: 4, waitlist_capacity: 2 },
    4,
  );
  assert.equal(partial.spotLabel, '2/4');
  assert.equal(partial.isFull, false);
  assert.equal(partial.waitlistLabel, null);

  // Full slot with 0 on waitlist
  const fullOpen = displayMod.computeSlotSpotStatus(
    { session_slot_key: 'k', confirmed_count: 4, waitlist_count: 0, capacity: 4, waitlist_capacity: 2 },
    4,
  );
  assert.equal(fullOpen.spotLabel, '0/4');
  assert.equal(fullOpen.isFull, true);
  assert.equal(fullOpen.waitlistLabel, 'Waitlist 0/2');
  assert.equal(fullOpen.waitlistIsFull, false);

  // Full slot with 1 on waitlist
  const fullOne = displayMod.computeSlotSpotStatus(
    { session_slot_key: 'k', confirmed_count: 4, waitlist_count: 1, capacity: 4, waitlist_capacity: 2 },
    4,
  );
  assert.equal(fullOne.spotLabel, '0/4');
  assert.equal(fullOne.waitlistLabel, 'Waitlist 1/2');
  assert.equal(fullOne.waitlistIsFull, false);

  // Full slot with 2 on waitlist (capped)
  const fullCapped = displayMod.computeSlotSpotStatus(
    { session_slot_key: 'k', confirmed_count: 4, waitlist_count: 2, capacity: 4, waitlist_capacity: 2 },
    4,
  );
  assert.equal(fullCapped.spotLabel, '0/4');
  assert.equal(fullCapped.waitlistLabel, 'Waitlist Full (2/2)');
  assert.equal(fullCapped.waitlistIsFull, true);

  // Waitlist full error detection
  assert.equal(waitlistMod.isWaitlistFullError({ message: 'waitlist_full', code: 'P0005' }), true);
  assert.equal(waitlistMod.isWaitlistFullError(new Error('This time slot waitlist is full (maximum 2 spots).')), true);
  assert.equal(waitlistMod.isWaitlistFullError(new Error('network error')), false);
});

test('SQL migration enforces atomic 2-spot waitlist cap for Hitting Lesson and Cage Rental', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waitlist-pg-'));
  const bin = path.dirname(execFileSync('which', ['psql'], { encoding: 'utf8' }).trim());
  const args = ['-h', dir, '-U', 'wl_test', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-X', '-Atq'];
  const sql = (input) =>
    execFileSync(path.join(bin, 'psql'), args, {
      input,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
  const rejected = (input, pattern) => assert.throws(() => sql(input), pattern);

  let started = false;
  try {
    execFileSync(path.join(bin, 'initdb'), ['-D', path.join(dir, 'data'), '-U', 'wl_test', '-A', 'trust', '--no-locale'], { stdio: 'pipe' });
    execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), '-l', path.join(dir, 'log'), '-o', `-k ${dir} -c listen_addresses=''`, '-w', 'start'], { stdio: 'pipe' });
    started = true;

    // Minimal auth + core tables required by booking_waitlist migrations
    sql(`
      CREATE ROLE authenticated;
      CREATE ROLE anon;
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
        SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
      $$;
      CREATE FUNCTION public.set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW.updated_at := now(); RETURN NEW; END;
      $$;

      CREATE TABLE public.tenants (id uuid PRIMARY KEY);
      CREATE TABLE public.locations (id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES public.tenants(id));
      CREATE TABLE public.coaches (id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES public.tenants(id));
      CREATE TABLE public.session_types (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES public.tenants(id),
        name text NOT NULL,
        type_category text NOT NULL,
        is_active boolean NOT NULL DEFAULT true
      );
      CREATE TABLE public.families (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES public.tenants(id),
        parent_user_id uuid NOT NULL
      );
      CREATE TABLE public.kids (
        id uuid PRIMARY KEY,
        family_id uuid NOT NULL REFERENCES public.families(id)
      );
      CREATE TABLE public.bookings (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL,
        location_id uuid NOT NULL,
        kid_id uuid NOT NULL,
        coach_id uuid,
        session_type_id uuid NOT NULL,
        scheduled_start timestamptz NOT NULL,
        scheduled_end timestamptz NOT NULL,
        status text NOT NULL DEFAULT 'confirmed'
      );
    `);

    // Apply original waitlist migration + our new 2-spot cap migration
    sql(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20260603000000_booking_waitlist.sql'), 'utf8'));
    sql(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261219070000_booking_waitlist_two_spot_cap.sql'), 'utf8'));

    const tenant = '00000000-0000-0000-0000-000000000001';
    const otherTenant = '00000000-0000-0000-0000-000000000099';
    const loc = '10000000-0000-0000-0000-000000000001';
    const coach = '20000000-0000-0000-0000-000000000001';
    const lessonType = '30000000-0000-0000-0000-000000000001';
    const cageType = '30000000-0000-0000-0000-000000000002';

    const users = [1, 2, 3, 4, 5].map((n) => `40000000-0000-0000-0000-00000000000${n}`);
    const families = [1, 2, 3, 4, 5].map((n) => `50000000-0000-0000-0000-00000000000${n}`);
    const kids = [1, 2, 3, 4, 5].map((n) => `60000000-0000-0000-0000-00000000000${n}`);

    sql(`
      INSERT INTO public.tenants VALUES ('${tenant}'), ('${otherTenant}');
      INSERT INTO public.locations VALUES ('${loc}', '${tenant}');
      INSERT INTO public.coaches VALUES ('${coach}', '${tenant}');
      INSERT INTO public.session_types (id, tenant_id, name, type_category, is_active, capacity) VALUES
        ('${lessonType}', '${tenant}', 'Hitting Lesson', 'private', true, 4),
        ('${cageType}', '${tenant}', 'Cage Rental', 'cage', true, 2);
      ${users.map((u, i) => `
        INSERT INTO public.families VALUES ('${families[i]}', '${tenant}', '${u}');
        INSERT INTO public.kids VALUES ('${kids[i]}', '${families[i]}');
      `).join('\n')}
    `);

    const slotStart = '2026-12-12T15:00:00Z';
    const slotEnd = '2026-12-12T16:00:00Z';
    const lessonSlotKey = `${coach}_${slotStart}`;

    // Fill all 4 spots on the Hitting Lesson slot
    sql(`
      INSERT INTO public.bookings (tenant_id, location_id, kid_id, coach_id, session_type_id, scheduled_start, scheduled_end, status)
      VALUES
        ('${tenant}', '${loc}', '${kids[0]}', '${coach}', '${lessonType}', '${slotStart}', '${slotEnd}', 'confirmed'),
        ('${tenant}', '${loc}', '${kids[1]}', '${coach}', '${lessonType}', '${slotStart}', '${slotEnd}', 'confirmed'),
        ('${tenant}', '${loc}', '${kids[2]}', '${coach}', '${lessonType}', '${slotStart}', '${slotEnd}', 'confirmed'),
        ('${tenant}', '${loc}', '${kids[3]}', '${coach}', '${lessonType}', '${slotStart}', '${slotEnd}', 'confirmed');
    `);

    const joinAs = (userId, slotKey, sessionTypeId) => `
      BEGIN;
      SELECT set_config('request.jwt.claim.sub', '${userId}', true);
      SELECT set_config('request.jwt.claims', '{"tenant_id":"${tenant}"}', true);
      SELECT row_to_json(public.join_waitlist(
        '${slotKey}', '${coach}', '${sessionTypeId}', '${loc}', '${slotStart}', '${slotEnd}'
      ));
      COMMIT;
    `;

    // 1. Hitting Lesson (private) waitlist allows 2 spots
    const e1 = JSON.parse(sql(joinAs(users[0], lessonSlotKey, lessonType)).split('\n').pop());
    assert.equal(e1.position, 1);

    const e2 = JSON.parse(sql(joinAs(users[1], lessonSlotKey, lessonType)).split('\n').pop());
    assert.equal(e2.position, 2);

    // 2. Idempotent re-join by family 1 succeeds even when waitlist is 2/2
    const e1Again = JSON.parse(sql(joinAs(users[0], lessonSlotKey, lessonType)).split('\n').pop());
    assert.equal(e1Again.id, e1.id);
    assert.equal(e1Again.position, 1);

    // 3. 3rd family is rejected with waitlist_full for Hitting Lesson
    rejected(joinAs(users[2], lessonSlotKey, lessonType), /waitlist_full/);

    // 3b. Regression: full 2/2 Hitting Lesson waitlist does NOT block Cage Rental
    // waitlist at the exact same coach_id + scheduled_start (same session_slot_key)
    const cageSameTime1 = JSON.parse(sql(joinAs(users[2], lessonSlotKey, cageType)).split('\n').pop());
    assert.equal(cageSameTime1.position, 1);
    const cageSameTime2 = JSON.parse(sql(joinAs(users[3], lessonSlotKey, cageType)).split('\n').pop());
    assert.equal(cageSameTime2.position, 2);
    rejected(joinAs(users[4], lessonSlotKey, cageType), /waitlist_full/);

    // 4. get_day_slot_availability returns confirmed=4, waitlist=2, capacity=4, waitlist_capacity=2
    const availJson = sql(`
      BEGIN;
      SELECT set_config('request.jwt.claims', '{"tenant_id":"${tenant}"}', true);
      SELECT row_to_json(r) FROM public.get_day_slot_availability(
        '${tenant}', '${lessonType}', '2026-12-12T00:00:00Z', '2026-12-13T00:00:00Z'
      ) r;
      COMMIT;
    `).split('\n').pop();
    const avail = JSON.parse(availJson);
    assert.equal(avail.confirmed_count, 4);
    assert.equal(avail.waitlist_count, 2);
    assert.equal(avail.capacity, 4);
    assert.equal(avail.waitlist_capacity, 2);

    // Cross-tenant JWT is rejected
    rejected(`
      BEGIN;
      SELECT set_config('request.jwt.claims', '{"tenant_id":"${otherTenant}"}', true);
      SELECT * FROM public.get_day_slot_availability(
        '${tenant}', '${lessonType}', '2026-12-12T00:00:00Z', '2026-12-13T00:00:00Z'
      );
      COMMIT;
    `, /PERMISSION_DENIED/);

    // 5. After family 1 leaves, family 3 can join and takes position 2
    sql(`
      BEGIN;
      SELECT set_config('request.jwt.claim.sub', '${users[0]}', true);
      SELECT public.leave_waitlist('${e1.id}');
      COMMIT;
    `);
    const e3 = JSON.parse(sql(joinAs(users[2], lessonSlotKey, lessonType)).split('\n').pop());
    assert.equal(e3.position, 2);

    // 6. Concurrent joins on a Cage Rental slot: 5 families race, only 2 succeed
    const cageSlotStart = '2026-12-12T17:00:00Z';
    const cageSlotEnd = '2026-12-12T17:30:00Z';
    const cageSlotKey = `${coach}_${cageSlotStart}`;

    const raceResults = await Promise.allSettled(
      users.map((u) =>
        run(path.join(bin, 'psql'), [
          ...args,
          '-c',
          `BEGIN;
           SELECT set_config('request.jwt.claim.sub', '${u}', true);
           SELECT set_config('request.jwt.claims', '{"tenant_id":"${tenant}"}', true);
           SELECT position FROM public.join_waitlist(
             '${cageSlotKey}', '${coach}', '${cageType}', '${loc}', '${cageSlotStart}', '${cageSlotEnd}'
           );
           COMMIT;`,
        ]),
      ),
    );
    const fulfilled = raceResults.filter((r) => r.status === 'fulfilled');
    const rejectedRace = raceResults.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 2, 'exactly 2 families should win the concurrent waitlist race');
    assert.equal(rejectedRace.length, 3, 'remaining 3 families should be rejected with waitlist_full');
    assert.equal(
      sql(`SELECT count(*) FROM public.booking_waitlist WHERE session_slot_key='${cageSlotKey}' AND status IN ('waiting','notified')`),
      '2',
    );
  } finally {
    if (started) {
      execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), '-m', 'immediate', 'stop'], { stdio: 'pipe' });
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
