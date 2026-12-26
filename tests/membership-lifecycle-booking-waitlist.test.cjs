const { test } = require('node:test');
const ownerScope = require('../portal/tests/helpers/owner-scope-passthrough.cjs');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.join(root, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  const customRequire = (spec) => {
    if (spec in mocks) return mocks[spec];
    if (ownerScope[spec]) return ownerScope[spec];
    return require(spec);
  };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

test('mobile evaluateFallbackEligibility returns structured reasons for every lifecycle state without throwing', () => {
  const membershipsMod = loadTsModule('src/api/memberships.ts', {
    '@/lib/supabase': { supabase: {} },
  });
  const { evaluateFallbackEligibility } = membershipsMod;

  const now = new Date('2026-12-18T18:00:00Z');
  const slotNormal = '2026-12-20T15:00:00Z';

  // 1. No memberships (brand-new account with kid added)
  const none = evaluateFallbackEligibility([], slotNormal, now);
  assert.equal(none.eligible, false);
  assert.equal(none.reason, 'no_active_membership');
  assert.equal(none.status, 'none');

  // 2. Active OTC pack with credits
  const otcRow = {
    id: 'm-otc',
    plan_name: '4-Pack',
    plan_type: 'otc',
    status: 'active',
    sessions_total: 4,
    sessions_remaining: 2,
    sessions_per_week: null,
    weekly_sessions_used: 0,
    weekly_period_start: null,
    expires_at: '2027-02-01T00:00:00Z',
    pause_start: null,
    pause_end: null,
    cancel_effective_at: null,
    started_at: '2026-12-01T00:00:00Z',
  };
  const activeOtc = evaluateFallbackEligibility([otcRow], slotNormal, now);
  assert.equal(activeOtc.eligible, true);
  assert.equal(activeOtc.reason, null);
  assert.equal(activeOtc.sessions_remaining, 2);

  // 3. Active EFT unlimited
  const eftRow = {
    id: 'm-eft',
    plan_name: 'Unlimited Monthly',
    plan_type: 'eft',
    status: 'active',
    sessions_total: null,
    sessions_remaining: null,
    sessions_per_week: null,
    weekly_sessions_used: 0,
    weekly_period_start: null,
    expires_at: null,
    pause_start: null,
    pause_end: null,
    cancel_effective_at: null,
    started_at: '2026-12-01T00:00:00Z',
  };
  const activeEft = evaluateFallbackEligibility([eftRow], slotNormal, now);
  assert.equal(activeEft.eligible, true);
  assert.equal(activeEft.reason, null);

  // 4. Paused (immediate)
  const paused = evaluateFallbackEligibility(
    [{ ...eftRow, status: 'paused', pause_start: '2026-12-18', pause_end: '2027-01-18' }],
    slotNormal,
    now,
  );
  assert.equal(paused.eligible, false);
  assert.equal(paused.reason, 'membership_paused');

  // 5. Scheduled pause: eligible before pause_start, blocked during pause window
  const scheduledRow = { ...eftRow, status: 'active', pause_start: '2027-01-10', pause_end: '2027-02-10' };
  const beforePause = evaluateFallbackEligibility([scheduledRow], '2027-01-05T15:00:00Z', now);
  assert.equal(beforePause.eligible, true);
  const duringPause = evaluateFallbackEligibility([scheduledRow], '2027-01-15T15:00:00Z', now);
  assert.equal(duringPause.eligible, false);
  assert.equal(duringPause.reason, 'membership_paused');

  // 6. Cancelled
  const cancelled = evaluateFallbackEligibility([{ ...eftRow, status: 'cancelled' }], slotNormal, now);
  assert.equal(cancelled.eligible, false);
  assert.equal(cancelled.reason, 'membership_cancelled');

  // 7. Payment overdue
  const overdue = evaluateFallbackEligibility([{ ...eftRow, status: 'payment_overdue' }], slotNormal, now);
  assert.equal(overdue.eligible, false);
  assert.equal(overdue.reason, 'membership_payment_overdue');

  // 8. Pending enrollment
  const pending = evaluateFallbackEligibility([{ ...eftRow, status: 'pending_enrollment' }], slotNormal, now);
  assert.equal(pending.eligible, false);
  assert.equal(pending.reason, 'membership_pending');

  // 9. Expired pack & booking past expiration & zero credits
  const expired = evaluateFallbackEligibility(
    [{ ...otcRow, expires_at: '2026-12-01T00:00:00Z' }],
    slotNormal,
    now,
  );
  assert.equal(expired.eligible, false);
  assert.equal(expired.reason, 'pack_expired');

  const pastExp = evaluateFallbackEligibility(
    [otcRow],
    '2027-02-15T15:00:00Z',
    now,
  );
  assert.equal(pastExp.eligible, false);
  assert.equal(pastExp.reason, 'booking_past_pack_expiration');

  const zeroOtc = evaluateFallbackEligibility(
    [{ ...otcRow, sessions_remaining: 0 }],
    slotNormal,
    now,
  );
  assert.equal(zeroOtc.eligible, false);
  assert.equal(zeroOtc.reason, 'no_session_credits');

  const zeroEft = evaluateFallbackEligibility(
    [{ ...eftRow, sessions_per_week: 2, weekly_sessions_used: 2, weekly_period_start: '2026-12-14' }],
    slotNormal,
    now,
  );
  assert.equal(zeroEft.eligible, false);
  assert.equal(zeroEft.reason, 'no_session_credits');
});

test('PostgreSQL RPCs enforce every membership lifecycle state across booking, waitlist join, and waitlist claim', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifecycle-pg-'));
  const bin = path.dirname(execFileSync('which', ['psql'], { encoding: 'utf8' }).trim());
  const args = ['-h', dir, '-U', 'lc_test', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-X', '-Atq'];
  const sql = (input) =>
    execFileSync(path.join(bin, 'psql'), args, {
      input,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
  const rejected = (input, pattern) => assert.throws(() => sql(input), pattern);

  let started = false;
  try {
    execFileSync(
      path.join(bin, 'initdb'),
      ['-D', path.join(dir, 'data'), '-U', 'lc_test', '-A', 'trust', '--no-locale'],
      { stdio: 'pipe' },
    );
    execFileSync(
      path.join(bin, 'pg_ctl'),
      ['-D', path.join(dir, 'data'), '-l', path.join(dir, 'log'), '-o', `-k ${dir} -c listen_addresses=''`, '-w', 'start'],
      { stdio: 'pipe' },
    );
    started = true;

    // Minimal schema required by entitlement + waitlist + credit-debits migrations
    sql(`
      CREATE ROLE authenticated;
      CREATE ROLE anon;
      CREATE ROLE service_role;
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
      CREATE TABLE public.tenant_config (
        tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id),
        booking_cancel_window_hours int NOT NULL DEFAULT 24
      );
      CREATE TABLE public.locations (id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES public.tenants(id));
      CREATE TABLE public.coaches (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES public.tenants(id),
        is_active boolean NOT NULL DEFAULT true
      );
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
        family_id uuid NOT NULL REFERENCES public.families(id),
        points_balance int NOT NULL DEFAULT 0
      );
      CREATE TABLE public.points_ledger (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL,
        kid_id uuid NOT NULL,
        delta int NOT NULL,
        reason text NOT NULL,
        reference_type text,
        reference_id uuid,
        balance_after int NOT NULL
      );
      CREATE TABLE public.memberships (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL REFERENCES public.tenants(id),
        family_id uuid NOT NULL REFERENCES public.families(id),
        kid_id uuid NOT NULL REFERENCES public.kids(id),
        plan_name text NOT NULL,
        plan_type text NOT NULL,
        status text NOT NULL DEFAULT 'active',
        sessions_total int,
        sessions_remaining int,
        sessions_per_week int,
        weekly_sessions_used int NOT NULL DEFAULT 0,
        weekly_period_start date,
        expires_at timestamptz,
        pause_start date,
        pause_end date,
        paused_at timestamptz,
        cancel_at timestamptz,
        cancel_effective_at timestamptz,
        cancel_requested_at timestamptz,
        cancelled_at timestamptz,
        payment_failed_at timestamptz,
        payment_failure_count int NOT NULL DEFAULT 0,
        payment_pause_scheduled_at timestamptz,
        payment_paused_reason text,
        started_at timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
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
        status text NOT NULL DEFAULT 'confirmed',
        is_guest boolean NOT NULL DEFAULT false,
        guest_name text,
        guest_phone text,
        guest_email text,
        attended_at timestamptz,
        cancelled_at timestamptz,
        cancellation_reason text,
        session_credit_restored boolean NOT NULL DEFAULT false,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    // Apply migrations in chronological order
    for (const mig of [
      '20260603000000_booking_waitlist.sql',
      '20261219070010_booking_waitlist_two_spot_cap.sql',
      '20261226000000_member_booking_entitlement_gate.sql',
      '20261228000000_booking_credit_debits.sql',
      '20261231000001_waitlist_membership_entitlement_gate.sql',
    ]) {
      sql(fs.readFileSync(path.join(root, 'supabase/migrations', mig), 'utf8'));
    }

    const tenant = '00000000-0000-0000-0000-000000000001';
    const loc = '10000000-0000-0000-0000-000000000001';
    const coach = '20000000-0000-0000-0000-000000000001';
    const lessonType = '30000000-0000-0000-0000-000000000001';

    const newUser = '40000000-0000-0000-0000-000000000001';
    const newFam = '50000000-0000-0000-0000-000000000001';
    const newKid = '60000000-0000-0000-0000-000000000001';

    const multiUser = '40000000-0000-0000-0000-000000000002';
    const multiFam = '50000000-0000-0000-0000-000000000002';
    const kidActiveOtc = '60000000-0000-0000-0000-000000000002';
    const kidNoMem = '60000000-0000-0000-0000-000000000003';

    const eftUser = '40000000-0000-0000-0000-000000000003';
    const eftFam = '50000000-0000-0000-0000-000000000003';
    const kidEft = '60000000-0000-0000-0000-000000000004';

    const memOtc = '70000000-0000-0000-0000-000000000001';
    const memEft = '70000000-0000-0000-0000-000000000002';

    sql(`
      INSERT INTO public.tenants VALUES ('${tenant}');
      INSERT INTO public.tenant_config VALUES ('${tenant}', 24);
      INSERT INTO public.locations VALUES ('${loc}', '${tenant}');
      INSERT INTO public.coaches VALUES ('${coach}', '${tenant}', true);
      INSERT INTO public.session_types (id, tenant_id, name, type_category, is_active, capacity)
      VALUES ('${lessonType}', '${tenant}', 'Hitting Lesson', 'private', true, 1);

      INSERT INTO public.families VALUES
        ('${newFam}', '${tenant}', '${newUser}'),
        ('${multiFam}', '${tenant}', '${multiUser}'),
        ('${eftFam}', '${tenant}', '${eftUser}');
      INSERT INTO public.kids (id, family_id) VALUES
        ('${kidActiveOtc}', '${multiFam}'),
        ('${kidNoMem}', '${multiFam}'),
        ('${kidEft}', '${eftFam}');
    `);

    const slot1Start = '2027-02-05T15:00:00Z';
    const slot1End = '2027-02-05T16:00:00Z';
    const slot1Key = `${coach}_${slot1Start}`;

    const slot2Start = '2027-02-15T15:00:00Z';
    const slot2End = '2027-02-15T16:00:00Z';
    const slot2Key = `${coach}_${slot2Start}`;

    const asParent = (userId, body) => `
      BEGIN;
      SELECT set_config('request.jwt.claim.sub', '${userId}', true);
      SELECT set_config('request.jwt.claims', '{"tenant_id":"${tenant}","app_role":"parent"}', true);
      ${body}
      COMMIT;
    `;

    const checkElig = (userId, kidId, whenIso = slot1Start) =>
      JSON.parse(
        sql(
          asParent(
            userId,
            `SELECT public.check_booking_eligibility('${kidId}', '${whenIso}');`,
          ),
        )
          .split('\n')
          .pop(),
      );

    const joinWl = (userId, slotKey, startIso, endIso, kidId = null) =>
      asParent(
        userId,
        `SELECT row_to_json(public.join_waitlist(
          '${slotKey}', '${coach}', '${lessonType}', '${loc}', '${startIso}', '${endIso}'${kidId ? `, '${kidId}'` : ''}
        ));`,
      );

    const claimWl = (userId, wlId) =>
      asParent(userId, `SELECT public.claim_waitlist_spot('${wlId}');`);

    // ── 1. Brand-new account: NO kid ─────────────────────────────────────────
    rejected(joinWl(newUser, slot1Key, slot1Start, slot1End), /no_kid/);

    // ── 2. Brand-new account: kid added, NO membership ───────────────────────
    sql(`INSERT INTO public.kids (id, family_id) VALUES ('${newKid}', '${newFam}');`);
    const newElig = checkElig(newUser, newKid);
    assert.equal(newElig.eligible, false);
    assert.equal(newElig.reason, 'no_active_membership');
    rejected(joinWl(newUser, slot1Key, slot1Start, slot1End, newKid), /no_active_membership/);

    // ── 3. Active OTC pack + multi-kid scoping + atomic waitlist claim debit ─
    sql(`
      INSERT INTO public.memberships (
        id, tenant_id, family_id, kid_id, plan_name, plan_type, status,
        sessions_total, sessions_remaining, expires_at
      ) VALUES (
        '${memOtc}', '${tenant}', '${multiFam}', '${kidActiveOtc}',
        '4-Pack', 'otc', 'active', 4, 2, '2027-06-01T00:00:00Z'
      );
    `);

    // Second kid in same family has no membership -> blocked on waitlist join
    rejected(joinWl(multiUser, slot1Key, slot1Start, slot1End, kidNoMem), /no_active_membership/);

    // Active OTC kid -> joins waitlist, promoted, claims spot -> credit decrements 2 -> 1
    const wlOtc = JSON.parse(sql(joinWl(multiUser, slot1Key, slot1Start, slot1End, kidActiveOtc)).split('\n').pop());
    assert.equal(wlOtc.kid_id, kidActiveOtc);
    assert.equal(wlOtc.position, 1);

    sql(`
      UPDATE public.booking_waitlist
      SET status = 'notified', notified_at = now(), claim_deadline = now() + interval '2 hours'
      WHERE id = '${wlOtc.id}';
    `);
    const claimOtc = JSON.parse(sql(claimWl(multiUser, wlOtc.id)).split('\n').pop());
    assert.equal(claimOtc.code, 'OK');
    assert.ok(claimOtc.booking_id);
    assert.equal(sql(`SELECT sessions_remaining FROM public.memberships WHERE id = '${memOtc}'`), '1');
    assert.equal(
      sql(`SELECT count(*) FROM public.booking_credit_debits WHERE booking_id = '${claimOtc.booking_id}' AND membership_id = '${memOtc}'`),
      '1',
    );

    // ── 4. Active EFT weekly-limited (1/week) -> claim deducts weekly credit ─
    sql(`
      INSERT INTO public.memberships (
        id, tenant_id, family_id, kid_id, plan_name, plan_type, status,
        sessions_per_week, weekly_sessions_used, weekly_period_start
      ) VALUES (
        '${memEft}', '${tenant}', '${eftFam}', '${kidEft}',
        '1x Weekly EFT', 'eft', 'active', 1, 0, date_trunc('week', current_date)::date
      );
    `);

    const wlEft = JSON.parse(sql(joinWl(eftUser, slot1Key, slot1Start, slot1End, kidEft)).split('\n').pop());
    sql(`
      UPDATE public.booking_waitlist
      SET status = 'notified', notified_at = now(), claim_deadline = now() + interval '2 hours'
      WHERE id = '${wlEft.id}';
    `);
    const claimEft = JSON.parse(sql(claimWl(eftUser, wlEft.id)).split('\n').pop());
    assert.equal(claimEft.code, 'OK');
    assert.equal(sql(`SELECT weekly_sessions_used FROM public.memberships WHERE id = '${memEft}'`), '1');
    // Now 0 weekly credits left -> cannot join another waitlist this week
    rejected(joinWl(eftUser, slot2Key, slot2Start, slot2End, kidEft), /no_session_credits/);

    // Reset EFT to unlimited for remaining lifecycle transition tests
    sql(`UPDATE public.memberships SET sessions_per_week = NULL, weekly_sessions_used = 0 WHERE id = '${memEft}';`);

    // ── 5. Immediate pause -> blocked on join & claim -> resume -> allowed ───
    // Queue a waitlist entry while active, promote it, then pause before claim
    const wlBeforePause = JSON.parse(sql(joinWl(eftUser, slot1Key, slot1Start, slot1End, kidEft)).split('\n').pop());
    sql(`
      UPDATE public.booking_waitlist
      SET status = 'notified', notified_at = now(), claim_deadline = now() + interval '2 hours'
      WHERE id = '${wlBeforePause.id}';
      UPDATE public.memberships
      SET status = 'paused', pause_start = current_date, pause_end = current_date + 30
      WHERE id = '${memEft}';
    `);
    assert.equal(checkElig(eftUser, kidEft, slot1Start).reason, 'membership_paused');
    rejected(joinWl(eftUser, slot2Key, slot2Start, slot2End, kidEft), /membership_paused/);
    rejected(claimWl(eftUser, wlBeforePause.id), /membership_paused/);

    // Resume -> eligible again, claim succeeds
    sql(`UPDATE public.memberships SET status = 'active', pause_start = NULL, pause_end = NULL WHERE id = '${memEft}';`);
    assert.equal(checkElig(eftUser, kidEft, slot1Start).eligible, true);
    const claimAfterResume = JSON.parse(sql(claimWl(eftUser, wlBeforePause.id)).split('\n').pop());
    assert.equal(claimAfterResume.code, 'OK');

    // ── 6. Scheduled future pause -> allowed before window, blocked inside ───
    sql(`
      UPDATE public.memberships
      SET status = 'active', pause_start = '2027-02-10', pause_end = '2027-02-20'
      WHERE id = '${memEft}';
    `);
    assert.equal(checkElig(eftUser, kidEft, slot1Start).eligible, true);
    assert.equal(checkElig(eftUser, kidEft, slot2Start).reason, 'membership_paused');
    rejected(joinWl(eftUser, slot2Key, slot2Start, slot2End, kidEft), /membership_paused/);

    // Cancel scheduled pause -> slot inside former pause window now eligible
    sql(`UPDATE public.memberships SET pause_start = NULL, pause_end = NULL WHERE id = '${memEft}';`);
    assert.equal(checkElig(eftUser, kidEft, slot2Start).eligible, true);

    // ── 7. Cancelled -> blocked on join & claim -> reinstated -> allowed ─────
    const wlBeforeCancel = JSON.parse(sql(joinWl(eftUser, slot2Key, slot2Start, slot2End, kidEft)).split('\n').pop());
    sql(`
      UPDATE public.booking_waitlist
      SET status = 'notified', notified_at = now(), claim_deadline = now() + interval '2 hours'
      WHERE id = '${wlBeforeCancel.id}';
      UPDATE public.memberships
      SET status = 'cancelled', cancelled_at = now(), cancel_effective_at = now()
      WHERE id = '${memEft}';
    `);
    assert.equal(checkElig(eftUser, kidEft, slot2Start).reason, 'membership_cancelled');
    rejected(joinWl(eftUser, slot1Key, slot1Start, slot1End, kidEft), /membership_cancelled/);
    rejected(claimWl(eftUser, wlBeforeCancel.id), /membership_cancelled/);

    // Reinstate -> eligible again and claim succeeds
    sql(`
      UPDATE public.memberships
      SET status = 'active', cancelled_at = NULL, cancel_at = NULL, cancel_effective_at = NULL, cancel_requested_at = NULL
      WHERE id = '${memEft}';
    `);
    assert.equal(checkElig(eftUser, kidEft, slot2Start).eligible, true);
    const claimAfterReinstate = JSON.parse(sql(claimWl(eftUser, wlBeforeCancel.id)).split('\n').pop());
    assert.equal(claimAfterReinstate.code, 'OK');

    // ── 8. Failed payment (payment_overdue) -> blocked -> recovered -> active ─
    const slot3Start = '2027-02-25T15:00:00Z';
    const slot3End = '2027-02-25T16:00:00Z';
    const slot3Key = `${coach}_${slot3Start}`;
    const wlBeforeOverdue = JSON.parse(sql(joinWl(eftUser, slot3Key, slot3Start, slot3End, kidEft)).split('\n').pop());
    sql(`
      UPDATE public.booking_waitlist
      SET status = 'notified', notified_at = now(), claim_deadline = now() + interval '2 hours'
      WHERE id = '${wlBeforeOverdue.id}';
      UPDATE public.memberships
      SET status = 'payment_overdue', payment_failed_at = now(), payment_failure_count = 1
      WHERE id = '${memEft}';
    `);
    assert.equal(checkElig(eftUser, kidEft, slot3Start).reason, 'membership_payment_overdue');
    rejected(joinWl(eftUser, slot1Key, slot1Start, slot1End, kidEft), /membership_payment_overdue/);
    rejected(claimWl(eftUser, wlBeforeOverdue.id), /membership_payment_overdue/);

    // Payment recovered -> active
    sql(`
      UPDATE public.memberships
      SET status = 'active', payment_failed_at = NULL, payment_failure_count = 0
      WHERE id = '${memEft}';
    `);
    assert.equal(checkElig(eftUser, kidEft, slot3Start).eligible, true);
    const claimAfterRecovery = JSON.parse(sql(claimWl(eftUser, wlBeforeOverdue.id)).split('\n').pop());
    assert.equal(claimAfterRecovery.code, 'OK');

    // ── 9. Pending enrollment -> blocked ─────────────────────────────────────
    sql(`UPDATE public.memberships SET status = 'pending_enrollment' WHERE id = '${memEft}';`);
    assert.equal(checkElig(eftUser, kidEft, slot1Start).reason, 'membership_pending');
    rejected(joinWl(eftUser, slot1Key, slot1Start, slot1End, kidEft), /membership_pending/);
  } finally {
    if (started) {
      execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), '-m', 'immediate', 'stop'], {
        stdio: 'pipe',
      });
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('portal reinstatement, payment retry sync, Stripe webhook error check, and mobile UX wiring are in place', () => {
  const reinstateRoute = fs.readFileSync(
    path.join(root, 'portal/app/api/owner/memberships/[id]/reinstate/route.ts'),
    'utf8',
  );
  assert.match(reinstateRoute, /Only cancelled memberships can be reinstated/);
  assert.match(reinstateRoute, /cancelled_at:\s*null/);
  assert.match(reinstateRoute, /cancel_effective_at:\s*null/);
  assert.match(reinstateRoute, /error_if_incomplete/);
  assert.doesNotMatch(reinstateRoute, /stripe-create-subscription/);
  assert.match(reinstateRoute, /event_type:\s*'reinstate'/);

  const retryRoute = fs.readFileSync(
    path.join(root, 'portal/app/api/owner/memberships/[id]/retry-payment/route.ts'),
    'utf8',
  );
  assert.match(retryRoute, /syncActiveAfterPayment/);
  assert.match(retryRoute, /status:\s*'active'/);
  assert.match(retryRoute, /payment_failed_at:\s*null/);
  assert.match(retryRoute, /payment_failure_count:\s*0/);

  const memberDetail = fs.readFileSync(
    path.join(root, 'portal/app/owner/members/[id]/MemberDetailContent.tsx'),
    'utf8',
  );
  assert.match(memberDetail, /\/api\/owner\/memberships\/\$\{member\.id\}\/reinstate/);
  assert.match(memberDetail, /\/api\/owner\/memberships\/\$\{member\.id\}\/retry-payment/);
  assert.match(memberDetail, /Reinstate Membership/);
  assert.match(memberDetail, /Retry Payment/);

  const webhook = fs.readFileSync(
    path.join(root, 'supabase/functions/stripe-webhook/index.ts'),
    'utf8',
  );
  assert.match(webhook, /recoveryUpdateErr/);
  assert.match(webhook, /invoice\.payment_succeeded membership update error/);

  const bookScreen = fs.readFileSync(path.join(root, 'src/screens/Book/BookScreen.tsx'), 'utf8');
  assert.match(bookScreen, /Add Athlete/);
  assert.match(bookScreen, /Update Payment Method/);
  assert.match(bookScreen, /refetchEligibility/);
  assert.match(bookScreen, /refetchMembership/);

  const summarySection = fs.readFileSync(
    path.join(root, 'src/screens/Book/components/SummarySection.tsx'),
    'utf8',
  );
  assert.match(summarySection, /useActiveMembership\(activeKid\?\.id\)/);
  assert.match(summarySection, /hasSlotSelection/);
  assert.match(summarySection, /inlineBlockMessage/);
  assert.match(summarySection, /kid_id:\s*activeKid\.id/);

  const membershipDetails = fs.readFileSync(
    path.join(root, 'src/screens/Me/MembershipDetailsScreen.tsx'),
    'utf8',
  );
  assert.match(membershipDetails, /Payment Overdue/);
  assert.match(membershipDetails, /Pending Enrollment/);
  assert.match(membershipDetails, /Cancelled/);

  const paymentMethod = fs.readFileSync(
    path.join(root, 'src/screens/Me/PaymentMethodScreen.tsx'),
    'utf8',
  );
  assert.match(paymentMethod, /queryKey:\s*\['booking_eligibility'\]/);
  assert.match(paymentMethod, /queryKey:\s*\['active_membership'\]/);

  const homeScreen = fs.readFileSync(
    path.join(root, 'src/screens/Home/HomeScreen.tsx'),
    'utf8',
  );
  assert.match(homeScreen, /membership\.status !== 'cancelled'/);
  assert.match(homeScreen, /membership\.status !== 'pending_enrollment'/);
  assert.match(membershipDetails, /hasUpgradePlans && membership\.status === 'active'/);
});

test('portal EFT reinstate handles canceled prior sub with staff_enrollment_request_id, declined charge, and re-attach without corrupting DB status', async () => {
  const prevStripeKey = process.env.STRIPE_SECRET_KEY;
  const prevFetch = globalThis.fetch;
  process.env.STRIPE_SECRET_KEY = 'sk_test_reinstate_unit';

  function makeMockDb(memRow) {
    const updates = [];
    const auditInserts = [];
    const db = {
      _updates: updates,
      _auditInserts: auditInserts,
      from(table) {
        if (table === 'memberships') {
          return {
            select() {
              const chain = {
                eq() { return chain; },
                async maybeSingle() { return { data: { ...memRow }, error: null }; },
              };
              return chain;
            },
            update(payload) {
              updates.push(payload);
              const chain = {
                eq() { return chain; },
                select() {
                  return Promise.resolve({ data: [{ id: memRow.id }], error: null });
                },
              };
              return chain;
            },
          };
        }
        if (table === 'locations') {
          return {
            select() {
              const chain = {
                eq() { return chain; },
                async maybeSingle() {
                  return {
                    data: { stripe_account_id: 'acct_test_1', stripe_onboarding_status: 'connected' },
                    error: null,
                  };
                },
              };
              return chain;
            },
          };
        }
        if (table === 'membership_admin_events') {
          return {
            insert(row) {
              auditInserts.push(row);
              return Promise.resolve({ data: [row], error: null });
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    };
    return db;
  }

  function loadReinstateRoute(mockDb) {
    return loadTsModule('portal/app/api/owner/memberships/[id]/reinstate/route.ts', {
      'next/server': {
        NextResponse: {
          json(body, init) {
            return {
              status: init?.status ?? 200,
              async json() { return body; },
            };
          },
        },
      },
      '@/lib/supabase/requestAuth': {
        getRequestAuth: async () => ({
          user: { id: 'owner-1', email: 'owner@example.com' },
          session: {
            access_token: 'tok',
            user: { id: 'owner-1', email: 'owner@example.com' },
          },
        }),
      },
      '@/lib/auth': {
        readAppRole: () => 'owner',
        readTenantId: () => 'tenant-1',
      },
      '@/lib/supabase/serviceClient': {
        createServiceClient: () => mockDb,
      },
      '@/lib/agent/ceiling': {
        AGENT_CEILING_HEADER: 'x-agent-payment-ceiling',
        ceilingDenial: () => null,
      },
    });
  }

  function makeReq(body = {}) {
    return {
      headers: new Headers(),
      async json() { return body; },
    };
  }

  try {
    // ── Case 1: Prior sub is `canceled` AND `staff_enrollment_request_id` is set ──
    const mem1 = {
      id: 'mem-eft-1',
      tenant_id: 'tenant-1',
      family_id: 'fam-1',
      kid_id: 'kid-1',
      plan_name: 'Unlimited Monthly',
      plan_type: 'eft',
      status: 'cancelled',
      amount_cents: 19900,
      stripe_price_id: 'price_123',
      sessions_remaining: null,
      expires_at: null,
      stripe_subscription_id: 'sub_old_canceled',
      staff_enrollment_request_id: 'enroll-req-99',
      families: {
        stripe_connected_customer_id: 'cus_123',
        primary_location_id: 'loc-1',
      },
    };
    const db1 = makeMockDb(mem1);
    const stripeCalls1 = [];
    globalThis.fetch = async (url, init) => {
      stripeCalls1.push({ url, method: init?.method ?? 'GET', body: init?.body, headers: init?.headers });
      if (url.endsWith('/subscriptions/sub_old_canceled')) {
        return { ok: true, status: 200, json: async () => ({ id: 'sub_old_canceled', status: 'canceled' }) };
      }
      if (url.includes('/payment_methods?type=card')) {
        return { ok: true, status: 200, json: async () => ({ data: [{ id: 'pm_card_1' }] }) };
      }
      if (url.endsWith('/subscriptions') && init?.method === 'POST') {
        assert.match(String(init.body), /payment_behavior=error_if_incomplete/);
        assert.match(String(init.headers['Idempotency-Key']), /^reinstate-mem-eft-1-/);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'sub_new_active',
            status: 'active',
            current_period_end: 1800000000,
          }),
        };
      }
      throw new Error(`Unexpected fetch ${url}`);
    };

    const route1 = loadReinstateRoute(db1);
    const res1 = await route1.POST(makeReq(), { params: Promise.resolve({ id: 'mem-eft-1' }) });
    const body1 = await res1.json();
    assert.equal(res1.status, 200);
    assert.equal(body1.ok, true);
    assert.equal(body1.status, 'active');
    assert.equal(body1.subscription_id, 'sub_new_active');
    assert.equal(body1.reattached, false);
    assert.equal(db1._updates.length, 1);
    assert.equal(db1._updates[0].status, 'active');
    assert.equal(db1._updates[0].stripe_subscription_id, 'sub_new_active');
    assert.equal(db1._updates[0].cancelled_at, null);
    assert.equal(db1._auditInserts[0].event_type, 'reinstate');

    // ── Case 2: Initial reinstatement charge declines (Stripe 402 card_error) ──
    const db2 = makeMockDb(mem1);
    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/subscriptions/sub_old_canceled')) {
        return { ok: true, status: 200, json: async () => ({ id: 'sub_old_canceled', status: 'canceled' }) };
      }
      if (url.includes('/payment_methods?type=card')) {
        return { ok: true, status: 200, json: async () => ({ data: [{ id: 'pm_card_declined' }] }) };
      }
      if (url.endsWith('/subscriptions') && init?.method === 'POST') {
        return {
          ok: false,
          status: 402,
          json: async () => ({ error: { type: 'card_error', message: 'Your card was declined.' } }),
        };
      }
      throw new Error(`Unexpected fetch ${url}`);
    };

    const route2 = loadReinstateRoute(db2);
    const res2 = await route2.POST(makeReq(), { params: Promise.resolve({ id: 'mem-eft-1' }) });
    const body2 = await res2.json();
    assert.equal(res2.status, 422);
    assert.equal(body2.ok, false);
    assert.equal(body2.notPerformed, true);
    assert.match(body2.error, /Your card was declined/);
    assert.equal(db2._updates.length, 0, 'DB must remain untouched (cancelled) on declined charge');

    // ── Case 3: Defensive guard if Stripe returns `incomplete` subscription ──
    const db3 = makeMockDb(mem1);
    let deletedSub = false;
    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/subscriptions/sub_old_canceled')) {
        return { ok: true, status: 200, json: async () => ({ id: 'sub_old_canceled', status: 'canceled' }) };
      }
      if (url.includes('/payment_methods?type=card')) {
        return { ok: true, status: 200, json: async () => ({ data: [{ id: 'pm_card_1' }] }) };
      }
      if (url.endsWith('/subscriptions') && init?.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ id: 'sub_incomplete', status: 'incomplete' }) };
      }
      if (url.endsWith('/subscriptions/sub_incomplete') && init?.method === 'DELETE') {
        deletedSub = true;
        return { ok: true, status: 200, json: async () => ({ id: 'sub_incomplete', status: 'canceled' }) };
      }
      throw new Error(`Unexpected fetch ${url}`);
    };

    const route3 = loadReinstateRoute(db3);
    const res3 = await route3.POST(makeReq(), { params: Promise.resolve({ id: 'mem-eft-1' }) });
    const body3 = await res3.json();
    assert.equal(res3.status, 422);
    assert.equal(body3.notPerformed, true);
    assert.equal(deletedSub, true, 'incomplete subscription must be cancelled immediately');
    assert.equal(db3._updates.length, 0, 'DB must remain cancelled when subscription is incomplete');

    // ── Case 4: Prior sub is still `active` with `cancel_at_period_end: true` -> re-attach ──
    const db4 = makeMockDb({ ...mem1, stripe_subscription_id: 'sub_active_pending_cancel' });
    let clearedCancel = false;
    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/subscriptions/sub_active_pending_cancel') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'sub_active_pending_cancel',
            status: 'active',
            cancel_at_period_end: true,
            current_period_end: 1800000000,
          }),
        };
      }
      if (url.endsWith('/subscriptions/sub_active_pending_cancel') && init?.method === 'POST') {
        clearedCancel = true;
        assert.match(String(init.body), /cancel_at_period_end=false/);
        return { ok: true, status: 200, json: async () => ({ id: 'sub_active_pending_cancel', status: 'active' }) };
      }
      throw new Error(`Unexpected fetch ${url}`);
    };

    const route4 = loadReinstateRoute(db4);
    const res4 = await route4.POST(makeReq(), { params: Promise.resolve({ id: 'mem-eft-1' }) });
    const body4 = await res4.json();
    assert.equal(res4.status, 200);
    assert.equal(body4.reattached, true);
    assert.equal(clearedCancel, true);
    assert.equal(db4._updates.length, 1);
    assert.equal(db4._updates[0].status, 'active');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevStripeKey === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = prevStripeKey;
  }
});
