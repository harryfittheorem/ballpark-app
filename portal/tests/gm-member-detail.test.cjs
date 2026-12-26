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

function load(relPath, mocks = {}, globals = {}) {
  const filename = path.join(ROOT, relPath);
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
          return load(path.relative(ROOT, candidate), mocks, globals);
        }
      }
    }
    if (spec.startsWith('.')) {
      for (const ext of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
        const candidate = path.resolve(dir, spec + ext);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return load(path.relative(ROOT, candidate), mocks, globals);
        }
      }
    }
    return require(spec);
  }

  const sandbox = {
    exports: mod.exports,
    require: scopedRequire,
    module: mod,
    __filename: filename,
    __dirname: dir,
    console,
    process,
    Buffer,
    URL,
    URLSearchParams,
    Request,
    Response,
    Headers,
    fetch: globals.fetch ?? global.fetch,
    setTimeout,
    clearTimeout,
    crypto: global.crypto,
    ...globals,
  };

  vm.runInNewContext(transpiled, sandbox, { filename });
  return mod.exports;
}

const TENANT_ID = '44444444-4444-4444-8444-444444444444';
const FAMILY_ID = '33333333-3333-4333-8333-333333333333';
const KID_ID = '11111111-1111-4111-8111-111111111111';
const MEMBERSHIP_ID = '22222222-2222-4222-8222-222222222222';
const LOCATION_ID = '55555555-5555-4555-8555-555555555555';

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

function makeReq(url, method, body, headers = {}) {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
}

// ── Age groups ───────────────────────────────────────────────────────────────
const GROUPS = ['8U', '10U', '12U', '14U', 'HS', 'College'];

test('mobile edit sheet offers exactly the web and enrollment age groups', () => {
  assert.deepEqual([...load('lib/athleteProfile.ts').AGE_GROUP_OPTIONS], GROUPS);
  assert.deepEqual([...load('../src/owner/athleteProfile.ts').AGE_GROUP_OPTIONS], GROUPS);
  assert.equal(load('../src/owner/memberDetail.ts').AGE_GROUP_OPTIONS, undefined);
  const sheet = fs.readFileSync(path.join(ROOT, '../src/screens/Owner/MemberLifecycleSheets.tsx'), 'utf8');
  assert.match(sheet, /import \{ AGE_GROUP_OPTIONS \} from '@\/owner\/athleteProfile'/);
});

// ── Safe saves on both update endpoints ──────────────────────────────────────
const RAW = 'new row for relation "kids" violates check constraint "kids_age_group_check"';

function updateRoute(kind, failTable) {
  const writes = [];
  const family = { id: FAMILY_ID, parent_email: 'jordan@example.com', parent_user_id: null };
  const row = kind === 'memberships'
    ? { id: MEMBERSHIP_ID, family_id: FAMILY_ID, kid_id: KID_ID, plan_name: 'Unlimited', families: family }
    : { id: KID_ID, family_id: FAMILY_ID, families: family };
  const db = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        single: async () => ({ data: row, error: null }),
        maybeSingle: async () => ({ data: row, error: null }),
        update(patch) {
          writes.push({ table, patch });
          return {
            eq() { return this; },
            then(resolve) { resolve({ error: table === failTable ? { message: RAW } : null }); },
          };
        },
      };
    },
  };
  const route = load(`app/api/owner/${kind === 'memberships' ? 'memberships' : 'players'}/[id]/update/route.ts`, {
    '@/lib/supabase/server': { createClient: async () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) } }) },
    '@/lib/supabase/serviceClient': { createServiceClient: () => db },
    '@/lib/auth': { readAppRole: () => 'owner', readTenantId: () => TENANT_ID },
    '@/lib/memberEmailValidation': { checkMemberEmailAvailability: async ({ email }) => ({ available: true, normalized: email }) },
  }, { console: { error() {} } });
  const id = kind === 'memberships' ? MEMBERSHIP_ID : KID_ID;
  const patch = async (payload) => {
    const res = await route.PATCH(makeReq('https://portal.test/update', 'PATCH', payload), { params: Promise.resolve({ id }) });
    return { status: res.status, json: await res.json() };
  };
  return { patch, writes };
}

for (const kind of ['memberships', 'players']) {
  test(`${kind} update: every listed age group saves; others are refused before any write`, async () => {
    for (const group of GROUPS) {
      const { patch, writes } = updateRoute(kind);
      assert.equal((await patch({ age_group: group })).status, 200);
      assert.equal(writes[0].patch.age_group, group);
    }
    for (const bad of ['7U', '9U', 'Adult', 12]) {
      const { patch, writes } = updateRoute(kind);
      const res = await patch({ parent_first_name: 'Jo', age_group: bad });
      assert.equal(res.status, 422);
      assert.match(res.json.error, /Please choose an age group/);
      assert.equal(writes.length, 0);
    }
  });

  test(`${kind} update: clearing optional fields saves, parent last name as empty text`, async () => {
    for (const cleared of [null, '  ']) {
      const { patch, writes } = updateRoute(kind);
      const res = await patch({ parent_last_name: cleared, parent_phone: cleared, kid_last_name: cleared, birthday: null, sport_type: null, age_group: null });
      assert.equal(res.status, 200);
      const familyWrite = writes.find((w) => w.table === 'families').patch;
      assert.equal(familyWrite.parent_last_name, '');
      assert.equal(familyWrite.parent_phone, null);
      assert.equal(writes.find((w) => w.table === 'kids').patch.age_group, null);
    }
  });

  test(`${kind} update: database error text never reaches the client`, async () => {
    for (const table of ['families', 'kids']) {
      const res = await updateRoute(kind, table).patch({ parent_first_name: 'Jo', kid_first_name: 'Al' });
      assert.equal(res.status, 500);
      assert.doesNotMatch(res.json.error, /constraint|relation|violates/);
      assert.match(res.json.error, /could not be saved/);
    }
  });
}

// ── Activity Timeline and EV Performance parity ──────────────────────────────
test('a paused member’s phone timeline matches what the web page renders', () => {
  const { buildMemberTimeline } = load('lib/owner/member-timeline.ts');
  const { activityTimeline } = load('lib/owner/mobileMemberRecord.ts', {
    '@/lib/supabase/ownerQueries': { getPlayerCoachingHistory: async () => ({}) },
  });
  const adminEvents = [{
    id: 'e1', eventType: 'pause', createdBy: 'gm@example.com', createdAt: '2026-12-10T18:00:00Z',
    note: 'Paused for 1 month (31 days) from 2026-12-10 to 2027-01-10 (reason: injury)',
  }];
  const timeline = buildMemberTimeline({
    limit: 0,
    membership: { id: MEMBERSHIP_ID, planName: 'Unlimited', status: 'paused', startedAt: '2026-06-01T18:00:00Z', pausedAt: '2026-12-10T18:00:00Z' },
    adminEvents,
    bookings: [1, 2, 3, 4, 5].map((n) => ({ id: `b${n}`, scheduledStart: `2026-11-0${n}T18:00:00Z`, status: 'completed' })),
    payments: [{ id: 'p1', amountCents: 24900, status: 'paid', paymentMethod: 'card', createdAt: '2026-12-01T18:00:00Z' }],
  });
  const phone = activityTimeline({ timeline, adminEvents });

  assert.equal(phone.filter((e) => e.subtitle.includes('$249.00')).length, 1);
  assert.equal(phone[0].title, 'Membership paused');
  assert.match(phone[0].subtitle, /^Injury \/ Medical · From .*By gm@example\.com$/);
  assert.ok(phone.some((e) => e.title === 'Membership enrolled'));
  assert.deepEqual([...phone].map((e) => e.id), [...timeline].map((e) => e.id));

  const { MemberDetailContent } = load('app/owner/members/[id]/MemberDetailContent.tsx', nextMocks);
  const html = renderToStaticMarkup(React.createElement(MemberDetailContent, {
    member: {
      id: MEMBERSHIP_ID, kidId: KID_ID, familyId: FAMILY_ID, name: 'Alex Rivera', age: '12U',
      parent: 'Jordan Rivera', parentFirstName: 'Jordan', parentLastName: 'Rivera', parentEmail: 'jordan@example.com',
      program: 'Unlimited', planType: 'eft', status: 'paused', subscriptionStatus: 'paused', engagementScore: 80, churnRisk: 'low',
      mrr: 249, lifetime: 249, joinedDate: 'Jun 2026', recentPayments: [], paymentHistory: [], siblings: [],
      messageHistory: [], scheduledCharges: [], riskReasons: [], adminEvents, timeline,
      measurements: [], measurementCount: 0, pauseStart: '2026-12-10', pauseEnd: '2027-01-10',
    },
  }));
  const decode = (s) => s.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, '\n').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
  const panel = decode(html.slice(html.indexOf('id="activity-timeline-panel"'), html.indexOf('Show more')));
  const rendered = panel.split('\n').map((s) => s.trim()).filter(Boolean);
  let cursor = 0;
  for (const item of phone.slice(0, 6)) {
    const status = item.kind === 'booking' ? ['Completed'] : [];
    for (const text of [item.title, item.categoryLabel, ...status, item.subtitle, item.dateLabel]) {
      const at = rendered.indexOf(text, cursor);
      assert.ok(at >= 0, `web page is missing "${text}" in order`);
      cursor = at + 1;
    }
  }
});

test('timeline filters, counts, first six and show more follow the web rules', () => {
  const { activityView, ACTIVITY_PAGE, ACTIVITY_MORE } = load('../src/owner/profileTimeline.ts');
  const items = Array.from({ length: 20 }, (_, i) => ({ id: String(i), kind: i < 2 ? 'payment' : 'booking' }));
  assert.equal(ACTIVITY_PAGE, 6);
  assert.equal(ACTIVITY_MORE, 10);
  const all = activityView(items, 'all', ACTIVITY_PAGE);
  assert.equal(all.visible.length, 6);
  assert.equal(all.remaining, 14);
  assert.deepEqual({ ...all.counts }, { all: 20, booking: 18, payment: 2, membership: 0, crm: 0 });
  assert.equal(activityView(items, 'payment', ACTIVITY_PAGE).visible.length, 2);
});

test('EV Performance uses the web values and hides without measurements', () => {
  const { evPerformance } = load('../src/owner/memberDetail.ts');
  assert.equal(evPerformance({ measurements: [], measurementCount: 0 }), null);
  assert.deepEqual({ ...evPerformance({
    measurements: [{ averageEv: 68.4, peakEv: 74 }, { averageEv: 65, peakEv: 75.8 }],
    measurementCount: 2,
  }) }, { averageEv: '68.4 mph', bestPeakEv: '75.8 mph', sessions: 2 });
});

test('web offers Resume for a paused member whose pause has no end date', () => {
  const { MemberDetailContent } = load('app/owner/members/[id]/MemberDetailContent.tsx', nextMocks);
  const html = renderToStaticMarkup(React.createElement(MemberDetailContent, {
    member: {
      id: MEMBERSHIP_ID, kidId: KID_ID, familyId: FAMILY_ID, name: 'Alex Rivera', age: '12U',
      parent: 'Jordan Rivera', parentFirstName: 'Jordan', parentLastName: 'Rivera', parentEmail: 'jordan@example.com',
      program: 'Unlimited', planType: 'eft', status: 'paused', subscriptionStatus: 'paused', engagementScore: 80,
      churnRisk: 'low', mrr: 250, lifetime: 250, joinedDate: 'Jun 2026', recentPayments: [], paymentHistory: [],
      siblings: [], messageHistory: [], scheduledCharges: [], riskReasons: [], adminEvents: [], timeline: [],
      measurements: [], measurementCount: 0, pauseStart: '2026-12-08', pauseEnd: null,
    },
  }));
  assert.match(html, /Resume Membership/);
  assert.match(html, /stays paused until someone resumes it/);
});
