const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '../..');
const sandbox = require('node:module').createRequire(
  path.resolve(root, 'artifacts/mockup-sandbox/package.json'),
);
const React = sandbox('react');
const { act, create } = sandbox('react-test-renderer');

function loadTs(module, file) {
  const original = module.require.bind(module);
  module.require = (id) => {
    if (id === '@/app/owner/schedule/actions') return {};
    if (id === '@/components/crm/CRMAppointmentReschedule') {
      return { __esModule: true, default: () => null };
    }
    if (id === 'react' || id.startsWith('react/')) return sandbox(id);
    if (id.startsWith('@/')) {
      const base = path.resolve(root, 'portal', id.slice(2));
      for (const ext of ['.ts', '.tsx', '.js', '.cjs', '']) {
        if (fs.existsSync(base + ext) && fs.statSync(base + ext).isFile()) {
          return original(base + ext);
        }
      }
      return original(base);
    }
    return original(id);
  };
  module._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
    file,
  );
}

require.extensions['.ts'] = loadTs;
require.extensions['.tsx'] = loadTs;

const {
  summarizeAthleteMembership,
  getAthleteBookingBlockReason,
  formatPortalBookingError,
  formatEligibilityBanner,
  membershipBadgeMeta,
} = require('../lib/bookingEntitlement.ts');

const mobileEntitlement = require('../../src/utils/bookingEntitlement.ts');
const { AppointmentPanel } = require('../components/calendar/AppointmentPanel.tsx');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function baseRow(overrides = {}) {
  return {
    id: 'mem-1',
    kid_id: 'kid-1',
    plan_name: '4-Pack Lessons',
    plan_type: 'otc',
    status: 'active',
    sessions_total: 4,
    sessions_remaining: 3,
    sessions_per_week: null,
    weekly_sessions_used: 0,
    weekly_period_start: null,
    expires_at: '2027-01-31T23:59:59Z',
    pause_start: null,
    pause_end: null,
    cancel_effective_at: null,
    started_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

test('summarizeAthleteMembership classifies all membership states accurately', () => {
  const now = new Date('2026-12-16T18:00:00Z');

  // 1. No membership
  const none = summarizeAthleteMembership([], now);
  assert.equal(none.status, 'none');
  assert.equal(none.eligible, false);
  assert.match(none.blockReason, /No active membership/i);

  // 2. Active 4-pack with credits & future expiry
  const activePack = summarizeAthleteMembership([baseRow()], now);
  assert.equal(activePack.status, 'active');
  assert.equal(activePack.eligible, true);
  assert.equal(activePack.sessionsRemaining, 3);
  assert.equal(activePack.sessionsTotal, 4);
  assert.equal(activePack.blockReason, null);

  // 3. Expired pack
  const expiredPack = summarizeAthleteMembership(
    [baseRow({ expires_at: '2026-12-10T23:59:59Z' })],
    now,
  );
  assert.equal(expiredPack.status, 'expired');
  assert.equal(expiredPack.eligible, false);
  assert.match(expiredPack.blockReason, /expired/i);

  // 4. Zero-credit pack
  const zeroPack = summarizeAthleteMembership(
    [baseRow({ sessions_remaining: 0 })],
    now,
  );
  assert.equal(zeroPack.eligible, false);
  assert.match(zeroPack.blockReason, /0 session credits/i);

  // 5. Paused status
  const paused = summarizeAthleteMembership(
    [baseRow({ status: 'paused', pause_end: '2027-01-05' })],
    now,
  );
  assert.equal(paused.status, 'paused');
  assert.equal(paused.eligible, false);
  assert.match(paused.blockReason, /paused/i);

  // 6. Active row inside scheduled pause window today
  const scheduledPausedToday = summarizeAthleteMembership(
    [baseRow({ status: 'active', pause_start: '2026-12-15', pause_end: '2026-12-25' })],
    now,
  );
  assert.equal(scheduledPausedToday.status, 'paused');
  assert.equal(scheduledPausedToday.eligible, false);

  // 7. Active row with FUTURE scheduled pause is eligible today, but blocked on pause dates
  const futurePause = summarizeAthleteMembership(
    [baseRow({ status: 'active', pause_start: '2026-12-20', pause_end: '2026-12-30' })],
    now,
  );
  assert.equal(futurePause.status, 'active');
  assert.equal(futurePause.eligible, true);
  assert.equal(
    getAthleteBookingBlockReason(futurePause, ['2026-12-18T18:00:00Z']),
    null,
  );
  assert.match(
    getAthleteBookingBlockReason(futurePause, ['2026-12-22T18:00:00Z']),
    /scheduled pause/i,
  );

  // 8. Cancelled membership
  const cancelled = summarizeAthleteMembership(
    [baseRow({ status: 'cancelled' })],
    now,
  );
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.eligible, false);
  assert.match(cancelled.blockReason, /cancelled/i);

  // 9. Newer active pack wins over older cancelled membership
  const recovered = summarizeAthleteMembership(
    [
      baseRow({ id: 'old', status: 'cancelled', started_at: '2026-10-01T00:00:00Z' }),
      baseRow({ id: 'new', status: 'active', sessions_remaining: 4, started_at: '2026-12-10T00:00:00Z' }),
    ],
    now,
  );
  assert.equal(recovered.status, 'active');
  assert.equal(recovered.eligible, true);
  assert.equal(recovered.sessionsRemaining, 4);

  // 10. Booking date past pack expiration is blocked
  assert.match(
    getAthleteBookingBlockReason(activePack, ['2027-02-05T18:00:00Z']),
    /expiration date/i,
  );
  assert.equal(
    getAthleteBookingBlockReason(activePack, ['2027-01-15T18:00:00Z']),
    null,
  );

  assert.equal(membershipBadgeMeta('none').label, 'No Membership');
  assert.equal(membershipBadgeMeta('expired').label, 'Expired');
  assert.equal(membershipBadgeMeta('paused').label, 'Paused');
});

test('portal and mobile error formatters map every backend entitlement error code', () => {
  const codes = [
    'no_active_membership',
    'membership_paused',
    'membership_cancelled',
    'pack_expired',
    'booking_past_pack_expiration',
    'no_session_credits',
    'membership_payment_overdue',
    'membership_pending',
  ];

  for (const code of codes) {
    const portalMsg = formatPortalBookingError(code, { expiresAt: '2027-01-31T00:00:00Z' });
    assert.ok(portalMsg.length > 10 && !portalMsg.includes(code), `portal failed for ${code}`);

    const mobileMsg = mobileEntitlement.formatBookingErrorMessage(new Error(code), {
      expiresAt: '2027-01-31T00:00:00Z',
    });
    assert.ok(mobileMsg && mobileMsg.length > 10 && !mobileMsg.includes(code), `mobile failed for ${code}`);

    const banner = formatEligibilityBanner({
      eligible: false,
      reason: code,
      membership_id: null,
      plan_name: null,
      plan_type: 'otc',
      status: 'none',
      sessions_remaining: 0,
      sessions_total: 4,
      weekly_remaining: null,
      weekly_total: null,
      expires_at: '2027-01-31T00:00:00Z',
      pause_start: '2026-12-20',
      pause_end: '2026-12-30',
      cancel_effective_at: null,
    });
    assert.ok(banner.length > 10 && !banner.includes(code), `banner failed for ${code}`);
  }
});

test('AppointmentPanel displays membership status badges and blocks booking ineligible members', async () => {
  const now = new Date('2026-12-16T18:00:00Z');
  const pausedContact = {
    id: 'kid-paused',
    name: 'Sam Paused',
    membership: summarizeAthleteMembership([baseRow({ status: 'paused', pause_end: '2027-01-10' })], now),
  };
  const activeContact = {
    id: 'kid-active',
    name: 'Alex Active',
    membership: summarizeAthleteMembership([baseRow({ sessions_remaining: 3, sessions_total: 4 })], now),
  };

  let tree;
  await act(async () => {
    tree = create(
      React.createElement(AppointmentPanel, {
        mode: 'create',
        locationId: 'loc-1',
        event: null,
        start: new Date('2027-01-10T15:00:00Z'),
        calendars: [
          {
            id: 'member',
            name: 'Member Classes',
            kind: 'member',
            slug: 'member',
            mode: 'Shared pool',
            hosts: [{ id: 's1', name: 'Coach Alex' }],
          },
        ],
        staff: [{ id: 's1', name: 'Coach Alex' }],
        snapshot: null,
        fixtures: {
          contacts: [pausedContact, activeContact],
          types: [{ id: 't1', name: 'Hitting Lesson', type_category: 'private', duration_minutes: 60 }],
          capacityReady: true,
        },
        onClose() {},
        onSaved() {},
        onSnapshot() {},
      }),
    );
  });

  // Search for Sam Paused
  const contactInput = tree.root.findByProps({ 'aria-label': 'Contact' });
  await act(async () => {
    contactInput.props.onChange({ target: { value: 'Sam' } });
  });
  let serialized = JSON.stringify(tree.toJSON());
  assert.match(serialized, /Paused/);
  assert.match(serialized, /4-Pack Lessons/);

  const buttonText = (btn) =>
    btn.findAll(() => true)
      .flatMap((n) => (Array.isArray(n.children) ? n.children : []))
      .filter((c) => typeof c === 'string')
      .join(' ');

  // Click Sam Paused
  const samBtn = tree.root.findAllByType('button').find((b) => buttonText(b).includes('Sam Paused'));
  assert.ok(samBtn, 'expected Sam Paused search result button');
  await act(async () => {
    samBtn.props.onClick();
  });

  // Select staff so only membership block prevents submission
  const staffSelect = tree.root.findByProps({ 'aria-label': 'Staff' });
  await act(async () => {
    staffSelect.props.onChange({ target: { value: 's1' } });
  });

  const saveBtn = tree.root.findByProps({ type: 'submit' });
  assert.equal(saveBtn.props.disabled, true, 'Save button must be disabled for paused member');
  assert.match(JSON.stringify(tree.toJSON()), /paused/i);

  // Switch to Alex Active
  await act(async () => {
    contactInput.props.onChange({ target: { value: 'Alex' } });
  });
  const alexBtn = tree.root.findAllByType('button').find((b) => buttonText(b).includes('Alex Active'));
  assert.ok(alexBtn, 'expected Alex Active search result button');
  await act(async () => {
    alexBtn.props.onClick();
  });

  const saveBtnAfter = tree.root.findByProps({ type: 'submit' });
  assert.equal(saveBtnAfter.props.disabled, false, 'Save button must be enabled for active 4-pack member before expiry');
  assert.match(JSON.stringify(tree.toJSON()), /3\/4 credits/);

  await act(async () => tree.unmount());
});

test('SQL migration and direct web booking link enforce strict member gate & timely cancel credit restore', () => {
  const sql = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261226000000_member_booking_entitlement_gate.sql'),
    'utf8',
  );
  assert.match(sql, /ADD COLUMN IF NOT EXISTS expires_at timestamptz/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.evaluate_booking_entitlement_internal/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.check_booking_eligibility/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.check_booking_eligibility\(uuid, timestamptz\) TO authenticated/);
  assert.match(sql, /'no_active_membership'/);
  assert.match(sql, /'membership_paused'/);
  assert.match(sql, /'membership_cancelled'/);
  assert.match(sql, /'pack_expired'/);
  assert.match(sql, /'booking_past_pack_expiration'/);
  assert.match(sql, /'no_session_credits'/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.cancel_booking_policy_internal/);
  assert.match(sql, /v_is_timely/);
  assert.match(sql, /public\.restore_session_credit\(p_booking_id\)/);

  const webBooking = fs.readFileSync(
    path.join(root, 'portal/app/book/[tenantSlug]/BookingClient.tsx'),
    'utf8',
  );
  assert.doesNotMatch(webBooking, /handleSignUp|Create Account & Continue/);
  assert.match(webBooking, /check_booking_eligibility/);
  assert.match(webBooking, /formatPortalBookingError/);
});
