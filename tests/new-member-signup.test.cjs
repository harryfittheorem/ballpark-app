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
      if (id.startsWith('./')) {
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

function blankForm(overrides = {}) {
  return {
    name: '',
    firstName: '',
    lastName: '',
    phone: '',
    email: '',
    athlete: '',
    athleteFirstName: '',
    athleteLastName: '',
    birthday: '',
    ageGroup: '',
    sportType: '',
    customerMode: 'new',
    crmContactId: null,
    existingFamilyId: null,
    existingKidId: null,
    selectedContactName: '',
    planId: 'youth-unlimited',
    waiver: null,
    signed: false,
    signaturePaths: [],
    status: 'editing',
    error: null,
    memberId: null,
    bookOpen: false,
    ...overrides,
  };
}

test('contact search path and prefill send crm_contact_id athlete details', () => {
  const contacts = loadSrc('src/owner/enrollContacts.ts');
  assert.equal(
    contacts.contactsSearchPath('Maya Chen', 'loc-1'),
    '/api/owner/enroll/contacts?q=Maya+Chen&limit=15&location_id=loc-1',
  );
  const option = {
    contact_id: 'family:fam-1',
    family_id: 'fam-1',
    thread_id: null,
    location_id: 'loc-1',
    first_name: 'David',
    last_name: 'Chen',
    full_name: 'David Chen',
    email: 'david.chen@example.com',
    phone: '5125550148',
    status_kind: 'paying',
    status_label: 'Member',
    athletes: [{
      id: 'kid-maya',
      first_name: 'Maya',
      last_name: 'Chen',
      full_name: 'Maya Chen',
      age_group: '12U',
      birthday: '2014-04-02',
      sport_type: 'softball',
    }],
  };
  const patch = contacts.prefillSignupFromContact(option, option.athletes[0]);
  assert.equal(patch.firstName, 'David');
  assert.equal(patch.lastName, 'Chen');
  assert.equal(patch.athleteFirstName, 'Maya');
  assert.equal(patch.birthday, '2014-04-02');
  assert.equal(patch.ageGroup, '12U');
  assert.equal(patch.sportType, 'softball');
  assert.equal(patch.crmContactId, 'family:fam-1');
  assert.equal(patch.existingKidId, 'kid-maya');

  const preview = contacts.searchPreviewContacts('maya', [{
    id: 'maya',
    kidId: 'kid-maya',
    name: 'Maya Chen',
    parentName: 'David Chen',
    phone: '5125550148',
    email: 'david.chen@example.com',
    membershipId: 'mem-maya',
    locationId: 'south',
  }], [{
    id: 'lead-1',
    name: 'Jordan Lead',
    phone: '5125550000',
    isNewLead: true,
    familyId: null,
  }]);
  assert.equal(preview[0].full_name, 'David Chen');
  assert.equal(preview[0].athletes[0].first_name, 'Maya');
});

test('athlete birthday autofills age group and enroll payload sends profile fields', () => {
  const profile = loadSrc('src/owner/athleteProfile.ts');
  const payload = loadSrc('src/owner/enrollPayload.ts');
  assert.equal(profile.deriveAgeGroupFromBirthday('2014-06-15', new Date('2026-12-20')), '12U');
  assert.deepEqual(profile.AGE_GROUP_OPTIONS, ['8U', '10U', '12U', '14U', 'HS', 'College']);
  const built = payload.buildEnrollBody({
    name: 'David Chen',
    firstName: 'David',
    lastName: 'Chen',
    phone: '5125550148',
    email: 'david.chen@example.com',
    athlete: 'Maya Chen',
    athleteFirstName: 'Maya',
    athleteLastName: 'Chen',
    birthday: '2014-04-02',
    ageGroup: '12U',
    sportType: 'softball',
    crmContactId: 'family:fam-1',
    existingFamilyId: 'fam-1',
    existingKidId: 'kid-maya',
    planId: 'plan-1',
    waiverId: 'waiver-1',
    locationId: 'loc-1',
  });
  assert.equal(built.ok, true);
  assert.equal(built.body.kid_first_name, 'Maya');
  assert.equal(built.body.kid_last_name, 'Chen');
  assert.equal(built.body.birthday, '2014-04-02');
  assert.equal(built.body.age_group, '12U');
  assert.equal(built.body.sport_type, 'softball');
  assert.equal(built.body.crm_contact_id, 'family:fam-1');
  assert.equal(built.body.reuse_existing_customer, true);
});

test('payment options put enter-card first and hide raw card inputs', () => {
  const options = loadSrc('src/owner/signupPayOptions.ts');
  assert.equal(options.SIGNUP_PAY_ORDER[0], 'Enter card on this phone');
  assert.equal(options.SIGNUP_PAY_ORDER[1], 'Text payment + waiver link');
  const screen = fs.readFileSync(path.join(repo, 'src/screens/Owner/NewMemberScreen.tsx'), 'utf8');
  assert.match(screen, /SIGNUP_PRIMARY_PAY_LABEL/);
  assert.match(screen, /SignupPaymentSheet/);
  assert.match(screen, /signup-text-link/);
  assert.doesNotMatch(screen, /signup-pan/);
  assert.doesNotMatch(screen, /TapToPayControl/);
  assert.match(screen, /Tap to Pay is coming soon/);
  const payment = fs.readFileSync(path.join(repo, 'src/owner/signupPayment.ts'), 'utf8');
  assert.match(payment, /\/api\/mobile\/enroll\/setup-intent/);
  const workspace = fs.readFileSync(path.join(repo, 'src/owner/workspace.tsx'), 'utf8');
  assert.match(workspace, /createMobileSignupEnrollment/);
  assert.match(workspace, /input.method === 'card'/);
  assert.doesNotMatch(workspace, /Text the waiver and card link instead/);
});

test('signup form survives owner data replace and unsigned phone waiver stays on the real error', () => {
  const preserve = loadSrc('src/owner/signupPreserve.ts');
  const enroll = loadSrc('src/owner/signupEnroll.ts');
  const current = blankForm({ firstName: 'Harry', lastName: 'Ng', athleteFirstName: 'Sam', birthday: '2015-01-01' });
  const loaded = blankForm();
  const kept = preserve.preserveSignupOnReplace(current, loaded);
  assert.equal(kept.firstName, 'Harry');
  assert.equal(kept.athleteFirstName, 'Sam');
  assert.equal(preserve.preserveSignupOnReplace(blankForm(), loaded).firstName, '');

  const blocked = enroll.signupEnrollPath(blankForm({ waiver: 'phone', signed: false, firstName: 'Harry' }));
  assert.equal(blocked.path, 'blocked');
  assert.match(blocked.error, /sign on this phone/);
  const text = enroll.signupEnrollPath(blankForm({ waiver: 'text' }));
  assert.equal(text.path, 'text');
  const missingBirthday = enroll.textCheckoutReady(blankForm({
    firstName: 'Harry',
    athleteFirstName: 'Sam',
    waiver: 'text',
  }));
  assert.equal(missingBirthday.ok, false);
  assert.match(missingBirthday.error, /birthday/);
});

test('waitlist messages distinguish a missing portal address from a failed connection', () => {
  const copy = loadSrc('src/owner/waitlistCopy.ts');
  assert.match(copy.waitlistLoadError({ portalUrl: '' }), /portal address is missing/);
  assert.match(copy.waitlistLoadError({ portalUrl: 'https://portal.example', threw: true }), /Check the connection/);
  assert.match(copy.waitlistLoadError({ portalUrl: 'https://portal.example', status: 0 }), /Check the connection/);
  assert.equal(copy.isWaitlistNotice(copy.WAITLIST_PORTAL_MISSING), true);
  const live = fs.readFileSync(path.join(repo, 'src/owner/live.ts'), 'utf8');
  assert.doesNotMatch(live, /Owners cannot read the waitlist/);
  assert.match(live, /waitlistLoadError/);
  const today = fs.readFileSync(path.join(repo, 'src/screens/Owner/TodayScreen.tsx'), 'utf8');
  assert.match(today, /waitlist-retry/);
  assert.match(today, /refreshLive/);
});

test('call sheet uses plain connection wording', () => {
  const copy = loadSrc('src/owner/callCopy.ts');
  assert.equal(copy.CALL_SHEET_HELP, "We'll call your phone first, then connect you to the contact.");
  const sheet = fs.readFileSync(path.join(repo, 'src/screens/Owner/CallSheet.tsx'), 'utf8');
  assert.match(sheet, /CALL_SHEET_HELP/);
  assert.doesNotMatch(sheet, /Twilio bridge/);
  assert.doesNotMatch(sheet, /Expo Go/);
  assert.match(sheet, /liveStartCall/);
});

test('owner reload depends on the signed-in user id, not the session object', () => {
  const workspace = fs.readFileSync(path.join(repo, 'src/owner/workspace.tsx'), 'utf8');
  assert.match(workspace, /signedInUserId/);
  assert.match(workspace, /\[dispatch, loadOwner, preview, signedInUserId\]/);
  const reducer = fs.readFileSync(path.join(repo, 'src/owner/reducer.ts'), 'utf8');
  assert.match(reducer, /preserveSignupOnReplace/);
});
