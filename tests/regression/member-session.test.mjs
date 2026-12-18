import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CANCEL_LEAD_MS, pickSessionType, slotsFromAvailability } from './member-session.mjs';

const TYPES = [
  { id: 'private', name: 'Private Lesson — 30 min', type_category: 'private', duration_minutes: 30 },
  { id: 'group', name: 'Group Class', type_category: 'group', duration_minutes: 60 },
  { id: 'cage', name: 'Cage Rental', type_category: 'cage', duration_minutes: 60 },
];

test('booking uses a private lesson and does not fall through to a cage when cages are off', () => {
  assert.equal(pickSessionType(TYPES, 'booking', false).id, 'private');
  assert.equal(pickSessionType(TYPES.filter((row) => row.id !== 'private'), 'booking', false), null);
  assert.equal(pickSessionType(TYPES.filter((row) => row.id !== 'private'), 'booking', true).id, 'cage');
});

test('waitlist uses a group session and never a private lesson or a cage', () => {
  assert.equal(pickSessionType(TYPES, 'waitlist', true).id, 'group');
  assert.equal(pickSessionType(TYPES.filter((row) => row.id !== 'group'), 'waitlist', true), null);
});

test('open slots come from coach availability and stay outside the cancel window', () => {
  const now = new Date('2026-12-17T04:00:00.000Z');
  const slots = slotsFromAvailability({
    now,
    timezone: 'UTC',
    durationMinutes: 30,
    availability: [{
      coach_id: '65b911c9-0000-0000-0000-000000000001',
      day_of_week: 5,
      start_time: '09:00:00',
      end_time: '10:00:00',
      effective_from: null,
      effective_until: null,
    }],
    bookings: [{
      coach_id: '65b911c9-0000-0000-0000-000000000001',
      status: 'confirmed',
      scheduled_start: '2026-12-18T09:00:00.000Z',
      scheduled_end: '2026-12-18T09:30:00.000Z',
    }],
  });
  assert.ok(slots.length >= 1);
  for (const slot of slots) {
    assert.ok(new Date(slot.start).getTime() >= now.getTime() + CANCEL_LEAD_MS);
    assert.equal(slot.coachId, '65b911c9-0000-0000-0000-000000000001');
  }
  assert.equal(slots.some((slot) => slot.start.startsWith('2026-12-17T09:')), false);
  assert.equal(slots.some((slot) => slot.start.startsWith('2026-12-18T09:00')), false);
  assert.equal(slots.some((slot) => slot.start.startsWith('2026-12-18T09:30')), true);
});
