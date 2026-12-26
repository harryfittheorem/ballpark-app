'use strict';

const test = require('node:test');
const ownerScope = require('./helpers/owner-scope-passthrough.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');
const cache = new Map();

function load(relPath, mocks = {}) {
  const filename = path.join(ROOT, relPath);
  const useCache = Object.keys(mocks).length === 0;
  if (useCache && cache.has(filename)) return cache.get(filename);
  const source = fs.readFileSync(filename, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const dir = path.dirname(filename);
  function scopedRequire(spec) {
    if (spec in mocks) return mocks[spec];
    if (ownerScope[spec]) return ownerScope[spec];
    if (spec.endsWith('.css')) return {};
    if (spec.startsWith('@/')) {
      const target = spec.slice(2);
      for (const ext of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
        const candidate = path.join(ROOT, target + ext);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return load(path.relative(ROOT, candidate), mocks);
        }
      }
    }
    if (spec.startsWith('.')) {
      for (const ext of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
        const candidate = path.resolve(dir, spec + ext);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return load(path.relative(ROOT, candidate), mocks);
        }
      }
    }
    return require(spec);
  }

  vm.runInThisContext(
    `(function(exports, require, module, __filename, __dirname) { ${transpiled}\n})`,
    { filename },
  )(mod.exports, scopedRequire, mod, filename, dir);

  if (useCache) cache.set(filename, mod.exports);
  return mod.exports;
}

const nextMocks = {
  'next/navigation': {
    useRouter: () => ({ push() {}, refresh() {} }),
    notFound: () => { throw new Error('not-found'); },
    redirect: (u) => { throw new Error(`redirect:${u}`); },
  },
  'next/link': {
    __esModule: true,
    default: ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children),
  },
};

function makeMember(overrides = {}) {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    kidId: '11111111-1111-4111-8111-111111111111',
    familyId: '33333333-3333-4333-8333-333333333333',
    name: 'Alex Rivera',
    age: '12U',
    parent: 'Jordan Rivera',
    parentFirstName: 'Jordan',
    parentLastName: 'Rivera',
    parentEmail: 'jordan@example.com',
    parentPhone: '555-0100',
    program: 'Unlimited Monthly',
    planType: 'eft',
    status: 'at-risk',
    engagementScore: 40,
    churnRisk: 'high',
    lastSession: '18d ago',
    nextCharge: 'Jan 1',
    mrr: 199,
    lifetime: 995,
    joinedDate: 'Jan 2026',
    riskReason: 'No session in 18 days. Call within 48 hours.',
    riskReasons: ['No session in 18 days'],
    cardLast4: '4242',
    cardBrand: 'visa',
    cardExpMonth: 12,
    cardExpYear: 2028,
    birthday: '2014-05-12',
    sportType: 'baseball',
    competitionLevel: 'Travel',
    bookingCount: 12,
    hittraxSessionCount: 4,
    pointsBalance: 250,
    timeline: [
      { id: 'b1', kind: 'booking', category: 'booking', dateIso: '2026-12-18T15:00:00Z', dateLabel: 'Dec 18, 2026', title: 'Hitting Lesson', subtitle: 'Coach Sam', status: 'completed' },
      { id: 'b2', kind: 'booking', category: 'booking', dateIso: '2026-12-22T15:00:00Z', dateLabel: 'Dec 22, 2026', title: 'Hitting Lesson', subtitle: 'Coach Sam', status: 'confirmed' },
      { id: 'b3', kind: 'booking', category: 'booking', dateIso: '2026-12-10T15:00:00Z', dateLabel: 'Dec 10, 2026', title: 'Cage Rental', subtitle: 'Session', status: 'no_show' },
      { id: 'b4', kind: 'booking', category: 'booking', dateIso: '2026-12-05T15:00:00Z', dateLabel: 'Dec 5, 2026', title: 'Hitting Lesson', subtitle: 'Coach Sam', status: 'cancelled' },
    ],
    recentPayments: [],
    stripeSubscriptionId: 'sub_123',
    subscriptionStatus: 'active',
    nextBillingAt: '2027-01-01T00:00:00Z',
    cancelAt: null,
    pauseStart: null,
    pauseEnd: null,
    pausedAt: null,
    weeklySessionsUsed: null,
    weeklyTotal: null,
    weeklyPeriodStart: null,
    billingAnchorDay: 1,
    scheduledCharges: [],
    sessionsTotal: null,
    sessionsRemaining: null,
    reviewAsked: true,
    reviewLeft: false,
    referralAsked: false,
    referralGiven: false,
    adminEvents: [],
    measurements: [],
    measurementCount: 0,
    daysSinceLastMeasurement: null,
    exitInterviewRequested: false,
    waiverAuthorized: false,
    ...overrides,
  };
}

test('MemberDetailContent consolidates cards, fixes anchor ID, adds booking status pills, responsive classes, and ARIA semantics', () => {
  const { MemberDetailContent } = load('app/owner/members/[id]/MemberDetailContent.tsx', nextMocks);
  const html = renderToStaticMarkup(React.createElement(MemberDetailContent, {
    member: makeMember(),
    bookingOptions: { coaches: [], sessionTypes: [], locations: [] },
    waiverStatus: 'signed',
    waiverSignedAt: '2026-01-15T12:00:00Z',
  }));

  // 1. No duplicate #lesson-history inside MemberDetailContent (renamed to #activity-timeline)
  assert.doesNotMatch(html, /id="lesson-history"/);
  assert.match(html, /id="activity-timeline"/);
  assert.match(html, /href="#lesson-history"/);

  // 2. Consolidated Risk Assessment & Athlete Profile
  assert.doesNotMatch(html, /Risk Assessment/);
  assert.match(html, /Risk reason:/);
  assert.match(html, /No session in 18 days/);
  assert.match(html, /Athlete Profile/);
  assert.doesNotMatch(html, />Player Profile</);
  assert.doesNotMatch(html, />Player Info</);
  assert.match(html, /for="athlete-competition-level"/);
  assert.match(html, /id="athlete-competition-level"/);

  // 3. Responsive layout classes
  assert.match(html, /class="member-detail-layout"/);
  assert.match(html, /class="member-detail-kpi-grid"/);

  // 4. Explicit booking status badges on Activity Timeline rows
  assert.match(html, />Completed</);
  assert.match(html, />Scheduled</);
  assert.match(html, />No-show</);
  assert.match(html, />Cancelled</);

  // 5. ARIA semantics for Message History tabs and Reviews & Referrals checkboxes
  assert.match(html, /role="tablist"[^>]*aria-label="Message history channel"/);
  assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*>Email</);
  assert.match(html, /role="tab"[^>]*aria-selected="false"[^>]*>SMS</);
  assert.match(html, /role="checkbox"[^>]*aria-checked="true"/);
  assert.match(html, /role="checkbox"[^>]*aria-checked="false"/);
});

test('PlayerPage renders top-level package switcher, unique #lesson-history anchor, scheduled instructor fallback, and zero-membership profile view', async () => {
  const kidId = '11111111-1111-4111-8111-111111111111';
  const familyId = '33333333-3333-4333-8333-333333333333';
  const tenantId = '44444444-4444-4444-8444-444444444444';
  const memA = '22222222-2222-4222-8222-222222222222';
  const memB = '55555555-5555-4555-8555-555555555555';

  const mockClient = {
    from() {
      const q = {
        select() { return q; },
        eq() { return q; },
        in() { return q; },
        order() { return q; },
        limit() { return q; },
        range: async () => ({ data: [], error: null, count: 0 }),
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return q;
    },
  };

  const detailModule = load('app/owner/members/[id]/MemberDetailContent.tsx', nextMocks);

  // Case A: Multiple memberships + scheduled instructor fallback
  const { default: PlayerPageMulti } = load('app/owner/players/[id]/page.tsx', {
    ...nextMocks,
    '@/lib/ownerAccess': { requireOwnerContext: async () => ({ client: mockClient, tenantId }) },
    '@/lib/supabase/serviceClient': { createServiceClient: () => mockClient },
    '@/lib/supabase/playerProfile': {
      getScopedPlayer: async () => ({
        kid: { id: kidId, family_id: familyId, first_name: 'Alex', last_name: 'Rivera', age_group: '12U', birthday: '2014-05-12', sport_type: 'baseball', competition_level: 'Travel' },
        family: { id: familyId, parent_first_name: 'Jordan', parent_last_name: 'Rivera', parent_email: 'jordan@example.com', parent_phone: '555-0100' },
        memberships: [
          { id: memA, plan_name: 'Unlimited Monthly', plan_type: 'eft', status: 'active', started_at: '2026-01-01', sessions_total: null, sessions_remaining: null },
          { id: memB, plan_name: '10-Pack Lessons', plan_type: 'otc', status: 'active', started_at: '2026-02-01', sessions_total: 10, sessions_remaining: 4 },
        ],
      }),
    },
    '@/lib/supabase/ownerQueries': {
      getMemberDetail: async () => makeMember({ id: memA }),
      getBookingFormOptions: async () => ({ coaches: [], sessionTypes: [], locations: [] }),
      getPlayerCoachingHistory: async () => ({
        total: 3,
        rows: [
          { id: 'l1', kid_name: 'Alex Rivera', scheduled_start: '2026-12-18T15:00:00Z', scheduled_end: '2026-12-18T16:00:00Z', actual_coach_name: 'Coach Actual', scheduled_coach_name: 'Coach Sched', type_name: 'Hitting', status: 'completed', rating: 5 },
          { id: 'l2', kid_name: 'Alex Rivera', scheduled_start: '2026-12-15T15:00:00Z', scheduled_end: '2026-12-15T16:00:00Z', actual_coach_name: null, scheduled_coach_name: 'Coach Fallback', type_name: 'Hitting', status: 'completed', rating: null },
          { id: 'l3', kid_name: 'Alex Rivera', scheduled_start: '2026-12-10T15:00:00Z', scheduled_end: '2026-12-10T16:00:00Z', actual_coach_name: null, scheduled_coach_name: null, type_name: 'Cage', status: 'cancelled', rating: null },
        ],
      }),
    },
    '@/components/player-videos/PlayerVideosLibrary': { PlayerVideosLibrary: () => React.createElement('div', null, 'Videos library') },
    '../../members/[id]/MemberDetailContent': detailModule,
  });

  const multiHtml = renderToStaticMarkup(await PlayerPageMulti({
    params: Promise.resolve({ id: kidId }),
    searchParams: Promise.resolve({ membership: memA }),
  }));

  // Exactly one anchor ID per section on the whole page
  assert.equal((multiHtml.match(/id="player-details"/g) ?? []).length, 1);
  assert.equal((multiHtml.match(/id="player-videos"/g) ?? []).length, 1);
  assert.equal((multiHtml.match(/id="lesson-history"/g) ?? []).length, 1);
  assert.equal((multiHtml.match(/id="package-history"/g) ?? []).length, 1);
  assert.equal((multiHtml.match(/id="payment-history"/g) ?? []).length, 1);
  // Top-level tablist semantics
  assert.match(multiHtml, /role="tablist"[^>]*aria-label="Player detail sections"/);
  assert.match(multiHtml, /role="tab"[^>]*aria-selected="true"[^>]*aria-controls="player-details"[^>]*><span>Profile<\/span>/);
  assert.match(multiHtml, /role="tab"[^>]*aria-selected="false"[^>]*aria-controls="lesson-history"[^>]*><span>Session history<\/span>/);
  assert.match(multiHtml, /id="lesson-history"[^>]*role="tabpanel"[^>]*hidden=""/);
  // Top-level package switcher present
  assert.match(multiHtml, /aria-label="Switch membership or package"/);
  assert.match(multiHtml, /10-Pack Lessons/);
  // Instructor fallback displays scheduled instructor with label
  assert.match(multiHtml, />Coach Actual</);
  assert.match(multiHtml, />Coach Fallback \(scheduled\)</);
  assert.match(multiHtml, />Not recorded</);

  // Pagination & ?section= SSR tab activation
  const sessionsPageHtml = renderToStaticMarkup(await PlayerPageMulti({
    params: Promise.resolve({ id: kidId }),
    searchParams: Promise.resolve({ membership: memA, lessonsPage: '2' }),
  }));
  assert.match(sessionsPageHtml, /role="tab"[^>]*aria-selected="true"[^>]*aria-controls="lesson-history"/);
  assert.match(sessionsPageHtml, /id="player-details"[^>]*role="tabpanel"[^>]*hidden=""/);

  const paymentsSectionHtml = renderToStaticMarkup(await PlayerPageMulti({
    params: Promise.resolve({ id: kidId }),
    searchParams: Promise.resolve({ membership: memA, section: 'payment-history' }),
  }));
  assert.match(paymentsSectionHtml, /role="tab"[^>]*aria-selected="true"[^>]*aria-controls="payment-history"/);

  // Case B: Zero linked memberships still renders Contact, Edit, Message, Athlete Profile, and Waiver cards
  const { default: PlayerPageZero } = load('app/owner/players/[id]/page.tsx', {
    ...nextMocks,
    '@/lib/ownerAccess': { requireOwnerContext: async () => ({ client: mockClient, tenantId }) },
    '@/lib/supabase/serviceClient': { createServiceClient: () => mockClient },
    '@/lib/supabase/playerProfile': {
      getScopedPlayer: async () => ({
        kid: { id: kidId, family_id: familyId, first_name: 'Jamie', last_name: 'Lee', age_group: '10U', birthday: '2016-04-01', sport_type: 'softball', competition_level: 'Rec' },
        family: { id: familyId, parent_first_name: 'Taylor', parent_last_name: 'Lee', parent_email: 'taylor@example.com', parent_phone: '555-0200' },
        memberships: [],
      }),
    },
    '@/lib/supabase/ownerQueries': {
      getMemberDetail: async () => null,
      getBookingFormOptions: async () => ({ coaches: [], sessionTypes: [], locations: [] }),
      getPlayerCoachingHistory: async () => ({ total: 0, rows: [] }),
    },
    '@/components/player-videos/PlayerVideosLibrary': { PlayerVideosLibrary: () => React.createElement('div', null, 'Videos library') },
    '../../members/[id]/MemberDetailContent': detailModule,
  });

  const zeroHtml = renderToStaticMarkup(await PlayerPageZero({
    params: Promise.resolve({ id: kidId }),
    searchParams: Promise.resolve({}),
  }));

  assert.doesNotMatch(zeroHtml, /aria-label="Switch membership or package"/);
  assert.match(zeroHtml, /Jamie Lee/);
  assert.match(zeroHtml, /No linked memberships/);
  assert.match(zeroHtml, /Contact/);
  assert.match(zeroHtml, /Taylor Lee/);
  assert.match(zeroHtml, /taylor@example\.com/);
  assert.match(zeroHtml, /Membership Agreement/);
  assert.match(zeroHtml, /Athlete Profile/);
  assert.match(zeroHtml, />Message</);
  assert.match(zeroHtml, />Edit</);
});

test('getPlayerCoachingHistory enriches missing actual_coach_name with scheduled_coach_name from bookings', async () => {
  const { getPlayerCoachingHistory } = load('lib/supabase/ownerQueries.ts');
  const mockSupabase = {
    rpc: async () => ({
      data: {
        total: 2,
        rows: [
          { id: 'b1', kid_name: 'Alex', scheduled_start: '2026-12-18T15:00:00Z', scheduled_end: '2026-12-18T16:00:00Z', actual_coach_name: 'Coach Real', type_name: 'Hitting', status: 'completed', rating: 5 },
          { id: 'b2', kid_name: 'Alex', scheduled_start: '2026-12-17T15:00:00Z', scheduled_end: '2026-12-17T16:00:00Z', actual_coach_name: null, type_name: 'Hitting', status: 'completed', rating: null },
        ],
      },
      error: null,
    }),
    from(table) {
      assert.equal(table, 'bookings');
      return {
        select() { return this; },
        in(col, ids) {
          assert.equal(col, 'id');
          assert.deepEqual(ids, ['b2']);
          return Promise.resolve({
            data: [{ id: 'b2', coaches: { first_name: 'Dana', last_name: 'Coach' } }],
            error: null,
          });
        },
      };
    },
  };

  const result = await getPlayerCoachingHistory(mockSupabase, 'kid-1', 1);
  assert.equal(result.rows[0].actual_coach_name, 'Coach Real');
  assert.equal(result.rows[1].actual_coach_name, null);
  assert.equal(result.rows[1].scheduled_coach_name, 'Dana Coach');
});

test('No native confirm() dialogs remain on member detail or video library, and PlayerVideosLibrary has ConfirmDialog, aria-pressed, and delete guard', () => {
  const memberSrc = fs.readFileSync(path.join(ROOT, 'app/owner/members/[id]/MemberDetailContent.tsx'), 'utf8');
  const videoSrc = fs.readFileSync(path.join(ROOT, 'components/player-videos/PlayerVideosLibrary.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'app/globals.css'), 'utf8');

  assert.doesNotMatch(memberSrc, /\bconfirm\(/);
  assert.match(memberSrc, /ConfirmDialog/);

  assert.doesNotMatch(videoSrc, /\bconfirm\(/);
  assert.match(videoSrc, /ConfirmDialog/);
  assert.match(videoSrc, /aria-pressed=\{selected\.includes\(video\.id\)\}/);
  assert.match(videoSrc, /deletingIdsRef/);

  assert.match(cssSrc, /\.member-detail-layout/);
  assert.match(cssSrc, /\.member-detail-kpi-grid/);
  assert.match(cssSrc, /\.member-modal-grid-2/);
  assert.match(cssSrc, /\.member-package-switcher/);
  assert.match(cssSrc, /#lesson-history/);
});

test('MemberDetailContent renders live Best Velo, Homework KPIs, Re-Eval distance & enabled Log Re-Eval button, and persisted Message History', () => {
  const { MemberDetailContent } = load('app/owner/members/[id]/MemberDetailContent.tsx', nextMocks);
  const member = makeMember({
    bestVeloMph: 78.4,
    homeworkCompleted: 4,
    homeworkTotal: 5,
    measurements: [
      { id: 'session:s1', recordedOn: '2026-12-18T12:00:00Z', averageEv: 68.5, peakEv: 78.4, avgDistanceFt: 245, unit: 'mph', source: 'manual' },
    ],
    measurementCount: 1,
    daysSinceLastMeasurement: 2,
    messageHistory: [
      {
        id: 'admin:e1',
        channel: 'email',
        date: 'Dec 19, 2026',
        dateIso: '2026-12-19T14:00:00Z',
        subject: 'Great progress this week',
        body: 'Alex hit a new peak exit velocity today.',
        sender: 'coach@facility.com',
        direction: 'out',
      },
      {
        id: 'crm:t1:m1',
        channel: 'sms',
        date: 'Dec 18, 2026',
        dateIso: '2026-12-18T10:00:00Z',
        body: 'See you at 4pm!',
        sender: 'Staff',
        direction: 'out',
      },
    ],
  });

  const html = renderToStaticMarkup(
    React.createElement(MemberDetailContent, {
      member,
      bookingOptions: { coaches: [], sessionTypes: [], locations: [] },
    }),
  );

  // Live KPI values
  assert.match(html, />78\.4 mph</);
  assert.match(html, />4\/5</);
  assert.match(html, /80% completed/);

  // Re-Eval distance and enabled Log Re-Eval button
  assert.match(html, />245 ft</);
  assert.match(html, /<button[^>]*>Log Re-Eval<\/button>/);
  assert.doesNotMatch(html, /<button[^>]*disabled=""[^>]*>Log Re-Eval<\/button>/);

  // Persisted Email Message History rendered by default on Email tab
  assert.match(html, /Great progress this week/);
  assert.match(html, /Alex hit a new peak exit velocity today\./);
  assert.match(html, /Sent by: coach@facility\.com/);
});

test('Stripe activation compensating cancel uses DELETE /v1/subscriptions/:id with Stripe-Account header', () => {
  const activateSrc = fs.readFileSync(path.join(ROOT, 'app/api/memberships/activate/route.ts'), 'utf8');
  assert.doesNotMatch(activateSrc, /\/v1\/subscriptions\/[^`]*\/cancel/);
  assert.match(activateSrc, /method:\s*'DELETE'/);
  assert.match(activateSrc, /headers\['Stripe-Account'\]\s*=\s*stripeAccountId/);
});

test('Cancel Membership and Reactivate Membership are available across non-Stripe, OTC, paused, and cancelled states', () => {
  const { MemberDetailContent } = load('app/owner/members/[id]/MemberDetailContent.tsx', nextMocks);

  // 1. Active EFT membership with no Stripe subscription yet -> shows Start & Link Recurring Billing and Cancel Membership
  const noStripeHtml = renderToStaticMarkup(
    React.createElement(MemberDetailContent, {
      member: makeMember({ status: 'active', planType: 'eft', stripeSubscriptionId: null, subscriptionStatus: 'none' }),
      bookingOptions: { coaches: [], sessionTypes: [], locations: [] },
    }),
  );
  assert.match(noStripeHtml, />Start &amp; Link Recurring Billing</);
  assert.match(noStripeHtml, />Cancel Membership</);

  // 1b. Pending EFT membership -> shows Activate & Start Billing
  const pendingEftHtml = renderToStaticMarkup(
    React.createElement(MemberDetailContent, {
      member: makeMember({ status: 'pending_enrollment', planType: 'eft', stripeSubscriptionId: null, subscriptionStatus: 'none' }),
      bookingOptions: { coaches: [], sessionTypes: [], locations: [] },
    }),
  );
  assert.match(pendingEftHtml, />Activate &amp; Start Billing</);

  // 2. Active OTC pack -> shows Cancel Membership (without EFT Activate & Start Billing)
  const otcHtml = renderToStaticMarkup(
    React.createElement(MemberDetailContent, {
      member: makeMember({ status: 'active', planType: 'otc', stripeSubscriptionId: null, subscriptionStatus: 'none' }),
      bookingOptions: { coaches: [], sessionTypes: [], locations: [] },
    }),
  );
  assert.match(otcHtml, />Cancel Membership</);
  assert.doesNotMatch(otcHtml, />Activate &amp; Start Billing</);

  // 3. Cancelled membership (even without Stripe subscription) -> shows Reactivate Membership
  const cancelledHtml = renderToStaticMarkup(
    React.createElement(MemberDetailContent, {
      member: makeMember({ status: 'cancelled', planType: 'eft', stripeSubscriptionId: null, subscriptionStatus: 'none' }),
      bookingOptions: { coaches: [], sessionTypes: [], locations: [] },
    }),
  );
  assert.match(cancelledHtml, />Reinstate Membership</);
  assert.doesNotMatch(cancelledHtml, />Cancel Membership</);

  // 4. Paused membership -> still renders Subscription section with Cancel Membership
  const pausedHtml = renderToStaticMarkup(
    React.createElement(MemberDetailContent, {
      member: makeMember({ status: 'paused', planType: 'eft', stripeSubscriptionId: 'sub_paused', subscriptionStatus: 'paused' }),
      bookingOptions: { coaches: [], sessionTypes: [], locations: [] },
    }),
  );
  assert.match(pausedHtml, />Cancel Membership</);
});

test('EnrollContent View Member routes via playerHref(kidId, membershipId) and never passes familyId to /owner/members/:id', () => {
  const enrollSrc = fs.readFileSync(path.join(ROOT, 'app/(kiosk)/owner/enroll/EnrollContent.tsx'), 'utf8');
  assert.doesNotMatch(enrollSrc, /\/owner\/members\/\$\{enrollmentIds\.familyId\}/);
  assert.match(enrollSrc, /playerHref\(\{\s*kidId:\s*enrollmentIds\?\.kidId,\s*membershipId:\s*enrollmentIds\?\.membershipId,/);
});

test('Activity Timeline frames recent highlights with tighter default limit and direct ledger links', () => {
  const { MemberDetailContent } = load('app/owner/members/[id]/MemberDetailContent.tsx', nextMocks);
  const timeline = Array.from({ length: 10 }, (_, idx) => ({
    id: `evt-${idx + 1}`,
    kind: idx % 2 === 0 ? 'booking' : 'payment',
    category: idx % 2 === 0 ? 'booking' : 'payment',
    dateIso: `2026-12-${String(20 - idx).padStart(2, '0')}T15:00:00Z`,
    dateLabel: `Dec ${20 - idx}, 2026`,
    title: `Activity Item ${idx + 1}`,
    subtitle: 'Recorded highlight',
    status: idx % 2 === 0 ? 'completed' : 'paid',
  }));
  const html = renderToStaticMarkup(React.createElement(MemberDetailContent, {
    member: makeMember({ timeline }),
    bookingOptions: { coaches: [], sessionTypes: [], locations: [] },
  }));

  assert.match(html, /Recent cross-channel highlights across sessions, payments, membership changes, and CRM\./);
  assert.match(html, /href="#lesson-history"[^>]*>Full session history/);
  assert.match(html, /href="#payment-history"[^>]*>Full payment history/);
  assert.match(html, /Activity Item 6/);
  assert.doesNotMatch(html, /Activity Item 7/);
  assert.match(html, /Show more \(4 remaining\)/);
});

test('PlayerDetailTabs resolves hashes/search params and switches tabs via clicks, hashchange, and in-page anchor links', async () => {
  const { JSDOM } = require('jsdom');
  const { createRoot } = require('react-dom/client');
  const { act } = React;
  const {
    PlayerDetailTabs,
    resolvePlayerTabFromHash,
    resolvePlayerTabFromSearchParams,
  } = load('app/owner/players/[id]/PlayerDetailTabs.tsx', nextMocks);

  assert.equal(resolvePlayerTabFromHash('#player-details'), 'profile');
  assert.equal(resolvePlayerTabFromHash('#player-videos'), 'videos');
  assert.equal(resolvePlayerTabFromHash('#lesson-history'), 'sessions');
  assert.equal(resolvePlayerTabFromHash('#package-history'), 'packages');
  assert.equal(resolvePlayerTabFromHash('#payment-history'), 'payments');
  assert.equal(resolvePlayerTabFromHash('#unknown'), null);

  assert.equal(resolvePlayerTabFromSearchParams({ section: 'package-history' }), 'packages');
  assert.equal(resolvePlayerTabFromSearchParams({ lessonsPage: '2' }), 'sessions');
  assert.equal(resolvePlayerTabFromSearchParams({ paymentsPage: '3' }), 'payments');
  assert.equal(resolvePlayerTabFromSearchParams({}), 'profile');

  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/owner/players/11111111-1111-4111-8111-111111111111#payment-history',
  });
  const globals = ['window', 'document', 'HTMLElement', 'Node', 'Event', 'HashChangeEvent', 'MouseEvent', 'KeyboardEvent', 'IS_REACT_ACT_ENVIRONMENT'];
  const prior = {};
  for (const key of globals) prior[key] = Object.getOwnPropertyDescriptor(globalThis, key);

  let root = null;
  try {
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    globalThis.HTMLElement = dom.window.HTMLElement;
    globalThis.Node = dom.window.Node;
    globalThis.Event = dom.window.Event;
    globalThis.HashChangeEvent = dom.window.HashChangeEvent;
    globalThis.MouseEvent = dom.window.MouseEvent;
    globalThis.KeyboardEvent = dom.window.KeyboardEvent;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    dom.window.scrollTo = () => {};

    root = createRoot(dom.window.document.getElementById('root'));
    await act(async () => {
      root.render(React.createElement(PlayerDetailTabs, {
        playerName: 'Alex Rivera',
        initialTab: 'profile',
        counts: { sessions: 12, packages: 2, payments: 5 },
        panels: {
          profile: React.createElement('div', null,
            React.createElement('a', { href: '#lesson-history', id: 'kpi-sessions-link' }, 'Sessions Done'),
            React.createElement('a', { href: '#payment-history', id: 'timeline-payments-link' }, 'Full payment history'),
          ),
          videos: React.createElement('div', null, 'Videos content'),
          sessions: React.createElement('div', null, 'Sessions content'),
          packages: React.createElement('div', null, 'Packages content'),
          payments: React.createElement('div', null, 'Payments content'),
        },
      }));
    });

    const tab = id => dom.window.document.getElementById(id);
    const panel = id => dom.window.document.getElementById(id);

    // 1. Initial mount honors #payment-history hash
    assert.equal(tab('player-tab-payments').getAttribute('aria-selected'), 'true');
    assert.equal(panel('payment-history').hidden, false);
    assert.equal(panel('player-details').hidden, true);

    // 2. Clicking Profile tab activates Profile panel and updates hash
    await act(async () => { tab('player-tab-profile').click(); });
    assert.equal(tab('player-tab-profile').getAttribute('aria-selected'), 'true');
    assert.equal(panel('player-details').hidden, false);
    assert.equal(panel('payment-history').hidden, true);
    assert.equal(dom.window.location.hash, '#player-details');

    // 3. Clicking the Sessions Done KPI link inside Profile switches to Session history tab
    await act(async () => { dom.window.document.getElementById('kpi-sessions-link').click(); });
    assert.equal(tab('player-tab-sessions').getAttribute('aria-selected'), 'true');
    assert.equal(panel('lesson-history').hidden, false);
    assert.equal(panel('player-details').hidden, true);
    assert.equal(dom.window.location.hash, '#lesson-history');

    // 4. External hashchange event to #package-history activates Package history tab
    await act(async () => {
      dom.window.location.hash = '#package-history';
      dom.window.dispatchEvent(new dom.window.HashChangeEvent('hashchange'));
    });
    assert.equal(tab('player-tab-packages').getAttribute('aria-selected'), 'true');
    assert.equal(panel('package-history').hidden, false);
    assert.equal(panel('lesson-history').hidden, true);

    // 5. Clicking back to Profile then clicking Activity Timeline's payment link switches to Payment history
    await act(async () => { tab('player-tab-profile').click(); });
    await act(async () => { dom.window.document.getElementById('timeline-payments-link').click(); });
    assert.equal(tab('player-tab-payments').getAttribute('aria-selected'), 'true');
    assert.equal(panel('payment-history').hidden, false);
    assert.equal(dom.window.location.hash, '#payment-history');
  } finally {
    if (root) await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of Object.entries(prior)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
