/**
 * Book Session through the live (non-preview) code paths. Every request that
 * leaves the dev server is answered here, so nothing reaches a real backend.
 * Response shapes follow the portal routes and database functions.
 */
import { expect, test, type Page, type Route } from '@playwright/test';

const LOCATION = '44444444-4444-4444-8444-444444444444';
const TENANT = '11111111-1111-4111-8111-111111111111';
const USER = '99999999-9999-4999-8999-999999999999';
const KID = '40000000-0000-4000-8000-000000000001';
const FAMILY = '30000000-0000-4000-8000-000000000001';
const COACH = '50000000-0000-4000-8000-000000000001';
const LESSON = '60000000-0000-4000-8000-000000000001';
const RENTAL = '60000000-0000-4000-8000-000000000002';
const BOOKING = '70000000-0000-4000-8000-000000000001';

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const claims = { sub: USER, app_role: 'owner', tenant_id: TENANT, role: 'authenticated', exp: 4102444800 };
const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.sig`;
const user = { id: USER, aud: 'authenticated', role: 'authenticated', email: 'gm@example.test',
  app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
const session = { access_token: token, refresh_token: 'r', token_type: 'bearer', expires_in: 3600,
  expires_at: 4102444800, user };

const allDay = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, windows: [{ start: '09:00', end: '17:00' }] }));
const tables: Record<string, Record<string, unknown>[]> = {
  locations: [{ id: LOCATION, tenant_id: TENANT, name: 'Test Academy', timezone: 'America/Chicago', cage_rental_enabled: true }],
  staff_locations: [{ user_id: USER, location_id: LOCATION }],
  session_types: [
    { id: LESSON, name: 'Hitting Lesson', type_category: 'private', duration_minutes: 60, capacity: 1, is_active: true },
    { id: RENTAL, name: 'Cage Rental', type_category: 'cage', duration_minutes: 60, capacity: 1, is_active: true },
  ],
  coaches: [{ id: COACH, first_name: 'Pat', last_name: 'Lee', is_active: true }],
  coach_locations: [{ coach_id: COACH, location_id: LOCATION }],
  coach_availability: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    coach_id: COACH, location_id: LOCATION, day_of_week: day, start_time: '09:00:00', end_time: '17:00:00',
  })),
  scheduling_resources: ['1', '2'].map((n) => ({
    id: `cage-${n}`, location_id: LOCATION, cage_number: n, purpose: 'rental', is_active: true,
  })),
  families: [{ id: FAMILY, tenant_id: TENANT, primary_location_id: LOCATION, parent_first_name: 'Dana', parent_last_name: 'Cruz' }],
  kids: [{ id: KID, family_id: FAMILY, first_name: 'Riley', last_name: 'Cruz', points_balance: 0 }],
};

type Overrides = {
  tables?: Record<string, Record<string, unknown>[]>;
  rpc?: (name: string, args: Record<string, unknown>) => { body: unknown; status?: number } | null;
};

/** Signs in a GM and answers every outside request. */
async function simulateBackend(page: Page, overrides: Overrides = {}) {
  const created: Record<string, unknown>[] = [];
  const webBooked: Record<string, unknown>[] = [];
  const updated: Record<string, unknown>[] = [];
  const unhandled: string[] = [];

  const reply = (route: Route, body: unknown, status = 200) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' },
      body: JSON.stringify(body),
    });

  await page.route((url) => url.hostname !== 'localhost', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (process.env.DEBUG_REQ) console.log('REQ', request.method(), url.host, url.pathname, url.search);
    if (request.method() === 'OPTIONS') return reply(route, {});
    if (url.pathname.startsWith('/auth/v1/')) return reply(route, user);

    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const name = url.pathname.split('/').pop() ?? '';
      const custom = overrides.rpc?.(name, request.postDataJSON() ?? {});
      if (custom) return reply(route, custom.body, custom.status);
      if (name === 'staff_free_cages') return reply(route, ['2']);
      if (name === 'update_staff_booking') {
        updated.push(request.postDataJSON());
        return reply(route, { id: BOOKING });
      }
      unhandled.push(`rpc ${name}`);
      return reply(route, []);
    }
    if (url.pathname.startsWith('/rest/v1/')) {
      const table = url.pathname.split('/').pop() ?? '';
      const rows = (overrides.tables ?? {})[table] ?? tables[table] ?? [];
      const single = request.headers().accept?.includes('pgrst.object');
      return reply(route, single ? rows[0] ?? {} : rows);
    }

    if (url.pathname.endsWith('/api/crm/calendars') && request.method() === 'POST') {
      webBooked.push(request.postDataJSON().command);
      return reply(route, { appointment: { id: BOOKING, host: 'Pat Lee' } });
    }
    if (url.pathname.endsWith('/api/crm/calendars')) {
      const date = url.searchParams.get('date');
      if (date) {
        // 16:00Z is 10 AM or 11 AM in Chicago depending on the season.
        return reply(route, { calendar: { slots: [16, 17, 18].map((hour) => ({
          starts_at: `${date}T${hour}:00:00+00:00`, ends_at: `${date}T${hour + 1}:00:00+00:00`,
        })) } });
      }
      return reply(route, { snapshot: { timezone: 'America/Chicago', hosts: [{ id: COACH, name: 'Pat Lee' }], calendars: [{
        id: 'cal-live', slug: 'swing-check', name: 'Swing Check', mode: 'Shared pool', active: true,
        service_id: LESSON, duration: 60, horizon: 14, notice: 0, before: 0, after: 0,
        timezone: 'America/Chicago', hosts: [COACH], cage: '', weekly: allDay, exceptions: [],
      }] } });
    }
    if (url.pathname.endsWith('/api/owner/bookings/create')) {
      created.push(request.postDataJSON());
      return reply(route, { ok: true, booking: { id: BOOKING } });
    }
    if (url.pathname.endsWith('/api/owner/people')) {
      return reply(route, { ok: true, leads: [], members: [{
        id: KID, kid_id: KID, family_id: FAMILY, name: 'Riley Cruz', parent_name: 'Dana Cruz',
        phone: '5125550100', email: 'dana@example.test', membership_status: 'active',
      }] });
    }
    if (url.pathname.includes('/api/')) return reply(route, { error: 'not simulated' }, 404);
    return route.abort();
  });
  await page.routeWebSocket(/supabase\.co/, () => {});
  // The storage key depends on the configured project, so match any of them.
  await page.addInitScript((value) => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function getItem(key: string) {
      return /^sb-.*-auth-token$/.test(key) ? value : read.call(this, key);
    };
  }, JSON.stringify(session));
  return { created, updated, webBooked };
}

test('live data: a web calendar books a new lead through the web route', async ({ page }) => {
  const { created, webBooked } = await simulateBackend(page);

  await page.goto('/');
  await page.getByTestId('quick-book-session').click();
  await page.getByTestId('book-new-lead').click();
  await page.getByTestId('book-calendar-select').click();
  // A new lead has no membership, so only web calendars are offered.
  await expect(page.getByTestId(`book-calendar-option-${LESSON}`)).toHaveCount(0);
  await page.getByTestId('book-calendar-option-cal-live').click();
  await page.getByTestId('book-day-select').click();
  await page.locator('[data-testid^="book-day-option-"]').nth(1).click();
  await page.getByTestId('book-time-select').click();
  await page.locator('[data-testid^="book-slot-"]').first().click();
  await expect(page.getByTestId('book-confirm')).toBeDisabled();
  for (const [field, value] of Object.entries({
    adultName: 'Dana Cruz', athleteName: 'Riley Cruz', age: '11', phone: '5125550100', email: 'dana@example.test',
  })) {
    await page.getByTestId(`book-guest-${field}`).fill(value);
  }
  await page.getByTestId('book-confirm').click();

  await expect(page.getByTestId('booking-confirmation-modal-title')).toHaveText('Booking confirmed');
  await expect(page.getByTestId('success-confirm-edit')).toHaveCount(0);
  expect(webBooked).toHaveLength(1);
  expect(webBooked[0]).toMatchObject({ kind: 'book', slug: 'swing-check', phone: '+15125550100', age: 11 });
  expect(created).toHaveLength(0);
});

test('live data: a member lesson saves, and editing updates in place', async ({ page }) => {
  const { created, updated } = await simulateBackend(page);

  const shotsDir = process.env.BOOK_SESSION_SHOTS_DIR;
  const snap = async (name: string) => {
    if (shotsDir) await page.screenshot({ path: `${shotsDir}/${name}.png` });
  };

  await page.goto('/');
  await page.getByTestId('quick-book-session').click();
  await page.getByTestId('book-contact-search-input').fill('Riley');
  await page.getByTestId(`book-pick-${KID}`).click();

  // The portal wraps calendars in { snapshot }; they must still be listed.
  await page.getByTestId('book-calendar-select').click();
  await expect(page.getByTestId('book-calendar-option-cal-live')).toBeVisible();
  await snap('live-01-calendars');
  await page.getByTestId(`book-calendar-option-${LESSON}`).click();
  await page.getByTestId('book-day-select').click();
  await page.locator('[data-testid^="book-day-option-"]').nth(1).click();
  await page.getByTestId('book-time-select').click();
  await page.locator('[data-testid^="book-slot-"]').first().click();
  await page.getByTestId('book-confirm').click();

  await expect(page.getByTestId('booking-confirmation-modal-title')).toHaveText('Booking confirmed');
  // A lesson must reserve a real coach.
  expect(created).toHaveLength(1);
  expect(created[0]).toMatchObject({ kid_id: KID, session_type_id: LESSON, coach_id: COACH, location_id: LOCATION });

  // Edit into a cage rental: choose from free cages only.
  await page.getByTestId('success-confirm-edit').click();
  await page.getByTestId('book-calendar-select').click();
  await page.getByTestId(`book-calendar-option-${RENTAL}`).click();
  await page.getByTestId('book-day-select').click();
  await page.locator('[data-testid^="book-day-option-"]').nth(2).click();
  await page.getByTestId('book-time-select').click();
  await page.locator('[data-testid^="book-slot-"]').first().click();
  await expect(page.getByTestId('book-cage-select')).toContainText('Cage 2');
  await page.getByTestId('book-cage-select').click();
  await expect(page.getByTestId('book-cage-option-2')).toBeVisible();
  await expect(page.getByTestId('book-cage-option-1')).toHaveCount(0);
  await snap('live-02-free-cage');
  await page.getByTestId('book-cage-option-2').click();
  await page.getByTestId('book-confirm').click();

  await expect(page.getByTestId('booking-confirmation-modal-title')).toHaveText('Booking updated');
  await expect(page.getByTestId('confirm-detail-cage')).toHaveText('Cage 2');
  expect(updated).toHaveLength(1);
  expect(updated[0]).toMatchObject({ p_booking_id: BOOKING, p_session_type_id: RENTAL, p_cage_number: '2' });
  expect(created).toHaveLength(1);
  await snap('live-03-updated');

  // Closing an edit returns to the saved booking.
  await page.getByTestId('success-confirm-edit').click();
  await page.getByTestId('book-member-sheet-close').click();
  await expect(page.getByTestId('booking-confirmation-modal-title')).toHaveText('Booking updated');
});

test('live data: Manage Session lists coaches, assigns one, and shows a refusal', async ({ page }) => {
  const SECOND = '50000000-0000-4000-8000-000000000002';
  const coaches = [
    { id: COACH, first_name: 'Pat', last_name: 'Lee', is_active: true },
    { id: SECOND, first_name: 'Sam', last_name: 'Ortiz', is_active: true },
  ];
  const start = new Date();
  start.setUTCMinutes(0, 0, 0);
  const booking = {
    id: BOOKING, location_id: LOCATION, kid_id: KID, coach_id: COACH, actual_coach_id: null,
    session_type_id: LESSON, scheduled_start: start.toISOString(),
    scheduled_end: new Date(start.getTime() + 3_600_000).toISOString(),
    cage_number: null, status: 'confirmed', attended_at: null,
    kids: { first_name: 'Riley', last_name: 'Cruz' }, coaches: coaches[0],
    session_types: { name: 'Hitting Lesson', type_category: 'private' },
  };
  const calls: Record<string, unknown>[] = [];
  let refuse = false;
  await simulateBackend(page, {
    tables: {
      bookings: [booking],
      coaches,
      coach_locations: coaches.map((coach) => ({ coach_id: coach.id, location_id: LOCATION })),
    },
    rpc: (name, args) => {
      if (name === 'get_staff_checkin_roster') return { body: [] };
      if (name !== 'assign_session_coach') return null;
      calls.push(args);
      if (refuse) return { body: { code: 'P0001', message: 'slot_not_available' }, status: 400 };
      booking.coach_id = String(args.p_coach_id);
      booking.coaches = coaches.find((coach) => coach.id === args.p_coach_id)!;
      return { body: 1 };
    },
  });

  await page.goto('/');
  await page.locator('[data-testid^="session-manage-"]').first().click();
  await expect(page.getByTestId(`assigned-${COACH}`)).toBeVisible();
  await expect(page.getByTestId('edit-hours')).toHaveCount(0);

  await page.getByTestId(`assign-${SECOND}`).click();
  // The session's id changes with its coach; the screen must stay on it.
  await expect(page.getByTestId(`assigned-${SECOND}`)).toBeVisible();
  await expect(page.getByTestId('manage-screen')).not.toContainText('Session not found');
  expect(calls).toEqual([{ p_booking_ids: [BOOKING], p_coach_id: SECOND }]);
  if (process.env.BOOK_SESSION_SHOTS_DIR) {
    await page.screenshot({ path: `${process.env.BOOK_SESSION_SHOTS_DIR}/live-04-coach-assigned.png` });
  }

  refuse = true;
  await page.getByTestId(`assign-${COACH}`).click();
  await expect(page.getByText('That coach already has a booking at this time.').last()).toBeVisible();
  await expect(page.getByTestId(`assigned-${SECOND}`)).toBeVisible();
});

test('live data: Who\'s Here moves an athlete and shows a refusal', async ({ page }) => {
  const OTHER = '70000000-0000-4000-8000-000000000002';
  const OTHER_KID = '40000000-0000-4000-8000-000000000002';
  const start = new Date();
  start.setUTCMinutes(0, 0, 0);
  const at = (hours: number) => new Date(start.getTime() + hours * 3_600_000).toISOString();
  const row = (id: string, kid: string, first: string, from: number) => ({
    id, location_id: LOCATION, kid_id: kid, coach_id: COACH, actual_coach_id: null,
    session_type_id: LESSON, scheduled_start: at(from), scheduled_end: at(from + 1),
    cage_number: null, status: 'confirmed', attended_at: null,
    kids: { first_name: first, last_name: 'Cruz' }, coaches: { first_name: 'Pat', last_name: 'Lee' },
    session_types: { name: 'Hitting Lesson', type_category: 'private' },
  });
  // Both sessions overlap "now" or start within the hour, so neither has ended.
  // Jamie is Riley's sibling in the same session; Casey is in the next one.
  const SIBLING = '70000000-0000-4000-8000-000000000003';
  const SIBLING_KID = '40000000-0000-4000-8000-000000000003';
  const OTHER_FAMILY = '30000000-0000-4000-8000-000000000002';
  const bookings = [row(BOOKING, KID, 'Riley', 0), row(SIBLING, SIBLING_KID, 'Jamie', 0), row(OTHER, OTHER_KID, 'Casey', 0.5)];
  const calls: Record<string, unknown>[] = [];
  let refuse = true;
  await simulateBackend(page, {
    tables: {
      bookings,
      kids: [[KID, FAMILY, 'Riley'], [SIBLING_KID, FAMILY, 'Jamie'], [OTHER_KID, OTHER_FAMILY, 'Casey']]
        .map(([id, family_id, first_name]) => ({ id, family_id, first_name, last_name: 'Cruz' })),
    },
    rpc: (name, args) => {
      if (name === 'get_staff_checkin_roster') return { body: [] };
      if (name !== 'move_staff_booking') return null;
      calls.push(args);
      if (refuse) return { body: { code: 'P0001', message: 'session_full' }, status: 400 };
      const moved = bookings.find((item) => item.id === args.p_booking_id)!;
      Object.assign(moved, { scheduled_start: bookings[2].scheduled_start, scheduled_end: bookings[2].scheduled_end });
      return { body: { id: moved.id } };
    },
  });

  const shotsDir = process.env.BOOK_SESSION_SHOTS_DIR;
  const move = async (name: string) => {
    await page.getByTestId(`roster-${FAMILY}`).filter({ hasText: name }).click();
    await page.getByTestId('move-session').click();
    await page.locator('[data-testid^="move-to-"]').first().click();
  };

  await page.goto('/');
  await page.locator('[data-testid^="session-attendance-"]').first().click();
  await move('Jamie');
  await expect(page.getByText('That session is full.').last()).toBeVisible();
  if (shotsDir) await page.screenshot({ path: `${shotsDir}/live-05-move-refused.png` });

  refuse = false;
  await move('Jamie');
  // Only the sibling that was tapped moves; Riley stays.
  await expect(page.getByTestId('attendance-screen')).toContainText('0 of 1 checked in');
  expect(calls.at(-1)).toEqual({ p_booking_id: SIBLING, p_target_booking_id: OTHER });
  // Moving the last athlete follows them to the destination.
  await move('Riley');
  await expect(page.getByTestId('attendance-screen')).toContainText('0 of 3 checked in');
  // Any booking already in the destination identifies it (Jamie is there now).
  expect(calls.at(-1)).toMatchObject({ p_booking_id: BOOKING });
  expect([OTHER, SIBLING]).toContain(calls.at(-1)?.p_target_booking_id);
  if (shotsDir) await page.screenshot({ path: `${shotsDir}/live-06-moved.png` });
});

test('live data: cancelled bookings leave no session, and Cancel session saves before the card goes', async ({ page }) => {
  const start = new Date();
  start.setUTCMinutes(0, 0, 0);
  const booking = {
    id: BOOKING, location_id: LOCATION, kid_id: KID, coach_id: COACH, actual_coach_id: null,
    session_type_id: LESSON, scheduled_start: start.toISOString(),
    scheduled_end: new Date(start.getTime() + 3_600_000).toISOString(),
    cage_number: null, status: 'confirmed', attended_at: null,
    kids: { first_name: 'Riley', last_name: 'Cruz' }, coaches: { first_name: 'Pat', last_name: 'Lee' },
    session_types: { name: 'Hitting Lesson', type_category: 'private' },
  };
  const ghost = { ...booking, id: '70000000-0000-4000-8000-000000000009', status: 'cancelled',
    session_types: { name: 'Ghost Lesson', type_category: 'private' },
    scheduled_start: new Date(start.getTime() + 7_200_000).toISOString() };
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await simulateBackend(page, {
    tables: { bookings: [booking, ghost] },
    rpc: (name) => {
      if (name === 'get_staff_checkin_roster') return { body: [] };
      if (name !== 'cancel_booking_by_gym') return null;
      booking.status = 'cancelled';
      return { body: { ok: true, credit_restored: true } };
    },
  });
  await page.route('**/rest/v1/rpc/cancel_booking_by_gym', async (route) => { await held; await route.fallback(); });

  await page.goto('/');
  await expect(page.locator('[data-testid^="session-manage-"]')).toHaveCount(1);
  await expect(page.getByText('Ghost Lesson')).toHaveCount(0);
  await page.locator('[data-testid^="session-manage-"]').click();
  await expect(page.getByTestId('refund-toggle')).toHaveCount(0);

  await page.getByTestId('cancel-session').click();
  await page.getByTestId('cancel-session-confirm').click();
  await expect(page.getByTestId('manage-saving')).toContainText('Cancelling');
  await expect(page.getByTestId('cancel-session')).toContainText('Cancelling');
  if (process.env.BOOK_SESSION_SHOTS_DIR) await page.screenshot({ path: `${process.env.BOOK_SESSION_SHOTS_DIR}/manage-cancelling.png` });
  release();

  await expect(page.getByTestId('session-gone')).toContainText('Session cancelled.');
  await expect(page.getByTestId('attendance-feedback')).toContainText('The session credit was returned.');
  if (process.env.BOOK_SESSION_SHOTS_DIR) await page.screenshot({ path: `${process.env.BOOK_SESSION_SHOTS_DIR}/manage-cancelled.png` });
  await page.getByTestId('session-back').click();
  await expect(page.locator('[data-testid^="session-manage-"]')).toHaveCount(0);
});
