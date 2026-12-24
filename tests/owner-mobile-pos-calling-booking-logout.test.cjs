const { test } = require('node:test');
const ownerScope = require('../portal/tests/helpers/owner-scope-passthrough.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');

function loadTs(relPath, requireMap = {}) {
  const filename = path.join(repo, relPath);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => {
      if (requireMap[id]) return requireMap[id];
      if (ownerScope[id]) return ownerScope[id];
      if (id.startsWith('@/')) {
        const portalCandidate = path.join(repo, 'portal', `${id.slice(2)}.ts`);
        if (fs.existsSync(portalCandidate)) return loadTs(path.relative(repo, portalCandidate), requireMap);
        const rootCandidate = path.join(repo, 'src', `${id.slice(2)}.ts`);
        if (fs.existsSync(rootCandidate)) return loadTs(path.relative(repo, rootCandidate), requireMap);
      }
      if (id.startsWith('./') || id.startsWith('../')) {
        const resolved = path.join(path.dirname(filename), id);
        const withTs = resolved.endsWith('.ts') ? resolved : `${resolved}.ts`;
        if (fs.existsSync(withTs)) return loadTs(path.relative(repo, withTs), requireMap);
      }
      return require(id);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

const TENANT = '11111111-1111-4111-8111-111111111111';
const FAMILY_ID = '22222222-2222-4222-8222-222222222222';
const KID_ID = '33333333-3333-4333-8333-333333333333';
const LOC_ID = '44444444-4444-4444-8444-444444444444';

function makeAuthHeader(role = 'owner') {
  const payload = Buffer.from(JSON.stringify({ sub: 'user-1', app_role: role, tenant_id: TENANT })).toString('base64url');
  return `Bearer header.${payload}.sig`;
}

function makeLookup() {
  return async (token) => ({
    access_token: token,
    user: { id: 'user-1' },
  });
}

test('POS customer resolution uses member.familyId (never kid.id) and falls back to walk_in for leads', () => {
  const { resolvePosCustomer } = loadTs('src/owner/posCustomer.ts');

  const memberResult = resolvePosCustomer({
    id: KID_ID,
    familyId: FAMILY_ID,
    name: 'Maya Chen',
    email: 'maya@example.com',
  });
  assert.deepEqual(memberResult, {
    familyId: FAMILY_ID,
    customerType: 'family',
    customerName: 'Maya Chen',
    customerEmail: 'maya@example.com',
  });

  const leadResult = resolvePosCustomer({
    id: KID_ID,
    familyId: null,
    name: 'Alex Prospect',
    email: 'alex@example.com',
  });
  assert.deepEqual(leadResult, {
    familyId: null,
    customerType: 'walk_in',
    customerName: 'Alex Prospect',
    customerEmail: 'alex@example.com',
  });

  const walkInResult = resolvePosCustomer(null);
  assert.deepEqual(walkInResult, {
    familyId: null,
    customerType: 'walk_in',
    customerName: 'Walk-in',
    customerEmail: null,
  });

  const workspace = fs.readFileSync(path.join(repo, 'src/owner/workspace.tsx'), 'utf8');
  const chargeStart = workspace.indexOf('const runLivePos =');
  const chargeEnd = workspace.indexOf('const resumePosSaleHere', chargeStart);
  const posBlock = workspace.slice(chargeStart, chargeEnd);
  assert.match(posBlock, /resolvePosCustomer\(member\)/);
  const live = fs.readFileSync(path.join(repo, 'src/owner/posLive.ts'), 'utf8');
  assert.match(live, /family_id:\s*request\.customer\.familyId/);
  assert.doesNotMatch(live + posBlock, /familyId:\s*member\?\.id|family_id:\s*member/);

  const screen = fs.readFileSync(path.join(repo, 'src/screens/Owner/TakePaymentScreen.tsx'), 'utf8');
  assert.match(screen, /const openCardSheet = \(\) => \{[\s\S]*?askForCustomer\(\);[\s\S]*?error: null \}\);\s*setCardOpen\(true\);\s*\};/);
  assert.match(screen, /testID="method-link"[\s\S]*error: null/);
  assert.match(screen, /testID="member-option-walk-in"[\s\S]*chooseCustomer\('walk-in'\)/);
});

test('payment-link and resend-link routes select locations.email (never reply_to_email) and surface DB errors as 500', () => {
  const sendLink = fs.readFileSync(path.join(repo, 'portal/app/api/owner/pos/send-link/route.ts'), 'utf8');
  assert.doesNotMatch(sendLink, /reply_to_email/);
  // Every POS payment route loads the location through this one helper.
  const sale = fs.readFileSync(path.join(repo, 'portal/lib/pos/sale.ts'), 'utf8');
  assert.match(sendLink, /loadPosLocation\(/);
  assert.doesNotMatch(sale, /reply_to_email/);
  assert.match(sale, /\.select\('id, name, email, stripe_account_id, stripe_onboarding_status, pos_tax_rate_bps'\)/);
  assert.match(sale, /if \(error\) throw new SaleError\(500, 'Could not load location payment settings/);

  const resendLink = fs.readFileSync(path.join(repo, 'portal/app/api/owner/enroll/resend-link/route.ts'), 'utf8');
  assert.doesNotMatch(resendLink, /reply_to_email/);
  assert.match(resendLink, /\.select\('name, email'\)/);
});

test('record-tender validates familyId UUID and tenant membership before inserting into payment_events', async () => {
  const mockNext = {
    NextResponse: {
      json: (body, init = {}) => ({
        status: init.status ?? 200,
        json: async () => body,
      }),
    },
  };
  const { POST } = loadTs('portal/app/api/owner/pos/record-tender/route.ts', {
    'next/server': mockNext,
    '@/lib/supabase/serviceClient': { createServiceClient: () => { throw new Error('should use injected db'); } },
    // The cash-sale path (bodies with items) is covered in portal/tests/pos-checkout.test.cjs.
    '@/lib/pos/staffAuth': {},
    '@/lib/pos/sale': {},
    '@/lib/pos/route': {},
    '@/lib/agent/ceiling': {},
  });

  const makeReq = (body) =>
    new Request('http://phone.test/api/owner/pos/record-tender', {
      method: 'POST',
      headers: { authorization: makeAuthHeader(), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  // Invalid non-UUID familyId -> 422 before hitting DB
  const badUuid = await POST(
    makeReq({
      locationId: LOC_ID,
      familyId: 'not-a-uuid',
      description: 'Batting Gloves',
      legs: [{ method: 'cash', amountCents: 2500 }],
    }),
    undefined,
    makeLookup(),
    { from() { throw new Error('DB should not be called for invalid UUID'); } },
  );
  assert.equal(badUuid.status, 422);
  assert.match((await badUuid.json()).error, /invalid/i);

  // Unknown family UUID (e.g., kid.id passed by mistake) -> 404 instead of Postgres FK error
  const notFoundDb = {
    from(table) {
      if (table === 'families') {
        const q = { eq: () => q, maybeSingle: async () => ({ data: null, error: null }) };
        return { select: () => q };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  };
  const missingFamily = await POST(
    makeReq({
      locationId: LOC_ID,
      familyId: KID_ID,
      description: 'Batting Gloves',
      legs: [{ method: 'cash', amountCents: 2500 }],
    }),
    undefined,
    makeLookup(),
    notFoundDb,
  );
  assert.equal(missingFamily.status, 404);
  assert.equal((await missingFamily.json()).error, 'Selected family was not found.');

  // Valid family UUID -> verifies family and inserts payment_events row
  const inserted = [];
  const validDb = {
    from(table) {
      if (table === 'families') {
        const q = { eq: () => q, maybeSingle: async () => ({ data: { id: FAMILY_ID }, error: null }) };
        return { select: () => q };
      }
      if (table === 'payment_events') {
        return {
          insert: async (rows) => {
            inserted.push(...rows);
            return { data: rows.map((r, i) => ({ id: `pe-${i}`, ...r })), error: null };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  };
  const validRes = await POST(
    makeReq({
      locationId: LOC_ID,
      familyId: FAMILY_ID,
      description: 'Batting Gloves',
      customerName: 'Maya Chen',
      legs: [{ method: 'cash', amountCents: 2500 }],
    }),
    undefined,
    makeLookup(),
    validDb,
  );
  assert.equal(validRes.status, 200);
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].family_id, FAMILY_ID);
});

test('callingStore classifies distinct readiness failures and CallSheet preflights readiness cleanly', () => {
  const { classifyCallingError } = loadTs('portal/lib/crm/callingStore.ts', {
    './local': { assertUUID: (v) => v, literal: (v) => v, localExecute: async () => ({}), localSQL: async () => ({}) },
    './connections': { connectionCredential: async () => ({}) },
  });

  const cases = [
    ['Add a callback phone on your staff profile to use My phone.', /callback phone/i, 409],
    ['Your callback phone needs to be connected.', /callback phone/i, 409],
    ['Calling is blocked for this contact (DND).', /DND/i, 409],
    ['A valid destination phone is required.', /destination phone/i, 409],
    ['Calling is paused for this location.', /paused/i, 409],
    ['Calling is not connected for this location.', /not connected/i, 409],
    ['The calling service is unavailable. Try refreshing shortly.', /unavailable/i, 503],
    ['This recipient is not approved for the current calling connection.', /not approved/i, 409],
  ];

  for (const [raw, expectedPattern, expectedStatus] of cases) {
    const err = classifyCallingError(new Error(raw));
    assert.match(err.message, expectedPattern, `Expected ${raw} to match ${expectedPattern}, got: ${err.message}`);
    assert.equal(err.status, expectedStatus, `Expected status ${expectedStatus} for ${raw}`);
    assert.doesNotMatch(err.message, /Calling is not ready for this contact/);
  }

  const { formatCallingHelp } = loadTs('src/owner/callCopy.ts');
  assert.doesNotMatch(formatCallingHelp('Calling is blocked for this contact (DND).'), /Twilio/i);
  assert.doesNotMatch(formatCallingHelp('Add a callback phone on your staff profile before calling from your phone.'), /Twilio/i);
  assert.doesNotMatch(formatCallingHelp('Calling is paused for this location.'), /Twilio/i);
  assert.match(formatCallingHelp('Calling is not connected for this location.'), /Twilio/i);

  const callSheet = fs.readFileSync(path.join(repo, 'src/screens/Owner/CallSheet.tsx'), 'utf8');
  assert.match(callSheet, /\/api\/crm\/calls\?location_id=/);
  assert.match(callSheet, /methods\?\.phone/);
  assert.match(callSheet, /disabled=\{busy \|\| checking \|\| !thread \|\| !phone\.trim\(\) \|\| phoneReady === false\}/);
  assert.match(callSheet, /\{callStarted \? \(/);
});

test('post-enrollment booking opens the full BookSessionSheet with no in-between list', () => {
  const src = fs.readFileSync(path.join(repo, 'src/screens/Owner/NewMemberScreen.tsx'), 'utf8');
  assert.match(src, /import \{ BookSessionSheet \} from '\.\/BookSessionSheet'/);
  assert.match(src, /<BookSessionSheet visible=\{form\.bookOpen\}/);
  assert.doesNotMatch(src, /testID="book-prompt/);
});

test('Owner account sheet formats roles/email and is wired into TopBar and all four top-level Owner tabs', () => {
  const { formatOwnerRole, formatOwnerAccountEmail } = loadTs('src/owner/account.ts');
  assert.equal(formatOwnerRole('owner'), 'Owner');
  assert.equal(formatOwnerRole('super_admin'), 'HQ Admin');
  assert.equal(formatOwnerRole('admin'), 'Admin / GM');
  assert.equal(formatOwnerRole('coach'), 'Coach');
  assert.equal(formatOwnerRole(null, true), 'Preview mode');
  assert.equal(formatOwnerAccountEmail('owner@facility.com'), 'owner@facility.com');
  assert.equal(formatOwnerAccountEmail(null, true), 'Preview session (not signed in)');

  const chrome = fs.readFileSync(path.join(repo, 'src/screens/Owner/chrome.tsx'), 'utf8');
  assert.match(chrome, /export function AccountButton/);
  assert.match(chrome, /testID="owner-account-button"/);
  assert.match(chrome, /testID="owner-account-sheet"/);
  assert.match(chrome, /testID="owner-account-email"/);
  assert.match(chrome, /testID="owner-account-role"/);
  assert.match(chrome, /testID="owner-account-location"/);
  assert.match(chrome, /testID="owner-logout-button"/);
  assert.match(chrome, /await signOut\(\)/);
  assert.match(chrome, /<ThemeToggle \/>\s*<AccountButton \/>/);

  for (const screenFile of [
    'src/screens/Owner/MessagesScreen.tsx',
    'src/screens/Owner/PeopleScreen.tsx',
    'src/screens/Owner/MoneyScreen.tsx',
  ]) {
    const content = fs.readFileSync(path.join(repo, screenFile), 'utf8');
    assert.match(content, /<AccountButton \/>/, `${screenFile} must render <AccountButton />`);
  }
});

test('review_assignment migration allows owners/admins/super_admins and ReviewAssignmentScreen uses palette-styled inputs', () => {
  const migration = fs.readFileSync(
    path.join(repo, 'supabase/migrations/20270109000000_allow_owner_admin_review_assignment.sql'),
    'utf8',
  );
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.review_assignment/);
  assert.match(migration, /NOT IN \('coach', 'admin', 'owner', 'super_admin'\)/);
  assert.match(migration, /IF v_app_role = 'coach' AND v_assignment\.coach_user_id IS DISTINCT FROM v_user_id/);

  const screen = fs.readFileSync(
    path.join(repo, 'src/screens/Coach/ReviewAssignment/ReviewAssignmentScreen.tsx'),
    'utf8',
  );
  assert.doesNotMatch(screen, /from '@\/components\/ui\/Input'/);
  assert.match(screen, /testID="review-feedback-input"/);
  assert.match(screen, /backgroundColor:\s*palette\.card/);
  assert.match(screen, /testID="review-submit"/);
  assert.match(screen, /testID="review-cancel"/);
});

test('calendarDate helpers build valid month grids and CreateAssignmentScreen uses CalendarDatePickerSheet', () => {
  const cal = loadTs('src/utils/calendarDate.ts');
  assert.equal(cal.formatIsoDate(2026, 11, 21), '2026-12-21');
  assert.deepEqual(cal.parseIsoDate('2026-12-21'), { year: 2026, monthIndex: 11, day: 21 });
  assert.equal(cal.parseIsoDate('2026-02-31'), null);
  assert.equal(cal.addDaysIso('2026-12-29', 5), '2027-01-03');
  assert.equal(cal.formatDisplayDate('2026-12-21'), 'Mon, Dec 21, 2026');

  const dec2026 = cal.buildMonthGrid(2026, 11);
  assert.equal(dec2026.length % 7, 0);
  const days = dec2026.filter((c) => c.day != null);
  assert.equal(days.length, 31);
  assert.equal(days[0].iso, '2026-12-01');
  assert.equal(days[30].iso, '2026-12-31');

  const screen = fs.readFileSync(
    path.join(repo, 'src/screens/Coach/CreateAssignment/CreateAssignmentScreen.tsx'),
    'utf8',
  );
  assert.match(screen, /CalendarDatePickerSheet/);
  assert.match(screen, /testID="assign-due-date-picker"/);
  assert.doesNotMatch(screen, /Due date \(YYYY-MM-DD\)/);

  const messagesScreen = fs.readFileSync(
    path.join(repo, 'src/screens/Owner/MessagesScreen.tsx'),
    'utf8',
  );
  assert.match(messagesScreen, /testID="messages-search"/);
});

