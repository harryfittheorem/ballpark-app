import { expect, test } from '@playwright/test';

import { createOwnerState, LIAM_CHECKED_IN, PREVIEW_NOW } from '../../src/owner/fixtures';
import { isUndoAvailable, memberMatches, selectRootFlow, sessionPhase } from '../../src/owner/logic';
import { ownerReducer } from '../../src/owner/reducer';

const OWNER = '/?qa=owner';

test.describe('unit', () => {
  test('role switch keeps members and coaches out of the owner shell', () => {
    expect(selectRootFlow('owner')).toBe('owner');
    expect(selectRootFlow('admin')).toBe('owner');
    expect(selectRootFlow('coach')).toBe('coach');
    expect(selectRootFlow('super_admin')).toBe('coach');
    expect(selectRootFlow('parent')).toBe('member');
    expect(selectRootFlow(null)).toBe('member');
  });

  test('check-in undo is only available for five minutes', () => {
    const now = new Date(PREVIEW_NOW).getTime();
    expect(isUndoAvailable(LIAM_CHECKED_IN, now, 'here')).toBe(true);
    expect(isUndoAvailable(LIAM_CHECKED_IN, now, 'expected')).toBe(false);
    expect(isUndoAvailable(new Date(now - 6 * 60 * 1000).toISOString(), now, 'here')).toBe(false);
  });

  test('session phase and follow-up filters', () => {
    const now = new Date(PREVIEW_NOW).getTime();
    expect(sessionPhase('2026-12-17T22:00:00.000Z', '2026-12-17T23:00:00.000Z', now, true)).toBe('live');
    expect(sessionPhase('2026-12-17T23:15:00.000Z', '2026-12-17T23:45:00.000Z', now, true)).toBe('upcoming');
    expect(sessionPhase('2026-12-17T20:00:00.000Z', '2026-12-17T21:00:00.000Z', now, true)).toBe('needs-outcome');
    const maya = createOwnerState().members.find((member) => member.id === 'maya');
    const carlos = createOwnerState().members.find((member) => member.id === 'carlos');
    const riley = createOwnerState().members.find((member) => member.id === 'riley');
    expect(maya && memberMatches(maya, 'chen', null)).toBe(true);
    expect(maya && memberMatches(maya, 'chen', 'low-credits')).toBe(true);
    expect(maya && memberMatches(maya, '', 'expiring-packs')).toBe(true);
    expect(carlos && memberMatches(carlos, '', 'at-risk')).toBe(true);
    expect(riley && memberMatches(riley, '', 'cancellations')).toBe(true);
    expect(maya && memberMatches(maya, '', 'cancellations')).toBe(false);
  });

  test('reducer checks in, promotes, saves credits, and settles a failed send', () => {
    const start = createOwnerState();
    const checked = ownerReducer(start, { type: 'check-in', bookingId: 'book-maya', at: PREVIEW_NOW });
    const maya = checked.todayByLocation[checked.locationId].sessions[0].roster.find((row) => row.memberId === 'maya');
    expect(maya?.status).toBe('here');
    const undone = ownerReducer(checked, { type: 'undo-check-in', bookingId: 'book-maya', nowMs: new Date(PREVIEW_NOW).getTime() });
    expect(undone.todayByLocation[undone.locationId].sessions[0].roster.find((row) => row.memberId === 'maya')?.status).toBe('expected');
    const promoted = ownerReducer(start, { type: 'promote', waitlistId: 'wait-noah' });
    const youth = promoted.todayByLocation[promoted.locationId].sessions.find((session) => session.id === 'youth-4pm');
    expect(youth?.waitlist.some((row) => row.id === 'wait-noah')).toBe(false);
    expect(youth?.roster.some((row) => row.memberId === 'noah')).toBe(true);
    const saved = ownerReducer(start, { type: 'save-credits', memberId: 'maya', credits: 2 });
    expect(saved.members.find((member) => member.id === 'maya')?.credits).toBe(2);
    const sent = ownerReducer(start, { type: 'send-message', threadId: 'jordan', messageId: 'local', text: 'See you Saturday', atLabel: 'now' });
    const failed = ownerReducer(sent, { type: 'fail-message', threadId: 'jordan', messageId: 'local' });
    expect(failed.threads.find((thread) => thread.id === 'jordan')?.messages.at(-1)?.failed).toBe(true);
    const settled = ownerReducer(failed, { type: 'settle-message', threadId: 'jordan', messageId: 'local' });
    expect(settled.threads.find((thread) => thread.id === 'jordan')?.messages.at(-1)?.failed).toBe(false);
  });
});

test.describe('member isolation', () => {
  test('signed-out member flow does not mount the owner tabs', async ({ page }) => {
    await page.goto('/?qa=member');
    await expect(page.getByText('Create your account')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Already have an account? Sign in' })).toBeVisible();
    await expect(page.getByTestId('tab-today')).toHaveCount(0);
    await expect(page.getByText('Needs attention')).toHaveCount(0);
    await page.getByRole('button', { name: 'Already have an account? Sign in' }).click();
    await expect(page.getByText('Welcome back')).toBeVisible();
    await expect(page.getByTestId('tab-messages')).toHaveCount(0);
  });
});

test.describe('today', () => {
  test('location, attention, checklist, schedule, and cache hydration', async ({ page }) => {
    await page.goto(OWNER);
    await expect(page.getByTestId('today-hydration')).toHaveAttribute('aria-label', 'fresh');
    await expect(page.getByText('Good morning')).toBeVisible();
    await expect(page.getByTestId('tab-today')).toBeVisible();
    await expect(page.getByTestId('tab-messages')).toBeVisible();
    await expect(page.getByTestId('tab-people')).toBeVisible();
    await expect(page.getByTestId('tab-money')).toBeVisible();

    await expect(page.getByText('Needs attention')).toHaveCount(0);
    await page.getByTestId('location-switcher').click();
    await page.getByTestId('location-option-loc-north').click();
    await expect(page.getByText('North Hitting')).toBeVisible();
    await page.getByTestId('location-switcher').click();
    await page.getByTestId('location-option-loc-south').click();
    await expect(page.getByTestId('session-youth-4pm')).toBeVisible();

    await expect(page.getByTestId('checklist-sheet')).toBeVisible();
    await expect(page.getByTestId('checklist-item-c2')).toContainText('Call Jordan Ellis');
    await expect(page.getByTestId('checklist-item-c2')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText('Failed card')).toHaveCount(0);
    await page.getByTestId('checklist-item-c4').click();
    await expect(page.getByText('4 of 5 done').first()).toBeVisible();

    await expect(page.getByTestId('quick-assign-drill')).toBeVisible();
    await expect(page.getByTestId('quick-scan-qr')).toBeVisible();
    await expect(page.getByTestId('stat-unread')).toBeVisible();
    await expect(page.getByTestId('quick-actions')).toBeVisible();

    await page.getByTestId('session-attendance-youth-4pm').click();
    await expect(page.getByText("Who's Here")).toBeVisible();
    await page.getByTestId('header-back').click();
    await page.getByTestId('session-manage-youth-4pm').click();
    await expect(page.getByText('Manage Session')).toBeVisible();

    await page.goto(`${OWNER}&holdFresh=1`);
    await expect(page.getByTestId('today-hydration')).toHaveAttribute('aria-label', 'cache');
    await expect(page.getByTestId('session-youth-4pm')).toBeVisible();
    await page.evaluate(() => {
      const bridge = (window as unknown as { __ownerQa?: { releaseFresh: () => void } }).__ownerQa;
      bridge?.releaseFresh();
    });
    await expect(page.getByTestId('today-hydration')).toHaveAttribute('aria-label', 'fresh');
  });
});

test.describe("who's here", () => {
  test('optimistic check-in, undo, promote, and member actions', async ({ page }) => {
    await page.goto(`${OWNER}&shot=attendance`);
    await expect(page.getByTestId('undo-liam')).toBeVisible();
    await page.getByTestId('undo-liam').click();
    await expect(page.getByTestId('checkin-liam')).toBeVisible();
    await page.getByTestId('checkin-maya').click();
    await expect(page.getByTestId('undo-maya')).toBeVisible();
    await page.getByTestId('undo-maya').click();

    await page.getByTestId('roster-maya').click();
    await expect(page.getByTestId('member-sheet')).toBeVisible();
    await page.getByTestId('credit-plus').click();
    await expect(page.getByTestId('credit-value')).toHaveText('2');
    await expect(page.getByTestId('save-credit')).toHaveText('Save +1 Credit');
    await page.getByTestId('save-credit').click();

    await page.getByTestId('move-session').click();
    await page.getByTestId('move-to-private-515').click();
    await expect(page.getByTestId('roster-maya')).toHaveCount(0);

    // Checked-in athletes no longer offer No-show or Cancel.
    await page.getByTestId('roster-chloe').click();
    await expect(page.getByTestId('member-sheet')).toBeVisible();
    await expect(page.getByTestId('mark-noshow')).toHaveCount(0);
    await expect(page.getByTestId('cancel-spot')).toHaveCount(0);
    await page.getByTestId('member-sheet').getByRole('button', { name: /close/i }).first().click();

    await page.getByTestId('roster-liam').click();
    await page.getByTestId('mark-noshow').click();
    await expect(page.getByText('No-show').first()).toBeVisible();

    await page.getByTestId('promote-wait-noah').click();
    await expect(page.getByTestId('roster-noah')).toBeVisible();

    await page.getByTestId('roster-noah').click();
    await page.getByTestId('cancel-spot').click();
    await page.getByTestId('cancel-confirm').click();
    await expect(page.getByTestId('attendance-feedback')).toContainText('cancelled');
    await expect(page.getByTestId('roster-noah')).toHaveCount(0);
  });
});

test.describe('manage session', () => {
  test('assigns a coach and previews credit refund before cancelling', async ({ page }) => {
    await page.goto(`${OWNER}&shot=manage`);
    await expect(page.getByTestId('assigned-marcus')).toBeVisible();
    await page.getByTestId('assign-elena').click();
    await expect(page.getByTestId('assigned-elena')).toBeVisible();
    await expect(page.getByTestId('assign-marcus')).toBeVisible();
    await expect(page.getByTestId('cancel-session')).toHaveText('Cancel Session & Auto-Refund Credits');
    await page.getByTestId('refund-toggle').click();
    await expect(page.getByTestId('cancel-session')).toHaveText('Cancel Session');
    await page.getByTestId('refund-toggle').click();
    await expect(page.getByTestId('cancel-preview')).toContainText('automatically returns session credits');
    await page.getByTestId('cancel-session').click();
    await page.getByTestId('cancel-session-confirm').click();
    await expect(page.getByTestId('session-cancelled')).toContainText('credits returned');
    await page.getByTestId('edit-hours').click();
    await expect(page.getByTestId('hours-sheet')).toBeVisible();
  });
});

test.describe('people', () => {
  test('search, filters, profile, and the bottom actions', async ({ page }) => {
    await page.goto(`${OWNER}&shot=people`);
    await expect(page.getByTestId('people-idle')).toBeVisible();
    await expect(page.getByTestId('person-maya')).toHaveCount(0);
    await page.getByTestId('people-add').click();
    await page.getByTestId('lead-name').fill('Pat Lee');
    await page.getByTestId('lead-phone').fill('5125550199');
    await page.getByTestId('lead-email').fill('pat.lee@example.com');
    await page.getByTestId('lead-save').click();
    await expect(page.getByTestId('add-person-sheet')).toHaveCount(0);
    await page.getByTestId('people-search').fill('Pat Lee');
    await expect(page.getByText('Pat Lee', { exact: true })).toBeVisible();
    await page.getByTestId('people-search').fill('');
    await page.getByTestId('people-search').fill('Maya');
    await expect(page.getByTestId('person-maya')).toBeVisible();
    await expect(page.getByTestId('person-carlos')).toHaveCount(0);
    await page.getByTestId('people-search').fill('Chen');
    await expect(page.getByTestId('person-maya')).toBeVisible();
    await expect(page.getByTestId('person-leo')).toBeVisible();
    await page.getByTestId('people-search').fill('David Chen');
    await expect(page.getByTestId('person-lead:david-chen')).toHaveCount(0);
    await page.getByTestId('people-search').fill('Jordan');
    await expect(page.getByTestId('person-lead:jordan')).toBeVisible();
    await page.getByTestId('person-lead:jordan').click();
    await expect(page.getByTestId('profile-screen')).toBeVisible();
    await expect(page.getByTestId('profile-missing')).toHaveCount(0);
    await page.getByTestId('header-back').click();
    await page.getByTestId('people-search').fill('');
    await expect(page.getByTestId('people-idle')).toBeVisible();
    await page.getByTestId('people-search').fill('Riley');
    await expect(page.getByTestId('person-state-riley')).toHaveText('Cancellation · expiring pack');
    await page.getByTestId('people-search').fill('Chloe');
    await expect(page.getByTestId('person-state-chloe')).toHaveText('Unlimited · does not renew');
    await page.getByTestId('people-search').fill('Carlos');
    await expect(page.getByTestId('person-state-carlos')).toHaveText('Paused cancellation');
    await page.getByTestId('people-search').fill('chen@example.com');
    await expect(page.getByTestId('person-maya')).toBeVisible();
    await page.getByTestId('people-search').fill('Nguyen');
    await expect(page.getByTestId('person-riley')).toBeVisible();
    await page.getByTestId('people-search').fill('');
    await page.getByTestId('people-add').click();
    await expect(page.getByTestId('add-person-sheet')).toBeVisible();
    await page.getByTestId('add-person-sheet-close').click();
    await expect(page.getByTestId('add-person-sheet')).toHaveCount(0);
    await page.getByTestId('chip-at-risk').click();
    await expect(page.getByTestId('person-carlos')).toBeVisible();
    await expect(page.getByTestId('person-maya')).toHaveCount(0);
    await page.getByTestId('chip-at-risk').click();
    await page.getByTestId('chip-cancellations').click();
    await expect(page.getByTestId('person-riley')).toBeVisible();
    await page.getByTestId('chip-cancellations').click();
    await page.getByTestId('chip-expiring-packs').click();
    await expect(page.getByTestId('person-maya')).toBeVisible();
    await page.getByTestId('chip-expiring-packs').click();
    await page.getByTestId('chip-low-credits').click();
    await page.getByTestId('person-maya').click();

    await expect(page.getByTestId('waiver-badge')).toHaveText('Waiver Signed ✓');
    await expect(page.getByTestId('points')).toHaveText('★ 450 pts');
    await expect(page.getByTestId('profile-credits')).toHaveText('1 credit left');
    await expect(page.getByTestId('profile-timeline')).toBeVisible();
    await expect(page.getByTestId('activity-visit-v1')).toBeVisible();
    await expect(page.getByTestId('payment-p1')).toBeVisible();
    await page.getByTestId('profile-credit-plus').click();
    await page.getByTestId('profile-save-credit').click();
    await expect(page.getByTestId('profile-credits')).toHaveText('2 credits left');
    // Pause opens a form; a reason is required before anything changes.
    await page.getByTestId('profile-pause').click();
    await expect(page.getByTestId('pause-membership-sheet')).toBeVisible();
    await page.getByTestId('pause-reason-travel').click();
    await page.getByTestId('pause-membership-submit').click();
    await expect(page.getByTestId('pause-membership-sheet')).toBeHidden();
    await expect(page.getByText('Paused', { exact: true }).first()).toBeVisible();
    await page.getByTestId('action-call').click();
    await expect(page.getByTestId('call-sheet')).toBeVisible();
    await expect(page.getByTestId('link-intent')).toHaveAttribute('aria-label', 'in-app-call');
    await page.getByTestId('call-start').click();
    await expect(page.getByTestId('call-status')).toContainText('No customer was called');
    await page.getByTestId('call-done').click();
    await expect(page.getByTestId('call-recap-summary')).toBeVisible();
    await expect(page.getByTestId('call-recap-followup')).toBeVisible();
    await page.getByTestId('call-close').click();
    await expect(page.getByTestId('profile-timeline')).toContainText('Call recap');
    await page.getByTestId('action-text').click();
    await expect(page.getByTestId('messages-screen')).toBeVisible();
    await page.goto(`${OWNER}&shot=profile`);
    await expect(page.getByTestId('profile-screen')).toBeVisible();
    await page.getByTestId('action-book').click();
    await expect(page.getByTestId('book-member-sheet')).toBeVisible();
    await page.getByTestId('book-calendar-select').click();
    await page.getByTestId('book-calendar-option-cal-youth-strength').click();
    await page.getByTestId('book-day-select').click();
    await page.locator('[data-testid^="book-day-option-"]').first().click();
    await page.getByTestId('book-time-select').click();
    await page.locator('[data-testid^="book-slot-"]').first().click();
    await expect(page.getByTestId('book-confirm')).toBeVisible();
    await page.getByTestId('book-confirm').click();
    await expect(page.getByTestId('booking-confirmation-modal')).toBeVisible();
    await page.getByTestId('success-confirm-done').click();
    await page.getByTestId('action-sell').click();
    await expect(page.getByTestId('take-payment-screen')).toBeVisible();
    await expect(page.getByTestId('checkout-member')).toContainText('Maya Chen');
  });
});

test.describe('messages', () => {
  test('lead banner, switcher, quick chips, optimistic send, and retry', async ({ page }) => {
    await page.goto(`${OWNER}&shot=messages`);
    await expect(page.getByTestId('lead-banner')).toBeVisible();
    await page.getByTestId('lead-open').click();
    await expect(page.getByTestId('stage-pill')).toHaveText('New Lead');
    await expect(page.getByTestId('mode-unreplied')).toContainText('Unreplied (4)');
    await expect(page.getByTestId('unreplied-priorities')).toContainText('Jordan Ellis');
    await expect(page.getByTestId('unreplied-callbacks')).toContainText('Kendra Patel');
    await expect(page.getByTestId('unreplied-rest')).toContainText('Ryan Gallagher');
    await expect(page.getByTestId('unreplied-rest')).toContainText('Sam Ortiz');
    await page.getByTestId('suggest-reply').click();
    await expect(page.getByTestId('message-input')).not.toHaveValue('');
    await expect(page.getByTestId('suggest-reply-note')).toContainText('until you press Send');
    await page.getByTestId('chip-eval').click();
    await expect(page.getByTestId('message-input')).toHaveValue(/Saturday hitting eval/);
    await page.getByTestId('chip-book').click();
    await expect(page.getByTestId('message-input')).toHaveValue(/book that session/);
    await page.getByTestId('chip-review').click();
    await page.getByTestId('message-send').click();
    await expect(page.getByText('a Google review helps other families find us.')).toBeVisible();

    await page.evaluate(() => {
      (window as unknown as { __ownerQa?: { failNextSend: () => void } }).__ownerQa?.failNextSend();
    });
    await page.getByTestId('message-input').fill('See you Saturday');
    await page.getByTestId('message-send').click();
    await expect(page.getByTestId('thread-card').getByText('Couldn’t send')).toBeVisible();
    const retry = page.locator('[data-testid^="retry-"]');
    await retry.click();
    await expect(page.getByTestId('thread-card').getByText('Couldn’t send')).toHaveCount(0);
    await expect(page.getByText('See you Saturday')).toBeVisible();

    await page.getByTestId('messages-search').fill('kendra');
    await expect(page.getByTestId('messages-search-results')).toContainText('Kendra Patel');
    await expect(page.getByTestId('messages-search-results')).not.toContainText('Ryan Gallagher');
    await page.getByTestId('messages-search').fill('zzzz');
    await expect(page.getByTestId('messages-search-empty')).toBeVisible();
    await page.getByTestId('messages-search-clear').click();
    await page.getByTestId('mode-unreplied').click();
    await expect(page.getByTestId('next-sam')).toBeVisible();
    await page.getByTestId('call-sam').click();
    await expect(page.getByTestId('call-sheet')).toBeVisible();
    await expect(page.getByTestId('messages-call-intent')).toHaveAttribute('aria-label', 'in-app-call');
    await page.getByTestId('call-sheet-close').click();
    await expect(page.getByTestId('reviews-card')).toHaveCount(0);
    await expect(page.getByText('Google reviews')).toHaveCount(0);

    await page.getByTestId('mode-all').click();
    await expect(page.getByTestId('thread-card')).toBeVisible();
    await page.getByTestId('mode-announce').click();
    await page.getByTestId('announce-body').fill('Cages open at 9.');
    await page.getByTestId('announce-send').click();
    await expect(page.getByText('Cages open at 9.')).toBeVisible();
    await expect(page.getByTestId('next-kendra')).toHaveCount(0);
  });
});

test.describe('screenshots', () => {
  const shots: { file: string; shot: string }[] = [
    { file: '01-today', shot: 'today' },
    { file: '02-whos-here', shot: 'attendance-sheet' },
    { file: '03-manage-session', shot: 'manage' },
    { file: '04-people-profile', shot: 'profile' },
    { file: '05-messages', shot: 'messages' },
  ];

  for (const [label, width, height] of [['390x844', 390, 844], ['tablet', 820, 1180]] as const) {
    for (const item of shots) {
      test(`${label} ${item.file}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.goto(`${OWNER}&shot=${item.shot}`);
        await page.getByTestId(item.shot === 'today' ? 'today-screen' : item.shot.startsWith('attendance') ? 'attendance-screen' : item.shot === 'manage' ? 'manage-screen' : item.shot === 'profile' ? 'profile-screen' : 'messages-screen').waitFor();
        if (item.shot === 'attendance-sheet') {
          await page.getByTestId('member-sheet').waitFor();
        }
        await page.screenshot({
          path: `/opt/cursor/artifacts/phase1-qa/${label}-${item.file}.png`,
          fullPage: false,
        });
      });
    }
  }
});
