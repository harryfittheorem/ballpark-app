const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

const repo = path.resolve(__dirname, '../..');

function loadPhoneBody() {
  const filename = path.join(repo, 'src/owner/promoteFallback.ts');
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  // The phone Promote action posts this body. The test uses that function, not a copy.
  // eslint-disable-next-line no-new-func
  const run = new Function('module', 'exports', source);
  run(mod, mod.exports);
  return mod.exports.phoneGroupPromoteBody;
}

test('phone group Promote books the waitlisted athlete and claims the waitlist', () => {
  const phoneGroupPromoteBody = loadPhoneBody();
  const route = fs.readFileSync(path.join(repo, 'portal/app/api/owner/promote/route.ts'), 'utf8');
  assert.match(route, /promote_group_waitlist/);
  assert.match(route, /p_waitlist_id:\s*body\.waitlistId/);

  const tenant = '00000000-0000-0000-0000-000000000001';
  const location = 'a44a0000-0000-4000-8000-000000000201';
  const sessionType = 'a44a0000-0000-4000-8000-000000000010';
  const coach = 'a44a0000-0000-4000-8000-000000000020';
  const kid = 'a44a0000-0000-4000-8000-000000000040';
  const waitlist = 'a44a0000-0000-4000-8000-000000000060';
  const start = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const end = new Date(Date.now() + 50 * 60 * 1000).toISOString();
  const request = phoneGroupPromoteBody(
    {
      locationId: location,
      sessionTypeId: sessionType,
      startIso: start,
      endIso: end,
      coachId: coach,
      bookingCategory: 'group',
    },
    { id: waitlist, kidId: kid },
  );
  assert.equal(request.waitlistId, waitlist);
  assert.equal(request.kidId, kid);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'group-promote-qe-'));
  const versions = fs.existsSync('/usr/lib/postgresql') ? fs.readdirSync('/usr/lib/postgresql') : [];
  const bundled = versions.map((version) => `/usr/lib/postgresql/${version}/bin`).find((candidate) => fs.existsSync(path.join(candidate, 'initdb')));
  const bin = bundled || path.dirname(execFileSync('which', ['psql'], { encoding: 'utf8' }).trim());
  const args = ['-h', dir, '-U', 'promote_qe', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-X', '-Atq'];
  const sql = (input) => execFileSync(path.join(bin, 'psql'), args, {
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
  let started = false;
  try {
    execFileSync(path.join(bin, 'initdb'), ['-D', path.join(dir, 'data'), '-U', 'promote_qe', '-A', 'trust', '--no-locale'], { stdio: 'pipe' });
    execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), '-l', path.join(dir, 'log'), '-o', `-k ${dir} -c listen_addresses=''`, '-w', 'start'], { stdio: 'pipe' });
    started = true;
    sql(`
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$
        SELECT COALESCE(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
      $$;
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$
        SELECT NULLIF(auth.jwt()->>'sub', '')::uuid
      $$;
      CREATE ROLE authenticated;
      CREATE ROLE anon;
      CREATE TABLE public.session_types (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL, name text NOT NULL,
        type_category text NOT NULL, duration_minutes int NOT NULL, capacity int NOT NULL,
        is_active boolean NOT NULL DEFAULT true
      );
      CREATE TABLE public.bookings (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, location_id uuid NOT NULL,
        kid_id uuid NOT NULL, coach_id uuid, session_type_id uuid NOT NULL,
        scheduled_start timestamptz NOT NULL, scheduled_end timestamptz NOT NULL,
        cage_number text, notes text, status text NOT NULL
      );
      CREATE TABLE public.booking_waitlist (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL, kid_id uuid NOT NULL, family_id uuid,
        coach_id uuid, session_type_id uuid NOT NULL, location_id uuid NOT NULL,
        scheduled_start timestamptz NOT NULL, scheduled_end timestamptz NOT NULL,
        position int NOT NULL, status text NOT NULL, claimed_booking_id uuid
      );
      CREATE TABLE public.memberships (
        id uuid PRIMARY KEY, kid_id uuid NOT NULL, sessions_remaining int NOT NULL
      );
      CREATE TABLE public.camp_roster_entries (booking_id uuid PRIMARY KEY);
      CREATE OR REPLACE FUNCTION public.can_manage_booking_location(p_tenant uuid, p_location uuid) RETURNS boolean
      LANGUAGE sql AS $$ SELECT true $$;
      CREATE OR REPLACE FUNCTION public.deduct_session_credit(p_booking_id uuid) RETURNS integer
      LANGUAGE plpgsql AS $$
      DECLARE v_remaining integer;
      BEGIN
        UPDATE public.memberships SET sessions_remaining = sessions_remaining - 1
        WHERE kid_id = (SELECT kid_id FROM public.bookings WHERE id = p_booking_id)
        RETURNING sessions_remaining INTO v_remaining;
        IF NOT FOUND THEN RAISE EXCEPTION 'no_active_membership'; END IF;
        RETURN v_remaining;
      END $$;
    `);
    sql(fs.readFileSync(path.join(repo, 'supabase/migrations/20261228120000_staff_waitlist_promote_permit.sql'), 'utf8'));
    sql(`
      CREATE TRIGGER guard_camp_booking BEFORE INSERT ON public.bookings
      FOR EACH ROW EXECUTE FUNCTION public.guard_camp_booking();
    `);
    sql(`
      INSERT INTO public.session_types VALUES
        ('${sessionType}', '${tenant}', 'QE Group', 'group', 60, 4, true);
      INSERT INTO public.memberships VALUES
        ('a44a0000-0000-4000-8000-000000000050', '${kid}', 2);
      INSERT INTO public.booking_waitlist VALUES (
        '${waitlist}', '${tenant}', '${kid}', NULL, '${coach}', '${sessionType}', '${location}',
        '${start}', '${end}', 1, 'waiting', NULL
      );
    `);
    const promoted = JSON.parse(sql(`
      SELECT public.promote_group_waitlist('${request.waitlistId}')
      FROM (SELECT set_config('request.jwt.claims', '{"sub":"a44a0000-0000-4000-8000-000000000001","tenant_id":"${tenant}","app_role":"owner","role":"authenticated"}', true)) AS claims;
    `));
    const row = JSON.parse(sql(`
      SELECT json_build_object(
        'booking_id', b.id,
        'booking_status', b.status,
        'booking_notes', b.notes,
        'waitlist_id', w.id,
        'waitlist_status', w.status,
        'claimed_booking_id', w.claimed_booking_id,
        'sessions_remaining', m.sessions_remaining
      )
      FROM public.bookings b
      JOIN public.booking_waitlist w ON w.claimed_booking_id = b.id
      JOIN public.memberships m ON m.kid_id = b.kid_id
      WHERE w.id = '${request.waitlistId}'
    `));
    assert.equal(row.booking_id, promoted.id);
    assert.equal(row.booking_status, 'confirmed');
    assert.equal(row.booking_notes, 'waitlist promote');
    assert.equal(row.waitlist_id, waitlist);
    assert.equal(row.waitlist_status, 'claimed');
    assert.equal(row.claimed_booking_id, row.booking_id);
    assert.equal(row.sessions_remaining, 1);
    let blocked = '';
    try {
      sql(`
        SELECT set_config('app.camp_fulfillment', 'on', false);
        INSERT INTO public.bookings (tenant_id, location_id, kid_id, coach_id, session_type_id, scheduled_start, scheduled_end, status)
        VALUES ('${tenant}', '${location}', '${kid}', '${coach}', '${sessionType}',
          now() + interval '3 hours', now() + interval '4 hours', 'confirmed');
      `);
    } catch (error) {
      blocked = String(error.stderr || error.message);
    }
    assert.match(blocked, /camp_or_clinic_event_workflow_required/);
    console.log(JSON.stringify({
      booking_id: row.booking_id,
      booking_status: row.booking_status,
      waitlist_id: row.waitlist_id,
      waitlist_status: row.waitlist_status,
    }));
  } finally {
    if (started) {
      execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), '-w', 'stop'], { stdio: 'pipe' });
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
