const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');

function loadSrc(file, requireMap = {}) {
  const filename = path.join(repo, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => {
      if (requireMap[id]) return requireMap[id];
      if (id.startsWith('./') || id.startsWith('../')) {
        const resolved = path.join(path.dirname(filename), id);
        const withTs = resolved.endsWith('.ts') ? resolved : `${resolved}.ts`;
        return loadSrc(path.relative(repo, withTs), requireMap);
      }
      throw new Error(`unexpected import ${id} from ${file}`);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

function makeOwnerState(signupOverrides = {}) {
  const money = loadSrc('src/owner/money.ts');
  return {
    locations: [{ id: 'loc-1', name: 'Clearwater', timezone: 'America/New_York' }],
    locationId: 'loc-1',
    coachFilterId: null,
    todayByLocation: {},
    members: [],
    threads: [],
    announcements: [],
    callRecaps: [],
    nowIso: null,
    money: {
      gapNote: null,
      source: 'preview',
      weekLabel: 'This week',
      pointsPerDollar: 100,
      books: [],
      catalog: [
        { id: 'plan-unlimited', category: 'membership', name: 'Youth Unlimited', detail: 'Monthly', priceCents: 19900 },
      ],
      taxRateBps: 0,
      billing: { taxRateBps: 0, stripeConnected: true, stripeOnboardingStatus: 'connected', stripePayoutInterval: 'daily' },
      promos: [],
      pipeline: [],
      pipelineNote: null,
      tasks: [],
      reviews: { average: null, readyCount: 0, unrepliedCount: 0, connected: false, requestsSent: false, replied: false },
      checkout: {
        ...money.blankCheckout('walk-in', 'plan-unlimited'),
        splitOn: true,
        splitFirst: 'cash',
        splitSecond: 'link',
        splitFirstCents: 9950,
      },
      drafts: [],
      signup: {
        ...money.blankSignup('plan-unlimited'),
        ...signupOverrides,
      },
      waiverId: 'waiver-1',
    },
  };
}

test('computeSheetKeyboardLayout lifts bottom sheets above keyboard and caps height to remaining viewport', () => {
  const { computeSheetKeyboardLayout } = loadSrc('src/utils/sheetKeyboard.ts');

  const closed = computeSheetKeyboardLayout({
    windowHeight: 844,
    insetTop: 47,
    insetBottom: 34,
    keyboardHeight: 0,
  });
  assert.equal(closed.keyboardOpen, false);
  assert.equal(closed.backdropPaddingBottom, 0);
  assert.equal(closed.sheetPaddingBottom, 62);
  assert.equal(closed.sheetMaxHeight, 785);
  assert.equal(closed.scrollMaxHeight, 640);

  const open = computeSheetKeyboardLayout({
    windowHeight: 844,
    insetTop: 47,
    insetBottom: 34,
    keyboardHeight: 336,
  });
  assert.equal(open.keyboardOpen, true);
  assert.equal(open.backdropPaddingBottom, 336);
  assert.equal(open.sheetPaddingBottom, 16);
  assert.equal(open.sheetMaxHeight, 449);
  assert.ok(open.sheetMaxHeight + open.backdropPaddingBottom + 47 <= 844);
  assert.equal(open.scrollMaxHeight, 329);

  // Respects maxHeightRatio on picker modals and clamps safely on compact screens
  const compactPicker = computeSheetKeyboardLayout({
    windowHeight: 568,
    insetTop: 20,
    insetBottom: 0,
    keyboardHeight: 300,
    maxHeightRatio: 0.75,
  });
  assert.equal(compactPicker.backdropPaddingBottom, 300);
  assert.equal(compactPicker.sheetMaxHeight, 236);
  assert.ok(compactPicker.scrollMaxHeight >= 120);
});

test('all input-bearing modal wrappers wire cross-platform keyboard avoidance and tap persistence', () => {
  const chrome = fs.readFileSync(path.join(repo, 'src/screens/Owner/chrome.tsx'), 'utf8');
  assert.match(chrome, /useKeyboardHeight/);
  assert.match(chrome, /computeSheetKeyboardLayout/);
  assert.match(chrome, /paddingBottom:\s*layout\.backdropPaddingBottom/);
  assert.match(chrome, /maxHeight:\s*layout\.sheetMaxHeight/);
  assert.match(chrome, /maxHeight:\s*layout\.scrollMaxHeight/);
  assert.match(chrome, /keyboardShouldPersistTaps="handled"/);
  assert.match(chrome, /Keyboard\.dismiss\(\)/);

  const assignmentModal = fs.readFileSync(
    path.join(repo, 'src/screens/Coach/LocationsManagement/components/AssignmentPickerModal.tsx'),
    'utf8',
  );
  assert.match(assignmentModal, /useKeyboardHeight/);
  assert.match(assignmentModal, /computeSheetKeyboardLayout/);
  assert.match(assignmentModal, /keyboardShouldPersistTaps="handled"/);
  assert.match(assignmentModal, /Keyboard\.dismiss\(\)/);

  const locationModal = fs.readFileSync(
    path.join(repo, 'src/screens/Coach/LocationsManagement/components/LocationFormModal.tsx'),
    'utf8',
  );
  assert.match(locationModal, /useKeyboardHeight/);
  assert.match(locationModal, /computeSheetKeyboardLayout/);
  assert.match(locationModal, /keyboardShouldPersistTaps="handled"/);
  assert.match(locationModal, /Keyboard\.dismiss\(\)/);
});

test('multi-result contact search returns multiple matching contacts and renders dedicated search sheet controls', () => {
  const contacts = loadSrc('src/owner/enrollContacts.ts');
  const matches = contacts.searchPreviewContacts(
    '555',
    [
      {
        id: 'fam-1',
        kidId: 'kid-1',
        name: 'Maya Chen',
        parentName: 'David Chen',
        phone: '512-555-0101',
        email: 'david@example.com',
        membershipId: 'mem-1',
        locationId: 'loc-1',
      },
      {
        id: 'fam-2',
        kidId: 'kid-2',
        name: 'Lucas Gomez',
        parentName: 'Elena Gomez',
        phone: '512-555-0102',
        email: 'elena@example.com',
        membershipId: null,
        locationId: 'loc-1',
      },
    ],
    [
      {
        id: 'thread-3',
        name: 'Jordan Lead',
        phone: '512-555-0103',
        isNewLead: true,
        familyId: null,
      },
    ],
  );
  assert.equal(matches.length, 3);
  assert.deepEqual(
    matches.map((m) => m.full_name),
    ['David Chen', 'Elena Gomez', 'Jordan Lead'],
  );

  const screen = fs.readFileSync(path.join(repo, 'src/screens/Owner/NewMemberScreen.tsx'), 'utf8');
  assert.match(screen, /testID="signup-contact-sheet"/);
  assert.match(screen, /testID="signup-contact-search"/);
  assert.match(screen, /testID="signup-contact-query"/);
  assert.match(screen, /testID="signup-contact-clear"/);
  assert.match(screen, /testID="signup-contact-count"/);
  assert.match(screen, /testID="signup-contact-empty"/);
  assert.match(screen, /testID="signup-contact-open"/);
});

test('signup-reset, prefillSignupFromContact, and clearSelectedContact clear stale user, signature, and error state', () => {
  const { reduceMoney } = loadSrc('src/owner/moneyReducer.ts');
  const contacts = loadSrc('src/owner/enrollContacts.ts');

  const dirty = makeOwnerState({
    name: 'David Chen',
    firstName: 'David',
    lastName: 'Chen',
    phone: '5125550101',
    email: 'david@example.com',
    athlete: 'Maya Chen',
    athleteFirstName: 'Maya',
    athleteLastName: 'Chen',
    birthday: '2014-04-02',
    ageGroup: '12U',
    sportType: 'softball',
    customerMode: 'existing',
    crmContactId: 'family:fam-1',
    existingFamilyId: 'fam-1',
    existingKidId: 'kid-1',
    selectedContactName: 'David Chen',
    waiver: 'phone',
    signed: true,
    signaturePaths: ['M 0 0 L 10 10'],
    signatureImageData: 'data:image/png;base64,AAA',
    status: 'failed',
    error: 'The card was declined.',
    memberId: 'mem-old',
    bookOpen: true,
    enrollmentRequestId: 'req-1',
    enrollmentMembershipId: 'mem-1',
    enrollmentFamilyId: 'fam-1',
    enrollmentKidId: 'kid-1',
  });

  // 1. Editing a single field to fix a validation error on the same user preserves all other fields
  const edited = reduceMoney(dirty, { type: 'signup-patch', patch: { email: 'david.fixed@example.com' } });
  assert.equal(edited.money.signup.firstName, 'David');
  assert.equal(edited.money.signup.phone, '5125550101');
  assert.equal(edited.money.signup.email, 'david.fixed@example.com');
  assert.equal(edited.money.signup.athleteFirstName, 'Maya');
  assert.equal(edited.money.signup.signaturePaths.length, 1);

  // 2. Full reset to '+ New Member' clears every user field, signature, error, enrollment ID, and split state
  const resetNew = reduceMoney(dirty, { type: 'signup-reset', customerMode: 'new' });
  const s = resetNew.money.signup;
  assert.equal(s.customerMode, 'new');
  assert.equal(s.name, '');
  assert.equal(s.firstName, '');
  assert.equal(s.lastName, '');
  assert.equal(s.phone, '');
  assert.equal(s.email, '');
  assert.equal(s.athlete, '');
  assert.equal(s.athleteFirstName, '');
  assert.equal(s.athleteLastName, '');
  assert.equal(s.birthday, '');
  assert.equal(s.ageGroup, '');
  assert.equal(s.sportType, '');
  assert.equal(s.crmContactId, null);
  assert.equal(s.existingFamilyId, null);
  assert.equal(s.existingKidId, null);
  assert.equal(s.selectedContactName, '');
  assert.equal(s.waiver, null);
  assert.equal(s.signed, false);
  assert.deepEqual(s.signaturePaths, []);
  assert.equal(s.signatureImageData, null);
  assert.equal(s.status, 'editing');
  assert.equal(s.error, null);
  assert.equal(s.memberId, null);
  assert.equal(s.bookOpen, false);
  assert.equal(s.enrollmentRequestId, null);
  assert.equal(s.enrollmentMembershipId, null);
  assert.equal(s.enrollmentFamilyId, null);
  assert.equal(s.enrollmentKidId, null);
  assert.equal(s.planId, 'plan-unlimited');
  assert.equal(resetNew.money.checkout.splitOn, false);

  // 3. Picking a different contact clears prior waiver, signature, error, and enrollment IDs
  const nextContact = {
    contact_id: 'family:fam-2',
    family_id: 'fam-2',
    thread_id: null,
    location_id: 'loc-1',
    first_name: 'Elena',
    last_name: 'Gomez',
    full_name: 'Elena Gomez',
    email: 'elena@example.com',
    phone: '5125550102',
    status_kind: 'lead',
    status_label: 'Lead',
    athletes: [{
      id: 'kid-2',
      first_name: 'Lucas',
      last_name: 'Gomez',
      full_name: 'Lucas Gomez',
      age_group: '10U',
      birthday: '2016-05-01',
      sport_type: 'baseball',
    }],
  };
  const switched = reduceMoney(dirty, {
    type: 'signup-patch',
    patch: contacts.prefillSignupFromContact(nextContact, nextContact.athletes[0]),
  });
  assert.equal(switched.money.signup.firstName, 'Elena');
  assert.equal(switched.money.signup.email, 'elena@example.com');
  assert.equal(switched.money.signup.athleteFirstName, 'Lucas');
  assert.equal(switched.money.signup.waiver, null);
  assert.equal(switched.money.signup.signed, false);
  assert.deepEqual(switched.money.signup.signaturePaths, []);
  assert.equal(switched.money.signup.signatureImageData, null);
  assert.equal(switched.money.signup.status, 'editing');
  assert.equal(switched.money.signup.error, null);
  assert.equal(switched.money.signup.enrollmentRequestId, null);

  // 4. clearSelectedContact wipes all contact, parent, athlete, signature, and error fields
  const cleared = reduceMoney(dirty, { type: 'signup-patch', patch: contacts.clearSelectedContact() });
  assert.equal(cleared.money.signup.customerMode, 'existing');
  assert.equal(cleared.money.signup.crmContactId, null);
  assert.equal(cleared.money.signup.firstName, '');
  assert.equal(cleared.money.signup.email, '');
  assert.equal(cleared.money.signup.phone, '');
  assert.equal(cleared.money.signup.athleteFirstName, '');
  assert.equal(cleared.money.signup.signed, false);
  assert.deepEqual(cleared.money.signup.signaturePaths, []);
  assert.equal(cleared.money.signup.error, null);
  assert.equal(cleared.money.signup.status, 'editing');

  // 5. NewMemberScreen wires card clearing and full reset across all user-switch and recovery triggers
  const screen = fs.readFileSync(path.join(repo, 'src/screens/Owner/NewMemberScreen.tsx'), 'utf8');
  assert.match(screen, /const clearCardFields = \(\) =>/);
  assert.match(screen, /const resetForNewUser = \(mode: 'new' \| 'existing'\) =>/);
  assert.match(screen, /owner\.resetSignup\(\{ customerMode: mode \}\)/);
  assert.match(screen, /testID="signup-reset"/);
});
