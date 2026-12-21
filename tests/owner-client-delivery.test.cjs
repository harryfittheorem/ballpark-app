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

test('card fields clip, format, and reject extra digits', () => {
  const money = loadSrc('src/owner/money.ts', {
    './types': {},
  });
  assert.equal(money.formatCardNumber('424242424242424242424242'), '4242 4242 4242 4242');
  assert.equal(money.formatCardNumber('378282246310005999'), '3782 822463 10005');
  assert.equal(money.cardNumberMaxLength('4242'), 19);
  assert.equal(money.cardNumberMaxLength('3782'), 17);
  assert.equal(money.formatCardExp('123099'), '12 / 30');
  assert.equal(money.formatCvc('12a3456'), '1234');
  assert.equal(money.cardExpiryOk('13 / 30', new Date('2026-12-21T00:00:00Z')), false);
  assert.equal(money.cardExpiryOk('12 / 30', new Date('2026-12-21T00:00:00Z')), true);
});

test('split pay writes only ledger payment methods allowed by the check constraint', () => {
  const tender = loadSrc('portal/lib/pos/recordTender.ts');
  const planned = tender.tenderRows('tenant', {
    locationId: 'loc',
    familyId: null,
    description: 'New member',
    customerName: 'Harry',
    legs: [
      { method: 'cash', amountCents: 7450 },
      { method: 'link', amountCents: 7450 },
    ],
  });
  assert.equal(planned.ok, true);
  assert.deepEqual(planned.rows.map((row) => row.payment_method), ['cash', 'card']);
  assert.equal(tender.ledgerPaymentMethod('tap'), 'card');
  assert.equal(tender.ledgerPaymentMethod('saved-card'), 'card');
});

test('signature preview viewBox includes pad coordinates so the thumbnail is not blank', () => {
  const source = fs.readFileSync(path.join(repo, 'src/screens/Owner/SignaturePad.tsx'), 'utf8');
  assert.match(source, /signatureViewBox/);
  assert.match(source, /onPanResponderTerminationRequest: \(\) => false/);
  assert.match(source, /pointerEvents="none"/);
});

test('book session sheet uses unique keys, a time step, a sticky confirm, and cage selection', () => {
  const source = fs.readFileSync(path.join(repo, 'src/screens/Owner/BookSessionSheet.tsx'), 'utf8');
  assert.match(source, /uniqueBy/);
  assert.match(source, /book-time-open/);
  assert.match(source, /book-cage-picker/);
  assert.match(source, /footer=/);
  assert.match(source, /cageNumber/);
});

test('rasterized signature PNG and fallback PNG satisfy normalizeEnrollment validation', () => {
  const sig = loadSrc('src/owner/signaturePng.ts');
  const payloadMod = loadSrc('src/owner/enrollPayload.ts');
  const mobileEnrollment = loadSrc('portal/lib/mobileEnrollment.ts', {
    'node:crypto': require('node:crypto'),
    'next/server': { NextRequest: class {}, NextResponse: { json: (b, i) => ({ body: b, ...i }) } },
    '@/lib/enrollmentAuth': {},
    '@/lib/auth': {},
    '@/lib/supabase/serviceClient': {},
  });

  const blank = sig.rasterizeSignaturePaths([]);
  const drawn = sig.rasterizeSignaturePaths(['M 24 90 Q 96 28 180 86 L 280 58']);
  const fallback = payloadMod.signedWaiverPng();

  assert.notEqual(drawn, blank, 'drawn strokes must render onto the PNG');
  for (const dataUrl of [drawn, fallback]) {
    assert.match(dataUrl, /^data:image\/png;base64,/);
    const bytes = Buffer.from(dataUrl.split(',')[1], 'base64');
    assert.equal(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), true);
    assert.ok(bytes.length >= 100, `PNG must be >= 100 bytes, got ${bytes.length}`);
    const clean = mobileEnrollment.normalizeEnrollment({
      request_id: '11111111-1111-4111-8111-111111111111',
      parent_first_name: 'Pat',
      parent_last_name: 'Smith',
      parent_email: 'pat@example.com',
      parent_phone: '5551234567',
      kid_first_name: 'Sam',
      kid_last_name: 'Smith',
      plan_id: '22222222-2222-4222-8222-222222222222',
      location_id: '33333333-3333-4333-8333-333333333333',
      waiver_id: '44444444-4444-4444-8444-444444444444',
      signature_image_data: dataUrl,
    });
    assert.equal(clean.signature_image_data, dataUrl);
  }
});

test('signup reducer preserves enrollment idempotency across retries, resets on identity edits, and syncs real IDs', () => {
  const money = loadSrc('src/owner/money.ts', { './types': {} });
  const reducer = loadSrc('src/owner/moneyReducer.ts', {
    './types': {},
    './format': { initials: (n) => (n || 'M').slice(0, 2).toUpperCase() },
  });
  const preserve = loadSrc('src/owner/signupPreserve.ts', { './types': {} });
  const logic = loadSrc('src/owner/logic.ts', { './types': {} });

  const baseState = {
    locations: [{ id: 'loc-1', name: 'Main', timezone: 'America/Chicago' }],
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
      source: 'live',
      weekLabel: 'Dec 15–Dec 21',
      pointsPerDollar: 100,
      books: [{ locationId: 'loc-1', todayCents: 0, comparePercent: null, compareLabel: null, paidCount: 0, failed: [], disputes: [], refunds: [], weekCents: 0, attendancePercent: null, newMembers: 0 }],
      catalog: [{ id: 'plan-1', category: 'membership', name: 'Unlimited', detail: 'Monthly', priceCents: 19900, planId: 'plan-1' }],
      taxRateBps: 0,
      billing: { taxRateBps: 0, stripeConnected: true, stripeOnboardingStatus: 'connected', stripePayoutInterval: null },
      promos: [],
      pipeline: [],
      pipelineNote: null,
      tasks: [],
      reviews: { average: null, readyCount: 0, unrepliedCount: 0, connected: false, requestsSent: false, replied: false },
      checkout: money.blankCheckout('', 'plan-1'),
      drafts: [],
      signup: {
        ...money.blankSignup('plan-1'),
        firstName: 'Jordan',
        lastName: 'Ellis',
        name: 'Jordan Ellis',
        email: 'jordan@example.com',
        phone: '5551234567',
        athleteFirstName: 'Lucas',
        waiver: 'phone',
        signed: true,
      },
      waiverId: 'waiver-1',
    },
  };

  // Persist request/membership/family IDs after enrollment creation
  let state = reducer.reduceMoney(baseState, {
    type: 'signup-patch',
    patch: {
      enrollmentRequestId: 'req-1',
      enrollmentMembershipId: 'mem-real-1',
      enrollmentFamilyId: 'fam-real-1',
      enrollmentKidId: 'kid-real-1',
    },
  });
  // Payment error keeps enrollment IDs intact for retry
  state = reducer.reduceMoney(state, {
    type: 'signup-patch',
    patch: { status: 'failed', error: 'Your card was declined.' },
  });
  assert.equal(state.money.signup.enrollmentRequestId, 'req-1');
  assert.equal(state.money.signup.enrollmentMembershipId, 'mem-real-1');
  assert.equal(state.money.signup.enrollmentFamilyId, 'fam-real-1');

  // Changing parent email resets enrollment IDs so a fresh request_id is used
  const edited = reducer.reduceMoney(state, {
    type: 'signup-patch',
    patch: { email: 'other@example.com' },
  });
  assert.equal(edited.money.signup.enrollmentRequestId, null);
  assert.equal(edited.money.signup.enrollmentMembershipId, null);
  assert.equal(edited.money.signup.enrollmentFamilyId, null);

  // Completing enrollment stores real family/kid/membership IDs and opens Book the first session
  const completed = reducer.reduceMoney(state, {
    type: 'create-member',
    memberId: 'kid-real-1',
    familyId: 'fam-real-1',
    kidId: 'kid-real-1',
    membershipId: 'mem-real-1',
  });
  assert.equal(completed.members[0].id, 'kid-real-1');
  assert.equal(completed.members[0].kidId, 'kid-real-1');
  assert.equal(completed.members[0].familyId, 'fam-real-1');
  assert.equal(completed.members[0].membershipId, 'mem-real-1');
  assert.equal(completed.money.signup.bookOpen, true);
  assert.equal(completed.money.signup.memberId, 'kid-real-1');
  assert.equal(completed.money.signup.enrollmentRequestId, null);
  assert.ok(logic.findMember(completed, 'fam-real-1'));
  assert.ok(logic.findMember(completed, 'kid-real-1'));

  // Live refresh preserves bookOpen + real memberId so Book the first session stays open
  const preserved = preserve.preserveSignupOnReplace(completed.money.signup, money.blankSignup('plan-1'));
  assert.equal(preserved.bookOpen, true);
  assert.equal(preserved.memberId, 'kid-real-1');
  assert.equal(preserved.status, 'created');
});

test('portalSend preserves 403 server errors and signup waiver gating blocks text-waiver card bypass', async () => {
  const originalFetch = globalThis.fetch;
  const originalPortalUrl = process.env.EXPO_PUBLIC_PORTAL_URL;
  process.env.EXPO_PUBLIC_PORTAL_URL = 'https://portal.test';
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Test card charging is only available with a Stripe test key.' }), {
    status: 403,
    headers: { 'Content-Type': 'application/json' },
  });
  try {
    const moneyLive = loadSrc('src/owner/moneyLive.ts', {
      '@/lib/supabase': { supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } } },
      '@/utils/error': { errorMessage: (e) => String(e) },
      './types': {},
    });
    assert.ok(moneyLive.PORTAL_ENROLL_TIMEOUT_MS >= 30_000, 'enrollment timeout budget should be >= 30s');
    const res = await moneyLive.portalSend('POST', '/api/mobile/enroll/charge-test-card', {});
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
    assert.equal(res.message, 'Test card charging is only available with a Stripe test key.');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalPortalUrl === undefined) delete process.env.EXPO_PUBLIC_PORTAL_URL;
    else process.env.EXPO_PUBLIC_PORTAL_URL = originalPortalUrl;
  }

  const screenSource = fs.readFileSync(path.join(repo, 'src/screens/Owner/NewMemberScreen.tsx'), 'utf8');
  const workspaceSource = fs.readFileSync(path.join(repo, 'src/owner/workspace.tsx'), 'utf8');
  assert.match(screenSource, /form\.waiver === 'text'/);
  assert.match(screenSource, /rasterizeSignaturePaths\(paths\)/);
  assert.match(screenSource, /submittingCard/);
  assert.match(screenSource, /sendingLink/);
  assert.match(screenSource, /lastMethod/);
  assert.match(screenSource, /onPress=\{retryLast\}/);
  assert.doesNotMatch(screenSource, /testID="signup-retry"[^>]*onPress=\{\(\) => submit\('card'\)\}/);
  assert.match(workspaceSource, /path\.path === 'text'/);

  const textCheckout = loadSrc('portal/lib/textCheckout.ts', {
    '@/lib/email': {
      buildEmailSender: () => ({}),
      renderEmailLayout: () => '<html></html>',
      sendResendEmail: async () => ({ ok: true }),
    },
  });
  const rejected = await textCheckout.startTextCheckout({
    body: {
      tenantId: 't1',
      email: 'real.parent@gmail.com',
      phone: '8134120100',
      parentFirst: 'Real',
      kidFirst: 'Kid',
      planId: 'p1',
      waiverId: 'w1',
      origin: 'https://ih.fittcoaching.ai',
    },
    store: {},
    text: async () => ({ status: 'accepted' }),
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.status, 422);
  assert.match(rejected.message, /555|example\.com/i);
});
