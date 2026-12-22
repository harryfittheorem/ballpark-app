// Future-dated membership pauses (acceptance C8): "pause <member> from
// tomorrow for a week, then resume it" must work identically through external
// MCP and Ask or jump. The agent tools run for real; dispatch hands the request
// to the real pause/resume route handlers with sign-in stubbed, against an
// in-memory database.
const { test, beforeEach } = require('node:test');
const ownerScope = require('./helpers/owner-scope-passthrough.cjs');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request.startsWith('@/')) {
    const base = path.join(root, request.slice(2));
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return resolve.call(this, request, ...rest);
};

process.env.ASSISTANT_ANTHROPIC_API_KEY = 'test-key-not-real';
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://supabase.example';

const TENANT = 'tenant-1';
const MEMBERSHIP = '33333333-3333-4333-8333-333333333333';
const KID = '55555555-5555-4555-8555-555555555555';

// Sign-in stubs: the owner's session, as the delegated agent session provides it.
const jwt = payload => `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.y`;
const session = { access_token: jwt({ app_role: 'owner', tenant_id: TENANT }), user: { id: 'user-1', email: 'owner@example.test' } };
function stub(request, exports) {
  const file = Module._resolveFilename(request, module);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
for (const [id, exports] of Object.entries(ownerScope)) stub(id, exports);
stub('@/lib/ownerAccess', { requireOwnerContext: async () => ({ tenantId: TENANT, user: session.user, session, client: null }) });
stub('@/lib/supabase/requestAuth', { getRequestAuth: async () => auth });
let auth = { user: session.user, session, client: null };

const { NextRequest } = require('next/server');
const serviceClient = require('../lib/supabase/serviceClient.ts');
const dispatchModule = require('../lib/agent/dispatch.ts');
const { callAgentTool, agentCallReply } = require('../lib/agent/tools.ts');
const { askAssistant } = require('../lib/assistant/agent.ts');
const { describePause } = require('../lib/assistant/tools.ts');
const pause = require('../lib/owner/membershipPause.ts');
const pauseRoute = require('../app/api/owner/memberships/pause/route.ts');
const resumeRoute = require('../app/api/memberships/resume/route.ts');
// Agent calls are scoped to the person's live, assigned locations.
const SITE = { id: 'location-1', name: 'Test Club', tenantId: TENANT, tenantName: 'Test Tenant' };
require('../lib/agent/accessContext.ts').liveAccess = async () => ({ effectiveRole: 'owner', tenantId: TENANT, coachId: null, email: 'owner@example.test', locations: [SITE], tenantWide: true });

const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const TODAY = pause.pauseToday();
const TOMORROW = addDays(TODAY, 1);
const NEXT_WEEK = addDays(TOMORROW, 7);

function fakeDb() {
  const tables = { agent_operations: [], agent_grants: [], agent_clients: [], membership_admin_events: [], memberships: [], families: [{ id: 'family-1', tenant_id: TENANT, primary_location_id: 'location-1' }], kids: [{ id: KID, first_name: 'Pause MCP Test', last_name: 'Do Not Bill' }] };
  function query(table) {
    tables[table] ??= [];
    const filters = [];
    let op = 'select', patch = null, inserted = null;
    const withJoins = r => table === 'memberships' ? { ...r, kids: tables.kids.find(k => k.id === r.kid_id) ?? null, families: null } : r;
    const api = {
      select() { return api; },
      insert(row) {
        op = 'insert';
        const dup = table === 'agent_operations' && tables[table].some(r => r.actor_user_id === row.actor_user_id && r.idempotency_key === row.idempotency_key);
        if (!dup) { inserted = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...row }; tables[table].push(inserted); }
        else inserted = { duplicate: true };
        return api;
      },
      update(values) { op = 'update'; patch = values; return api; },
      eq(k, v) { filters.push(r => r[k] === v); return api; },
      neq(k, v) { filters.push(r => r[k] !== v); return api; },
      gt(k, v) { filters.push(r => r[k] != null && r[k] > v); return api; },
      in(k, vs) { filters.push(r => vs.includes(r[k])); return api; },
      is(k, v) { filters.push(r => (r[k] ?? null) === v); return api; },
      or() { return api; },
      order() { return api; }, limit() { return api; },
      then(res, rej) { return Promise.resolve(run()).then(res, rej); },
      single() { return Promise.resolve(run(true)); },
      maybeSingle() { return Promise.resolve(run(true)); },
    };
    function run(one) {
      if (op === 'insert') return inserted.duplicate ? { data: null, error: { code: '23505' } } : { data: inserted, error: null };
      const found = tables[table].filter(r => filters.every(f => f(r)));
      if (op === 'update') found.forEach(r => Object.assign(r, patch));
      const rows = found.map(withJoins);
      return { data: one ? rows[0] ?? null : rows, error: null };
    }
    return api;
  }
  return { tables, client: { from: query } };
}

let db, edgeCalls;
beforeEach(() => { auth = { user: session.user, session, client: null }; });
const membership = () => db.tables.memberships[0];
beforeEach(() => {
  db = fakeDb();
  edgeCalls = [];
  db.tables.memberships.push({ id: MEMBERSHIP, tenant_id: TENANT, kid_id: KID, family_id: 'family-1', plan_name: 'Monthly', plan_type: 'eft', status: 'active', pause_start: null, pause_end: null, paused_at: null });
  serviceClient.createServiceClient = () => db.client;
  // Dispatch runs the real route handlers; the resume-membership Edge Function is stubbed.
  dispatchModule.dispatch = async (origin, method, p, body) => {
    const mod = { '/api/owner/memberships/pause': pauseRoute, '/api/memberships/resume': resumeRoute }[p];
    if (!mod) return { status: 404, body: { error: 'not routed in this test' } };
    const modelFetch = global.fetch;
    global.fetch = async (url) => {
      edgeCalls.push(String(url));
      const m = membership();
      if (m.status !== 'paused') return { ok: false, status: 409, json: async () => ({ error: { code: 'not_paused', message: 'Membership is not paused' } }) };
      Object.assign(m, { status: 'active', pause_start: null, pause_end: null, paused_at: null });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };
    try {
      const response = await mod[method](new NextRequest(`${origin}${p}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
      return { status: response.status, body: await response.json() };
    } finally { global.fetch = modelFetch; }
  };
});

const ctxFor = role => ({ userId: 'user-1', email: `${role}@example.test`, role, effectiveRole: role, tenantId: TENANT, userClient: null, coachId: null, isStaff: false, allowedLocations: [SITE], effectiveLocationIds: [SITE.id], tenantWide: true, network: false });
function mcpContext() {
  const grant = { id: crypto.randomUUID(), clientId: 'external-client', clientName: 'External agent', userId: 'user-1', tenantId: TENANT, label: 'External agent', capabilityGroups: null, locationIds: null, limits: {}, stopped: false, expiresAt: null };
  db.tables.agent_grants.push({ id: grant.id, client_id: 'external-client', user_id: 'user-1', tenant_id: TENANT, label: grant.label, capability_groups: null, limits: {}, stopped_at: null, revoked_at: null });
  return { ctx: ctxFor('owner'), grant, origin: 'https://club.example' };
}
const parse = text => { try { return JSON.parse(text); } catch { return text; } };
const viaMcp = async (name, args) => { const r = agentCallReply(await callAgentTool(mcpContext(), name, args)); return { isError: r.isError, out: parse(r.text) }; };
async function viaAsk(name, args) {
  let step = 0, toolResult = null;
  const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    if (step === 1) toolResult = body.messages.at(-1).content.find(c => c.tool_use_id === 'call-1');
    const content = step++ === 0
      ? [{ type: 'tool_use', id: 'call-1', name, input: args }]
      : [{ type: 'tool_use', id: 'fin', name: 'final_answer', input: { answer: 'ok', confident: true } }];
    return { ok: true, status: 200, json: async () => ({ content, stop_reason: 'tool_use' }) };
  };
  try {
    await askAssistant(ctxFor('owner'), 'do it', [], 'https://club.example', { store: { getAll: () => [], set() {} } });
    return { isError: toolResult.is_error, out: parse(toolResult.content) };
  } finally { global.fetch = realFetch; }
}

// ── Pure rules ──
test('a future start date schedules the pause; today or earlier pauses now', () => {
  const row = { id: 'm', status: 'active', pause_start: null };
  assert.equal(pause.checkPauseRequest(row, TOMORROW, NEXT_WEEK, TODAY), 'scheduled');
  assert.equal(pause.checkPauseRequest(row, TODAY, NEXT_WEEK, TODAY), 'immediate');
  assert.deepEqual(pause.pauseUpdate('scheduled', TOMORROW, NEXT_WEEK), { pause_start: TOMORROW, pause_end: NEXT_WEEK, paused_at: null });
  assert.equal(pause.pauseUpdate('immediate', TODAY, NEXT_WEEK).status, 'paused');
  assert.throws(() => pause.checkPauseRequest(row, TOMORROW, TOMORROW, TODAY), /after the pause start/);
  assert.throws(() => pause.checkPauseRequest({ ...row, status: 'paused' }, TOMORROW, null, TODAY), /already paused/);
  assert.throws(() => pause.checkPauseRequest({ ...row, pause_start: TOMORROW }, addDays(TOMORROW, 3), null, TODAY), /already has a pause scheduled/);
  assert.throws(() => pause.checkPauseRequest({ ...row, status: 'cancelled' }, TOMORROW, null, TODAY), /cancelled/);
  for (const status of ['pending_enrollment', 'payment_overdue']) {
    assert.throws(() => pause.checkPauseRequest({ ...row, status }, TOMORROW, null, TODAY), /Only active memberships/, status);
  }
  assert.throws(() => pause.checkPauseRequest({ ...row, pause_start: TODAY }, TOMORROW, null, TODAY), /already has a pause scheduled/, 'start date reached before the daily job ran');
  assert.equal('status' in pause.pauseUpdate('scheduled', TOMORROW, null), false, 'scheduling never changes status');
});

test('member detail reports scheduled, active and no pause plainly', () => {
  assert.equal(describePause('active', TOMORROW, NEXT_WEEK).state, 'scheduled');
  assert.equal(describePause('at-risk', TOMORROW, NEXT_WEEK).state, 'scheduled');
  assert.equal(describePause('paused', TODAY, NEXT_WEEK).state, 'paused');
  assert.equal(describePause('active', null, null).state, 'none');
});

// ── C8 on both surfaces ──
for (const [surface, call] of [['external MCP', viaMcp], ['Ask or jump', viaAsk]]) {
  test(`C8 via ${surface}: pause from tomorrow for a week, then resume`, async () => {
    const paused = await call('pause_membership', { membershipId: MEMBERSHIP, startDate: TOMORROW, resumeDate: NEXT_WEEK, idempotencyKey: `${surface}-pause` });
    assert.equal(paused.isError, false, JSON.stringify(paused.out));
    assert.equal(paused.out.status, 'succeeded');
    assert.deepEqual({ status: membership().status, start: membership().pause_start, end: membership().pause_end }, { status: 'active', start: TOMORROW, end: NEXT_WEEK }, 'access continues until the start date');

    const resumed = await call('resume_membership', { membershipId: MEMBERSHIP, idempotencyKey: `${surface}-resume` });
    assert.equal(resumed.isError, false, JSON.stringify(resumed.out));
    assert.equal(resumed.out.status, 'succeeded');
    assert.deepEqual({ status: membership().status, start: membership().pause_start, end: membership().pause_end }, { status: 'active', start: null, end: null });
    assert.equal(edgeCalls.length, 0, 'cancelling a scheduled pause needs no Stripe change');
  });

  test(`immediate pause and resume via ${surface}`, async () => {
    const paused = await call('pause_membership', { membershipId: MEMBERSHIP, resumeDate: NEXT_WEEK, idempotencyKey: `${surface}-now` });
    assert.equal(paused.out.status, 'succeeded', JSON.stringify(paused.out));
    assert.equal(membership().status, 'paused');
    assert.equal(membership().pause_start, TODAY);
    const resumed = await call('resume_membership', { membershipId: MEMBERSHIP, idempotencyKey: `${surface}-now-resume` });
    assert.equal(resumed.out.status, 'succeeded', JSON.stringify(resumed.out));
    assert.equal(membership().status, 'active');
    assert.equal(edgeCalls.length, 1, 'an active pause still resumes through the Edge Function (Stripe)');
  });
}

test('past start dates and a second pause are refused the same way on both surfaces', async () => {
  const past = await viaMcp('pause_membership', { membershipId: MEMBERSHIP, startDate: addDays(TODAY, -2), idempotencyKey: 'past' });
  assert.equal(past.isError, true);
  assert.match(JSON.stringify(past.out), /cannot be in the past/);
  await viaMcp('pause_membership', { membershipId: MEMBERSHIP, startDate: TOMORROW, idempotencyKey: 'first' });
  const again = await viaAsk('pause_membership', { membershipId: MEMBERSHIP, startDate: addDays(TOMORROW, 2), idempotencyKey: 'second' });
  assert.equal(again.isError, true);
  assert.match(JSON.stringify(again.out), /already has a pause scheduled/);
  assert.equal(membership().pause_start, TOMORROW, 'the original schedule is untouched');
});

test('pausing an overdue or pending membership leaves it unchanged', async () => {
  for (const status of ['payment_overdue', 'pending_enrollment']) {
    membership().status = status;
    const r = await viaMcp('pause_membership', { membershipId: MEMBERSHIP, startDate: TOMORROW, idempotencyKey: `blocked-${status}` });
    assert.equal(r.isError, true, status);
    const direct = await pauseRoute.POST(new NextRequest('https://club.example/api/owner/memberships/pause', { method: 'POST', body: JSON.stringify({ membershipId: MEMBERSHIP, pauseStartDate: TOMORROW }) }));
    assert.equal(direct.status, 422, status);
    assert.equal(membership().status, status, 'never flipped to active');
    assert.equal(membership().pause_start, null);
  }
});

test('resume without a verified sign-in is refused before any data is read', async () => {
  membership().pause_start = TOMORROW;
  auth = { user: null, session, client: null };
  const res = await resumeRoute.POST(new NextRequest('https://club.example/api/memberships/resume', { method: 'POST', body: JSON.stringify({ membership_id: MEMBERSHIP }) }));
  assert.equal(res.status, 401);
  assert.equal(membership().pause_start, TOMORROW, 'scheduled pause untouched');
});

test('resume refuses a membership with no pause', async () => {
  const r = await viaMcp('resume_membership', { membershipId: MEMBERSHIP, idempotencyKey: 'nothing' });
  assert.equal(r.isError, true);
  assert.match(JSON.stringify(r.out), /no pause to resume or cancel/);
});

test('the daily job starts scheduled pauses and pauses Stripe collection', () => {
  const src = fs.readFileSync(path.join(root, '../supabase/functions/resume-paused-memberships/index.ts'), 'utf8');
  assert.match(src, /\.eq\('status', 'active'\)\s*\.not\('pause_start', 'is', null\)\s*\.lte\('pause_start', todayStr\)/);
  assert.match(src, /pause_collection\[behavior\]': 'void'/);
  assert.match(src, /status: 'paused', paused_at/);
  assert.match(src, /startScheduledPauses\(supabase, stripeKey, todayStr\)[\s\S]*\.eq\('status', 'paused'\)\s*\.lte\('pause_end', todayStr\)/, 'scheduled pauses start before overdue pauses resume');
});

// ── Immediate owner pauses stop Stripe billing ──
const FAMILY = 'family-1';
const LOCATION = 'location-1';
async function pauseDirect(body, stripeReply = { ok: true, status: 200, json: async () => ({ id: 'sub_123' }) }) {
  const stripeCalls = [];
  const realFetch = global.fetch;
  const realKey = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = 'sk_test_not_real';
  global.fetch = async (url, init) => { stripeCalls.push({ url: String(url), init }); return stripeReply; };
  try {
    const res = await pauseRoute.POST(new NextRequest('https://club.example/api/owner/memberships/pause', { method: 'POST', body: JSON.stringify({ membershipId: MEMBERSHIP, ...body }) }));
    return { status: res.status, body: await res.json(), stripeCalls };
  } finally {
    global.fetch = realFetch;
    if (realKey === undefined) delete process.env.STRIPE_SECRET_KEY; else process.env.STRIPE_SECRET_KEY = realKey;
  }
}
function withSubscription() {
  Object.assign(membership(), { plan_type: 'eft', family_id: FAMILY, stripe_subscription_id: 'sub_123' });
  db.tables.families = [{ id: FAMILY, tenant_id: TENANT, primary_location_id: LOCATION }];
  db.tables.locations = [{ id: LOCATION, stripe_account_id: 'acct_location' }];
}

test('immediate EFT pause voids Stripe collection on the platform account until the resume date', async () => {
  withSubscription();
  const r = await pauseDirect({ pauseStartDate: TODAY, expectedResumeDate: NEXT_WEEK });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.stripeCalls.length, 1);
  const call = r.stripeCalls[0];
  assert.equal(call.url, 'https://api.stripe.com/v1/subscriptions/sub_123');
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers['Stripe-Account'], undefined);
  const form = new URLSearchParams(call.init.body);
  assert.equal(form.get('pause_collection[behavior]'), 'void');
  assert.equal(form.get('pause_collection[resumes_at]'), String(Date.parse(`${NEXT_WEEK}T00:00:00Z`) / 1000));
  assert.deepEqual({ status: membership().status, start: membership().pause_start, end: membership().pause_end }, { status: 'paused', start: TODAY, end: NEXT_WEEK });
});

test('immediate OTC pause (no subscription) skips Stripe', async () => {
  Object.assign(membership(), { plan_type: 'otc', family_id: FAMILY, stripe_subscription_id: null });
  const r = await pauseDirect({ pauseStartDate: TODAY, expectedResumeDate: NEXT_WEEK });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.stripeCalls.length, 0);
  assert.equal(membership().status, 'paused');
});

test('a Stripe failure leaves the membership unpaused and explains why', async () => {
  withSubscription();
  const r = await pauseDirect({ pauseStartDate: TODAY, expectedResumeDate: NEXT_WEEK }, { ok: false, status: 400, json: async () => ({ error: { message: 'No such subscription' } }) });
  assert.equal(r.status, 502);
  assert.match(r.body.error, /Could not pause billing in Stripe.*No such subscription/);
  assert.deepEqual({ status: membership().status, start: membership().pause_start, end: membership().pause_end, at: membership().paused_at }, { status: 'active', start: null, end: null, at: null });
  const events = db.tables.membership_admin_events;
  assert.equal(events.length, 0, 'no pause recorded');
});

test('a scheduled pause with a subscription does not touch Stripe until the daily job starts it', async () => {
  withSubscription();
  const r = await pauseDirect({ pauseStartDate: TOMORROW, expectedResumeDate: NEXT_WEEK });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.stripeCalls.length, 0);
  assert.equal(membership().status, 'active');
});

// Exercise the member-detail button in isolation, passing its actual request to
// the pause handler with the same in-memory database and billing stub as above.
for (const scheduled of [false, true]) {
  const action = scheduled ? 'Schedule Pause' : 'Pause Membership';
  test(`${action} requires a fresh reason and records it in the admin note`, async t => {
    const { JSDOM } = require('jsdom');
    const dom = new JSDOM('<main></main>');
    global.window = dom.window;
    const needsNavigator = !global.navigator;
    if (needsNavigator) global.navigator = dom.window.navigator;
    global.document = dom.window.document;
    global.IS_REACT_ACT_ENVIRONMENT = true;
    const React = require('react');
    const { act } = React;
    const view = require('react-dom/client').createRoot(document.querySelector('main'));
    t.after(() => {
      act(() => view.unmount());
      dom.window.close();
      delete global.window;
      if (needsNavigator) delete global.navigator;
      delete global.document;
      delete global.IS_REACT_ACT_ENVIRONMENT;
    });

    const src = fs.readFileSync(path.join(root, 'app/owner/members/[id]/MemberDetailContent.tsx'), 'utf8');
    const component = src.slice(src.indexOf('function PauseMembershipButton('), src.indexOf('function ReEvalSection('));
    const js = ts.transpileModule(component, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } }).outputText;
    const scope = {
      React, useState: React.useState, brand: {}, fonts: {}, modalLabelStyle: {}, modalInputStyle: {},
      ...require('../lib/owner/membershipLifecycle.ts'), toLocalIsoDate: () => TODAY,
      OButton: 'button', OOverlay: ({ children }) => children,
      fetch: async (url, init) => {
        assert.equal(url, '/api/owner/memberships/pause');
        const result = await pauseDirect(JSON.parse(init.body));
        assert.equal(result.stripeCalls.length, 0);
        return { json: async () => result.body };
      },
    };
    const Button = new Function(...Object.keys(scope), `${js}\nreturn PauseMembershipButton;`)(...Object.values(scope));
    let saved = false;
    act(() => view.render(React.createElement(Button, { membershipId: MEMBERSHIP, onPaused: () => { saved = true; } })));
    const field = id => document.getElementById(`pause-${id}`);
    const buttons = () => Array.from(document.querySelectorAll('button'));
    const submit = () => buttons().at(-1);
    function change(id, value) {
      const input = field(id);
      // Use the native setter so React sees the change as user input.
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value);
      act(() => input.dispatchEvent(new window.Event('change', { bubbles: true })));
    }
    act(() => buttons()[0].click());
    if (scheduled) change('start-date', TOMORROW);
    assert.equal(submit().textContent, action);
    assert.equal(field('reason').required, true);
    assert.equal(field('reason').value, '');
    assert.equal(submit().disabled, true);
    change('reason', 'other');
    assert.equal(field('explanation').required, true);
    assert.equal(submit().disabled, true);
    change('explanation', '   ');
    assert.equal(submit().disabled, true);
    change('explanation', 'Old explanation');
    assert.equal(submit().disabled, false);
    change('reason', 'travel');
    assert.equal(field('explanation'), null);
    change('reason', 'other');
    assert.equal(field('explanation').value, '');
    change('explanation', 'Discard me');
    act(() => buttons().find(b => b.textContent === 'Cancel').click());
    act(() => buttons()[0].click());
    assert.equal(field('reason').value, '');
    assert.equal(submit().disabled, true);
    change('reason', 'other');
    assert.equal(field('explanation').value, '');
    change('explanation', '  Practice conflict  ');
    if (!scheduled) change('reason', 'travel');
    assert.equal(submit().disabled, false);
    await act(async () => submit().click());
    assert.equal(saved, true, document.body.textContent);
    assert.equal(field('reason'), null);
    assert.equal(membership().status, scheduled ? 'active' : 'paused');
    assert.equal(db.tables.membership_admin_events.length, 1);
    const expected = scheduled ? 'Other: Practice conflict' : 'travel';
    assert.ok(db.tables.membership_admin_events[0].note.endsWith(`(reason: ${expected})`));
  });
}
