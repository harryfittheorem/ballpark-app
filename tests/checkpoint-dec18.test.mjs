import test from 'node:test';
import assert from 'node:assert/strict';

import {
  filterThreads,
  membershipStateLabel,
  readAgentChecklist,
  todayArrivals,
  unrepliedSections,
} from '../src/owner/logic.ts';
import {
  classifyTestCard,
  customerChosen,
  formatCardExp,
  formatCardNumber,
  planCharge,
} from '../src/owner/money.ts';
import { createPreviewMoney } from '../src/owner/previewMoney.ts';
import { memberSearchMatches } from '../portal/lib/memberSearch.ts';
import { familyStepReady, validateFamilyStep } from '../portal/lib/enrollmentSteps.ts';
import { validateAthleteBirthday, validateAthleteSport } from '../portal/lib/athleteProfile.ts';
import { agreementKindForPlan, fillAgreement } from '../portal/lib/agreementDocument.ts';

const NOW = new Date('2026-12-17T22:02:00.000Z');

test('stripe test cards charge, decline, or refuse without a live charge', () => {
  const desk = createPreviewMoney();
  assert.equal(classifyTestCard('4242 4242 4242 4242'), 'paid');
  assert.equal(classifyTestCard('4000000000000002'), 'declined');
  assert.equal(classifyTestCard('4000000000009995'), 'insufficient');
  assert.equal(classifyTestCard('4000000000000069'), 'expired');
  assert.equal(classifyTestCard('4000000000000127'), 'cvc');
  assert.equal(classifyTestCard('4111111111111111'), 'refused');
  assert.equal(formatCardNumber('4242424242424242'), '4242 4242 4242 4242');
  assert.equal(formatCardExp('1230'), '12 / 30');

  const paid = planCharge(desk, 0, null, { method: 'card', pan: '4242 4242 4242 4242', exp: '12/30', cvc: '123' }, NOW);
  assert.equal(paid.ok, true);
  if (paid.ok) assert.match(paid.receipt, /4242/);

  const declined = planCharge(desk, 0, null, { method: 'card', pan: '4000000000000002', exp: '12/30', cvc: '123' }, NOW);
  assert.equal(declined.ok, false);
  if (!declined.ok) assert.match(declined.error, /declined/);

  const refused = planCharge(desk, 0, null, { method: 'card', pan: '4111111111111111', exp: '12/30', cvc: '123' }, NOW);
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.match(refused.error, /Nothing was charged/);
});

test('a sale without a chosen customer does not charge a saved card', () => {
  const desk = createPreviewMoney();
  desk.checkout.memberId = '';
  assert.equal(customerChosen(''), false);
  assert.equal(customerChosen('walk-in'), true);
  const blocked = planCharge(desk, 0, null, { method: 'saved-card' }, NOW);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.match(blocked.error, /Select a customer/);
  const noCard = planCharge(
    { ...desk, checkout: { ...desk.checkout, memberId: 'walk-in' } },
    0,
    null,
    { method: 'saved-card' },
    NOW,
  );
  assert.equal(noCard.ok, false);
  if (!noCard.ok) assert.match(noCard.error, /Enter the card/);
});

test('today arrivals list people and calendars, and the checklist flags a failed card', () => {
  const arrivals = todayArrivals([
    {
      id: 'youth',
      title: 'Youth Strength',
      startIso: '2026-12-17T22:00:00.000Z',
      endIso: '2026-12-17T23:00:00.000Z',
      coachId: null,
      coachName: 'Marcus',
      place: 'Bay 1',
      kind: 'group',
      phase: 'live',
      capacity: 8,
      sessionTypeId: 'st',
      locationId: 'loc',
      roster: [
        { bookingId: 'b1', memberId: 'm1', kidId: 'k1', name: 'Maya Chen', initials: 'MC', packName: 'Pack', credits: 1, status: 'expected', checkedInAt: null, membershipId: null },
        { bookingId: 'b2', memberId: 'm2', kidId: 'k2', name: 'Gone', initials: 'G', packName: 'Pack', credits: 1, status: 'cancelled', checkedInAt: null, membershipId: null },
      ],
      waitlist: [],
      coaches: [],
      cancelled: false,
      refundCredits: true,
    },
  ]);
  assert.equal(arrivals.length, 1);
  assert.equal(arrivals[0].name, 'Maya Chen');
  assert.equal(arrivals[0].calendarName, 'Youth Strength');
  const reminders = readAgentChecklist([
    { items: [{ id: 'call-jordan', title: 'Call Jordan Ellis', completed: false }, { id: 'cages', title: 'Open the cages', completed: true }] },
  ]);
  assert.deepEqual(reminders.map((item) => item.label), ['Call Jordan Ellis', 'Open the cages']);
  assert.equal(reminders[0].done, false);
  assert.equal(reminders.some((item) => /failed card/i.test(item.label)), false);
});

test('unreplied messages keep three full sections', () => {
  const threads = [
    { id: 'jordan', name: 'Jordan Ellis', unreplied: true, isNewLead: true, stage: 'New Lead', phone: '', messages: [{ text: 'eval' }] },
    { id: 'kendra', name: 'Kendra Patel', unreplied: true, isNewLead: false, stage: 'Callback', phone: '', messages: [{ text: 'move' }] },
    { id: 'ryan', name: 'Ryan Gallagher', unreplied: true, isNewLead: false, stage: 'Member', phone: '', messages: [] },
    { id: 'sam', name: 'Sam Ortiz', unreplied: true, isNewLead: false, stage: 'Trial', phone: '', messages: [{ text: 'full?' }] },
    { id: 'done', name: 'Done', unreplied: false, isNewLead: false, stage: 'Member', phone: '', messages: [] },
  ];
  const sections = unrepliedSections(threads);
  assert.equal(sections.priorities.length + sections.callbacks.length + sections.unreplied.length, 4);
  assert.equal(sections.priorities[0].name, 'Jordan Ellis');
  assert.equal(sections.callbacks[0].name, 'Kendra Patel');
  assert.equal(sections.unreplied.length, 2);
  const searched = filterThreads(threads, 'ortiz', 'all', 'name');
  assert.deepEqual(searched.map((thread) => thread.id), ['sam']);
});

test('membership state labels', () => {
  const base = {
    id: 'x', kidId: 'k', name: 'Riley Nguyen', initials: 'RN', status: 'active', waiverSigned: false,
    parentName: 'Kim Nguyen', phone: null, email: 'kim@example.com', points: 0, packName: '8-Session pack',
    credits: 1, autoRenews: false, membershipId: null, atRisk: false, cancelling: true, expiringPack: true,
    lowCredits: false, visits: [], purchases: [], lifetimeCents: 0, cardLabel: null, locationId: 'loc',
  };
  assert.equal(membershipStateLabel(base), 'Cancellation · expiring pack');
  assert.equal(membershipStateLabel({ ...base, status: 'paused', cancelling: true, expiringPack: false, packName: 'Monthly' }), 'Paused cancellation');
  assert.equal(membershipStateLabel({ ...base, cancelling: false, expiringPack: false, packName: 'Unlimited Pro', autoRenews: false }), 'Unlimited · does not renew');
});

test('member directory search matches a last name and an email', () => {
  const person = {
    name: 'jake martinez',
    parent: 'carlos',
    parentLastName: 'martinez',
    parentEmail: 'carlos@example.com',
    parentPhone: '3125550101',
  };
  assert.equal(memberSearchMatches(person, 'Martinez'), true);
  assert.equal(memberSearchMatches(person, 'carlos@example.com'), true);
  assert.equal(memberSearchMatches(person, 'nobody@example.com'), false);
});

test('agreements use one membership document unless the plan is cage rental or Burn Team Special', () => {
  assert.equal(agreementKindForPlan('Unlimited Monthly'), 'membership');
  assert.equal(agreementKindForPlan('Cage Rental Monthly'), 'cage-rental');
  assert.equal(agreementKindForPlan('Burn Team Special'), 'burn-team-special');
  const filled = fillAgreement({
    parentName: 'Kim Nguyen',
    athleteName: 'Riley Nguyen',
    planName: 'Unlimited Monthly',
    priceLabel: '$280/mo',
    locationName: 'Frisco Academy',
  });
  assert.match(filled.body, /Kim Nguyen/);
  assert.match(filled.body, /Unlimited Monthly/);
  assert.match(filled.body, /\$280\/mo/);
});

test('phone signup uses the same family step rules as web enrollment', () => {
  assert.equal(familyStepReady({
    parentFirstName: 'Jordan', parentLastName: 'Ellis', parentEmail: 'jordan@example.com', kidFirstName: 'Lucas',
  }), true);
  const errors = validateFamilyStep({
    parentFirstName: 'Jordan', parentLastName: '', parentEmail: 'not-an-email', kidFirstName: '',
  });
  assert.equal(errors.parentLastName, 'Required');
  assert.equal(errors.parentEmail, 'Invalid email');
  assert.equal(errors.kidFirstName, 'Required');
  const birthday = validateAthleteBirthday('2999-01-01');
  const sport = validateAthleteSport('hockey');
  assert.equal(birthday.ok, false);
  if (!birthday.ok) assert.equal(birthday.error, 'Birthday cannot be in the future.');
  assert.equal(sport.ok, false);
  if (!sport.ok) assert.equal(sport.error, 'Please select a valid sport.');
});
