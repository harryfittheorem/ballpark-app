const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const repoRoot = path.resolve(__dirname, '../..');
const portalRoot = path.resolve(__dirname, '..');

function transpileAndLoad(absPath, mocks = {}, baseDir = portalRoot) {
  const source = ts.transpileModule(fs.readFileSync(absPath, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  function scopedRequire(id) {
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (id.endsWith('.css')) return {};
    if (id.startsWith('@/') || id.startsWith('.')) {
      const target = id.startsWith('@/')
        ? path.join(baseDir, id.slice(2))
        : path.resolve(path.dirname(absPath), id);
      const found = [target, `${target}.ts`, `${target}.tsx`].find(
        (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile(),
      );
      if (found) return transpileAndLoad(found, mocks, baseDir);
    }
    return require(id);
  }
  new Function('require', 'exports', 'module', source)(scopedRequire, mod.exports, mod);
  return mod.exports;
}

test('member_self_check_in migration enforces ownership, window, status, idempotency, and attendance guard', () => {
  const sql = fs.readFileSync(
    path.join(repoRoot, 'supabase/migrations/20261227000000_member_self_check_in.sql'),
    'utf8',
  );
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.member_self_check_in\(p_booking_id uuid\)/);
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /f\.parent_user_id = v_user_id/);
  assert.match(sql, /IF v_booking\.status = 'completed' THEN\s+RETURN row_to_json\(v_booking\);/);
  assert.match(sql, /v_booking\.status NOT IN \('pending', 'confirmed'\)/);
  assert.match(sql, /v_booking\.scheduled_start - interval '30 minutes'/);
  assert.match(sql, /v_booking\.scheduled_start \+ interval '15 minutes'/);
  assert.match(sql, /set_config\('app\.booking_attendance', 'on', true\)/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.member_self_check_in\(uuid\) TO authenticated;/);
});

test('mobile selfCheckIn helpers enforce 30-min early through 15-min late window and error mapping', () => {
  const selfCheckIn = transpileAndLoad(
    path.join(repoRoot, 'src/utils/selfCheckIn.ts'),
    {
      '@/utils/error': { errorMessage: (err) => (err instanceof Error ? err.message : String(err)) },
    },
    path.join(repoRoot, 'src'),
  );

  const startIso = '2026-12-16T18:00:00.000Z';
  const startMs = Date.parse(startIso);
  const MIN = 60 * 1000;

  assert.equal(selfCheckIn.isWithinSelfCheckInWindow(startIso, startMs - 31 * MIN), false);
  assert.equal(selfCheckIn.isWithinSelfCheckInWindow(startIso, startMs - 30 * MIN), true);
  assert.equal(selfCheckIn.isWithinSelfCheckInWindow(startIso, startMs), true);
  assert.equal(selfCheckIn.isWithinSelfCheckInWindow(startIso, startMs + 15 * MIN), true);
  assert.equal(selfCheckIn.isWithinSelfCheckInWindow(startIso, startMs + 16 * MIN), false);
  assert.equal(selfCheckIn.isWithinSelfCheckInWindow('invalid', startMs), false);

  assert.equal(
    selfCheckIn.canMemberSelfCheckIn({ status: 'confirmed', scheduled_start: startIso }, startMs - 10 * MIN),
    true,
  );
  assert.equal(
    selfCheckIn.canMemberSelfCheckIn({ status: 'pending', scheduled_start: startIso }, startMs + 5 * MIN),
    true,
  );
  assert.equal(
    selfCheckIn.canMemberSelfCheckIn({ status: 'completed', scheduled_start: startIso }, startMs),
    false,
  );
  assert.equal(
    selfCheckIn.canMemberSelfCheckIn({ status: 'cancelled', scheduled_start: startIso }, startMs),
    false,
  );
  assert.equal(
    selfCheckIn.canMemberSelfCheckIn({ status: 'no_show', scheduled_start: startIso }, startMs),
    false,
  );
  assert.equal(
    selfCheckIn.canMemberSelfCheckIn({ status: 'confirmed', scheduled_start: startIso }, startMs - 45 * MIN),
    false,
  );

  assert.equal(selfCheckIn.isBookingCheckedIn({ status: 'completed' }), true);
  assert.equal(selfCheckIn.isBookingCheckedIn({ status: 'confirmed' }), false);

  assert.match(selfCheckIn.formatSelfCheckInError(new Error('CHECK_IN_TOO_EARLY')), /30 minutes before/);
  assert.match(selfCheckIn.formatSelfCheckInError(new Error('CHECK_IN_WINDOW_CLOSED')), /15 minutes after/);
  assert.match(selfCheckIn.formatSelfCheckInError(new Error('INVALID_STATUS')), /no longer be checked in/);
});

test('calendar grid Undo window and bookingToEvent metadata', () => {
  const grid = transpileAndLoad(path.join(portalRoot, 'lib/calendar/grid.ts'));
  const now = Date.parse('2026-12-16T18:10:00.000Z');

  assert.equal(grid.isWithinCheckInUndoWindow('2026-12-16T18:06:00.000Z', now), true);
  assert.equal(grid.isWithinCheckInUndoWindow('2026-12-16T18:05:00.000Z', now), false);
  assert.equal(grid.isWithinCheckInUndoWindow('2026-12-16T18:00:00.000Z', now), false);
  assert.equal(grid.isWithinCheckInUndoWindow(null, now), false);

  const event = grid.bookingToEvent({
    id: 'b-1',
    kidName: 'Maya Rivera',
    coachId: 'c-1',
    coachName: 'Coach Jordan',
    actualCoachId: 'c-2',
    actualCoachName: 'Coach Taylor',
    attendedAt: '2026-12-16T18:06:00.000Z',
    sessionTypeCategory: 'private',
    scheduledStart: '2026-12-16T18:00:00.000Z',
    scheduledEnd: '2026-12-16T19:00:00.000Z',
    status: 'completed',
  });
  assert.equal(event.coachId, 'c-1');
  assert.equal(event.actualCoachId, 'c-2');
  assert.equal(event.actualCoachName, 'Coach Taylor');
  assert.equal(event.attendedAt, '2026-12-16T18:06:00.000Z');
  assert.equal(event.sessionTypeCategory, 'private');
});

test('UpcomingPanel renders Check In, No-Show, actual staff selector, Checked In badge, and 5-min Undo', () => {
  const { UpcomingPanel } = transpileAndLoad(
    path.join(portalRoot, 'components/calendar/UpcomingPanel.tsx'),
    {
      './AppointmentPanel': { AppointmentPanel: () => null },
      './outcome': { applyAppointmentOutcome: async () => {} },
    },
  );

  const nowIso = new Date().toISOString();
  const recentAttendedAt = new Date(Date.now() - 60 * 1000).toISOString();
  const oldAttendedAt = new Date(Date.now() - 10 * 60 * 1000).toISOString();

  const html = renderToStaticMarkup(
    React.createElement(UpcomingPanel, {
      locationId: 'loc-1',
      list: 'today',
      status: 'all',
      calendars: [],
      staff: [
        { id: 'c-1', name: 'Coach Alex' },
        { id: 'c-2', name: 'Coach Sam' },
      ],
      snapshot: null,
      onList() {},
      onSaved() {},
      onSnapshot() {},
      events: [
        {
          id: 'ev-1',
          title: 'Leo Martinez',
          calendarId: 'members',
          calendarName: 'Member sessions',
          staff: 'Coach Alex',
          coachId: 'c-1',
          sessionTypeCategory: 'private',
          start: nowIso,
          startsAt: nowIso,
          end: nowIso,
          status: 'confirmed',
          phone: null,
          email: null,
          attending: null,
          conversationHref: null,
          contactHref: null,
          leadAppointmentId: null,
          bookingId: 'ev-1',
        },
        {
          id: 'ev-2',
          title: 'Chloe Park',
          calendarId: 'members',
          calendarName: 'Member sessions',
          staff: 'Coach Sam',
          coachId: 'c-2',
          attendedAt: recentAttendedAt,
          start: nowIso,
          startsAt: nowIso,
          end: nowIso,
          status: 'completed',
          phone: null,
          email: null,
          attending: null,
          conversationHref: null,
          contactHref: null,
          leadAppointmentId: null,
          bookingId: 'ev-2',
        },
        {
          id: 'ev-3',
          title: 'Ethan Brooks',
          calendarId: 'members',
          calendarName: 'Member sessions',
          staff: 'Coach Alex',
          coachId: 'c-1',
          attendedAt: oldAttendedAt,
          start: nowIso,
          startsAt: nowIso,
          end: nowIso,
          status: 'completed',
          phone: null,
          email: null,
          attending: null,
          conversationHref: null,
          contactHref: null,
          leadAppointmentId: null,
          bookingId: 'ev-3',
        },
      ],
    }),
  );

  assert.match(html, /aria-label="Search by name"/);
  assert.match(html, /aria-label="Actual staff for Leo Martinez"/);
  assert.match(html, />Check In</);
  assert.match(html, />No-Show</);
  assert.match(html, /Checked in/);
  // Exactly one Undo button (for Chloe Park, within 5 min; not for Ethan Brooks at 10 min ago)
  const undoMatches = html.match(/>Undo</g) ?? [];
  assert.equal(undoMatches.length, 1);
});

test('TodayDashboardContent renders one-tap Check In, Checked In chip, and 5-min Undo on booking rows', () => {
  const { TodayDashboardContent } = transpileAndLoad(
    path.join(portalRoot, 'app/owner/dashboard/TodayDashboardContent.tsx'),
    {
      'next/navigation': { useRouter: () => ({ push() {}, refresh() {} }) },
      '@/app/admin/check-in/actions': {
        checkInBookingAction: async () => ({ ok: true, data: { id: 'b-1', status: 'completed', attended_at: new Date().toISOString(), cage_number: null, actual_coach_id: 'c-1' } }),
        undoCheckInAction: async () => ({ ok: true, data: { id: 'b-2', status: 'confirmed', attended_at: null, cage_number: null, actual_coach_id: null } }),
      },
      '@/components/owner/PlayerLink': {
        PlayerLink: ({ name }) => React.createElement('span', null, name),
      },
    },
  );

  const nowIso = new Date().toISOString();
  const recentAttendedAt = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const html = renderToStaticMarkup(
    React.createElement(TodayDashboardContent, {
      tenantName: 'Infinite Hitting',
      data: {
        stats: {
          sessionsToday: 3,
          revenueToday: 300,
          collectedToday: 150,
          collectedTodayCount: 1,
          activeMembers: 42,
          coachesToday: 2,
        },
        preChargeReevalCount: 0,
        anniversaryCount: 0,
        upcomingBookings: [],
        todayBookings: [
          {
            id: 'b-1',
            kidId: 'k-1',
            kidName: 'Noah Kim',
            coachId: 'c-1',
            coachName: 'Coach Alex',
            sessionType: 'Private',
            basePriceCents: 10000,
            status: 'confirmed',
            attendedAt: null,
            scheduledStart: nowIso,
            scheduledEnd: nowIso,
            cage: 'Cage 1',
          },
          {
            id: 'b-2',
            kidId: 'k-2',
            kidName: 'Ava Patel',
            coachId: 'c-1',
            coachName: 'Coach Alex',
            sessionType: 'Private',
            basePriceCents: 10000,
            status: 'completed',
            attendedAt: recentAttendedAt,
            scheduledStart: nowIso,
            scheduledEnd: nowIso,
            cage: 'Cage 2',
          },
          {
            id: 'b-3',
            kidId: 'k-3',
            kidName: 'Liam Chen',
            coachId: 'c-1',
            coachName: 'Coach Alex',
            sessionType: 'Private',
            basePriceCents: 10000,
            status: 'cancelled',
            attendedAt: null,
            scheduledStart: nowIso,
            scheduledEnd: nowIso,
            cage: null,
          },
        ],
      },
    }),
  );

  assert.match(html, /aria-label="Check in Noah Kim"/);
  assert.match(html, /Checked In/);
  assert.match(html, /aria-label="Undo check-in for Ava Patel"/);
  assert.doesNotMatch(html, /aria-label="Check in Liam Chen"/);
});
