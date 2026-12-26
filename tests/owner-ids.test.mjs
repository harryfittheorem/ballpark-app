import assert from 'node:assert/strict';
import test from 'node:test';

import { locationDayBounds, locationDayKey } from '../src/owner/dayBounds.ts';
import { countLabel } from '../src/owner/format.ts';
import { isUuid, uuidList } from '../src/owner/ids.ts';
import { blankSignup, validateSignup } from '../src/owner/money.ts';

test('uuid helpers reject null-like values', () => {
  assert.equal(isUuid(null), false);
  assert.equal(isUuid('null'), false);
  assert.equal(isUuid(''), false);
  assert.equal(isUuid('loc-south'), false);
  assert.equal(isUuid('2c1a0d6e-4b8f-4a21-9c3d-7e5f1a2b3c4d'), true);
  assert.deepEqual(uuidList([null, 'null', '', '2c1a0d6e-4b8f-4a21-9c3d-7e5f1a2b3c4d']), ['2c1a0d6e-4b8f-4a21-9c3d-7e5f1a2b3c4d']);
});

test('count labels use the singular form for one', () => {
  assert.equal(countLabel(1, 'session', 'sessions'), '1 session');
  assert.equal(countLabel(2, 'session', 'sessions'), '2 sessions');
  assert.equal(countLabel(1, 'person', 'people'), '1 person');
});

test('location day bounds stay on the gym calendar, not UTC midnight', () => {
  const eveningUtc = new Date('2026-12-20T01:30:00.000Z');
  assert.equal(locationDayKey(eveningUtc, 'America/Chicago'), '2026-12-19');
  const bounds = locationDayBounds('America/Chicago', eveningUtc);
  assert.equal(bounds.day, '2026-12-19');
  assert.equal(bounds.start.toISOString(), '2026-12-19T06:00:00.000Z');
  assert.equal(bounds.end.toISOString(), '2026-12-20T06:00:00.000Z');
});

test('signup requires first and last name fields', () => {
  const form = { ...blankSignup('plan'), phone: '5125550100', email: 'pat@example.com', waiver: 'text' };
  assert.equal(validateSignup(form).ok, false);
  assert.equal(validateSignup({ ...form, firstName: 'Pat', lastName: 'Lee', athleteFirstName: 'Sam' }).ok, true);
});
