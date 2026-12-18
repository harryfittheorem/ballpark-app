// Parity: Ask or jump and external MCP agents run ONE engine.
// Both surfaces list tools from describeAgentTools and run them through
// callAgentTool + agentCallReply (the exact calls /api/mcp tools/list and
// tools/call make). Ask or jump runs in-process with a scripted model; no
// network, database, Stripe or email is reached (dispatch and the service
// client are replaced by recorders).
const { test, beforeEach } = require('node:test');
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

const serviceClient = require('../lib/supabase/serviceClient.ts');
const dispatchModule = require('../lib/agent/dispatch.ts');
const { describeAgentTools, callAgentTool, agentCallReply } = require('../lib/agent/tools.ts');
const { EXTENDED_TOOLS } = require('../lib/agent/extendedTools.ts');
const { askAssistant, modelToolsFor, systemPrompt, MAX_STEPS, previousCalendarMonth, isCutOffAnswer } = require('../lib/assistant/agent.ts');
const { ASK_OR_JUMP_LABEL, ASK_OR_JUMP_SOFTWARE_ID } = require('../lib/agent/askOrJumpPrincipal.ts');

const TENANT = 'tenant-1';
const FAMILY = '11111111-1111-4111-8111-111111111111';
const LOCATION = '22222222-2222-4222-8222-222222222222';
const UNCONNECTED = '44444444-4444-4444-8444-444444444444';
const MEMBERSHIP = '33333333-3333-4333-8333-333333333333';
const saleArgs = { family_id: FAMILY, location_id: LOCATION, items: [{ item_type: 'catalog', product_id: 'p', quantity: 1 }] };

function fakeDb() {
  const tables = {
    agent_operations: [], agent_grants: [], agent_clients: [],
    locations: [
      { id: LOCATION, tenant_id: TENANT, name: 'Clearwater', stripe_account_id: 'acct_test', stripe_onboarding_status: 'connected' },
      { id: UNCONNECTED, tenant_id: TENANT, name: 'Tampa', stripe_account_id: null, stripe_onboarding_status: null },
    ],
  };
  function query(table) {
    tables[table] ??= [];
    const filters = [];
    let op = 'select', patch = null, inserted = null;
    const apply = () => tables[table].filter(r => filters.every(f => f(r)));
    const api = {
      select() { return api; },
      insert(row) {
        op = 'insert';
        const dup = table === 'agent_operations' && tables[table].some(r => r.actor_user_id === row.actor_user_id && r.idempotency_key === row.idempotency_key);
        if (!dup) { inserted = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...row }; tables[table].push(inserted); }
        else inserted = { error: { code: '23505' } };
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
      then(resolve) { resolve(run()); },
      single() { return Promise.resolve(run(true)); },
      maybeSingle() { return Promise.resolve(run(true)); },
    };
    function run(one) {
      if (op === 'insert') return inserted.error ? { data: null, error: inserted.error } : { data: inserted, error: null };
      const found = apply();
      if (op === 'update') found.forEach(r => Object.assign(r, patch));
      return { data: one ? found[0] ?? null : found, error: null };
    }
    return api;
  }
  return { tables, client: { from: query } };
}

const ctxFor = (role, extra = {}) => ({ userId: 'user-1', email: `${role}@example.test`, role, tenantId: role === 'hq' ? null : TENANT, userClient: null, coachId: role === 'coach' ? 'coach-1' : null, isStaff: false, ...extra });

let db, calls;
beforeEach(() => {
  db = fakeDb();
  calls = [];
  serviceClient.createServiceClient = () => db.client;
  respond(() => ({ status: 200, body: { ok: true } }));
});
function respond(fn) {
  dispatchModule.dispatch = async (origin, method, p, body, operationId, ceiling) => { calls.push({ origin, method, path: p, body, operationId, ceiling }); return fn({ method, path: p, body, operationId, ceiling }); };
}

/** An external MCP connection for the same person (the /api/mcp delegated path). */
function mcpContext(role, { groups = null, limits = {} } = {}) {
  const grant = { id: crypto.randomUUID(), clientId: 'external-client', clientName: 'External agent', userId: 'user-1', tenantId: TENANT, label: 'External agent', capabilityGroups: groups, locationIds: null, limits, stopped: false, expiresAt: null };
  db.tables.agent_grants.push({ id: grant.id, client_id: 'external-client', user_id: 'user-1', tenant_id: TENANT, label: grant.label, capability_groups: groups, limits, stopped_at: null, revoked_at: null });
  return { ctx: ctxFor(role), grant, origin: 'https://club.example' };
}
/** What /api/mcp tools/call returns: the same helper Ask or jump uses. */
const mcpCall = async (d, name, args) => agentCallReply(await callAgentTool(d, name, args));

/** Pre-create the person's Ask or jump grant with owner-chosen settings (as the owner agents page would). */
function askGrantSettings({ groups = null, limits = {}, stopped = false, revoked = false } = {}) {
  const client = { id: 'ask-client', client_name: ASK_OR_JUMP_LABEL, redirect_uris: [], software_id: ASK_OR_JUMP_SOFTWARE_ID, created_at: new Date(0).toISOString() };
  if (!db.tables.agent_clients.length) db.tables.agent_clients = [client];
  db.tables.agent_grants.push({ id: crypto.randomUUID(), client_id: db.tables.agent_clients[0].id, user_id: 'user-1', tenant_id: TENANT, label: ASK_OR_JUMP_LABEL, capability_groups: groups, location_ids: null, limits, stopped_at: stopped ? new Date().toISOString() : null, revoked_at: revoked ? new Date().toISOString() : null, expires_at: new Date(Date.now() + 80 * 86_400_000).toISOString(), created_at: new Date().toISOString() });
}

/**
 * Run Ask or jump with a scripted model that calls `name(args)` once and then
 * finishes. Returns the tool_result the engine handed back to the model and
 * the AskResult, plus every model request (to inspect tools and prompt).
 */
async function askWithCall(role, name, args, ctxExtra = {}) {
  const requests = [];
  const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    const content = requests.length === 1
      ? [{ type: 'tool_use', id: 'call-1', name, input: args }]
      : [{ type: 'tool_use', id: 'fin', name: 'final_answer', input: { answer: 'ok', confident: true } }];
    return { ok: true, status: 200, json: async () => ({ content, stop_reason: 'tool_use' }) };
  };
  try {
    const result = await askAssistant(ctxFor(role, ctxExtra), 'do it', [], 'https://club.example', { store: { getAll: () => [], set() {} } });
    const toolResult = requests[1]?.messages.at(-1).content.find(c => c.tool_use_id === 'call-1');
    return { result, toolResult, requests };
  } finally { global.fetch = realFetch; }
}

const strip = rows => rows.map(({ id, grant_id, client_label, created_at, updated_at, completed_at, lease_until, idempotency_key, authorization_basis, ...rest }) => ({
  ...rest,
  // Authority is evaluated the same way; only the connection's id and name differ.
  authority: { mechanism: authorization_basis.mechanism, role: authorization_basis.current_role, tenant: authorization_basis.current_tenant, groups: authorization_basis.capability_groups, limits: authorization_basis.owner_limits },
}));

// ── Tool lists ──
test('assistant and MCP tool lists are identical (names and schemas) for owner, admin, coach and HQ', () => {
  for (const role of ['owner', 'admin', 'coach', 'hq']) {
    const ctx = ctxFor(role);
    const mcp = describeAgentTools(ctx).map(t => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
    const assistant = modelToolsFor(ctx).filter(t => t.name !== 'final_answer').map(({ cache_control, ...t }) => t);
    assert.deepEqual(assistant, mcp, `${role}: same tools, same order, same schemas`);
    assert.ok(mcp.length > 0, role);
  }
  const restricted = describeAgentTools(ctxFor('owner'), ['read']).map(t=>t.name);
  assert.ok(restricted.includes('waivers_list'));
  assert.ok(!restricted.includes('waiver_reminder') && !restricted.includes('waiver_publish_version'));
  const ownerCount = describeAgentTools(ctxFor('owner')).length;
  assert.ok(ownerCount >= 140, `owners get the whole registry (${ownerCount}), nothing dropped`);
  assert.ok(modelToolsFor(ctxFor('owner')).at(-1).cache_control, 'the large tool list is cached between steps');
});

test('the MCP route lists and calls tools through the same helpers the assistant uses', () => {
  const route = fs.readFileSync(path.join(root, 'app/api/mcp/route.ts'), 'utf8');
  assert.match(route, /tools: describeAgentTools\(d\.ctx, d\.grant\.capabilityGroups\)/);
  assert.match(route, /agentCallReply\(await callAgentTool\(d, name, params\.arguments\)\)/);
  const agent = fs.readFileSync(path.join(root, 'lib/assistant/agent.ts'), 'utf8');
  assert.deepEqual(agent.match(/fetch\(/g), ['fetch('], 'the only HTTP call is the model request');
  assert.match(agent, /fetch\(API,/); assert.doesNotMatch(agent, /const API = '[^']*\/api\/mcp/, 'Ask or jump never calls /api/mcp over HTTP');
  assert.doesNotMatch(agent, /toolsFor\(|callTool\(|proposals|continueWith/, 'no assistant-only engine or confirm cards');
  assert.ok(!fs.existsSync(path.join(root, 'lib/assistant/confirmable.ts')), 'browser confirmation allow-list is gone');
  assert.ok(MAX_STEPS >= 16, 'multi-step tasks such as enrolment can finish');
});

test('a newly registered tool appears in Ask or jump with no other change', () => {
  const extra = { name: 'parity_probe_tool', title: 'Parity probe', kind: 'read', group: 'read', description: 'Probe tool registered only by this test.', inputSchema: { type: 'object', properties: { q: { type: 'string' } } }, run: async () => ({ probe: true }) };
  EXTENDED_TOOLS.push(extra);
  try {
    for (const role of ['owner', 'admin', 'coach', 'hq']) {
      assert.ok(describeAgentTools(ctxFor(role)).some(t => t.name === extra.name), `MCP ${role}`);
      const model = modelToolsFor(ctxFor(role)).find(t => t.name === extra.name);
      assert.deepEqual(model?.input_schema, extra.inputSchema, `Ask or jump ${role}`);
    }
  } finally { EXTENDED_TOOLS.splice(EXTENDED_TOOLS.indexOf(extra), 1); }
});

// ── Reads ──
test('the same read gives the same result on both paths', async () => {
  respond(({ path: p }) => p === '/api/owner/families' ? { status: 200, body: [{ id: FAMILY, parent_first_name: 'Pat', kids: [] }] } : { status: 404, body: {} });
  const viaMcp = await mcpCall(mcpContext('owner'), 'list_families', {});
  const viaAsk = await askWithCall('owner', 'list_families', {});
  assert.equal(viaAsk.toolResult.content, viaMcp.text);
  assert.equal(viaAsk.toolResult.is_error, viaMcp.isError);
  assert.deepEqual(JSON.parse(viaMcp.text).families[0].id, FAMILY, 'connectors get an object, never a bare array');
  assert.equal(viaAsk.result.actions.length, 0, 'reads are not reported as changes');
});

// ── Writes ──
test('the same write gives the same ledger status and record on both paths, labelled Ask or jump', async () => {
  respond(() => ({ status: 200, body: { ok: true, status: 'succeeded', order_id: 'o1' } }));
  const args = { ...saleArgs, idempotencyKey: 'parity-sale-1' };
  const viaMcp = await mcpCall(mcpContext('owner'), 'pos_checkout_saved_card', args);
  const viaAsk = await askWithCall('owner', 'pos_checkout_saved_card', { ...args, idempotencyKey: 'parity-sale-2' });
  const mcpOut = JSON.parse(viaMcp.text), askOut = JSON.parse(viaAsk.toolResult.content);
  assert.equal(askOut.status, 'succeeded'); assert.equal(askOut.status, mcpOut.status);
  assert.equal(viaAsk.toolResult.is_error, viaMcp.isError);
  const [mcpRow, askRow] = db.tables.agent_operations;
  assert.deepEqual(strip([askRow]), strip([mcpRow]), 'same command, request, summary, status and result');
  assert.equal(askRow.client_label, ASK_OR_JUMP_LABEL, 'recent operations show it came from Ask or jump');
  const askGrant = db.tables.agent_grants.find(g => g.id === askRow.grant_id);
  assert.equal(askGrant.label, ASK_OR_JUMP_LABEL, 'ledger points at a real grant row');
  assert.equal(askGrant.user_id, 'user-1'); assert.equal(askGrant.tenant_id, TENANT, 'role, tenant and location come from the session');
  assert.deepEqual(viaAsk.result.actions, [{ tool: 'pos_checkout_saved_card', title: viaAsk.result.actions[0].title, operationId: askRow.id, status: 'succeeded', error: null }]);
  assert.equal(calls[0].origin, calls[1].origin, 'same in-process dispatch');
});

test('a write that is not confirmed by Stripe is reported with the same non-success status on both paths', async () => {
  respond(() => ({ status: 200, body: { ok: true, status: 'requires_action', order_id: 'o1' } }));
  const viaMcp = await mcpCall(mcpContext('owner'), 'pos_checkout_saved_card', { ...saleArgs, idempotencyKey: 'pending-1' });
  const viaAsk = await askWithCall('owner', 'pos_checkout_saved_card', { ...saleArgs, idempotencyKey: 'pending-2' });
  assert.equal(JSON.parse(viaAsk.toolResult.content).status, 'needs_reconciliation');
  assert.equal(JSON.parse(viaAsk.toolResult.content).error, JSON.parse(viaMcp.text).error);
  assert.equal(viaAsk.toolResult.is_error, true); assert.equal(viaMcp.isError, true);
  assert.equal(viaAsk.result.actions[0].status, 'needs_reconciliation', 'never shown as done');
});

// ── Refusals ──
test('role refusals are identical on both paths', async () => {
  const viaMcp = await mcpCall({ ...mcpContext('coach'), ctx: ctxFor('coach') }, 'pos_checkout_saved_card', saleArgs);
  const viaAsk = await askWithCall('coach', 'pos_checkout_saved_card', saleArgs);
  assert.equal(viaAsk.toolResult.content, viaMcp.text); assert.equal(viaAsk.toolResult.is_error, true);
  assert.match(viaMcp.text, /not available to this account/);
  assert.equal(calls.length, 0);
});

test('scope refusals (a narrowed connection) are identical on both paths', async () => {
  askGrantSettings({ groups: ['read'] });
  const viaMcp = await mcpCall(mcpContext('owner', { groups: ['read'] }), 'pos_checkout_saved_card', saleArgs);
  const viaAsk = await askWithCall('owner', 'pos_checkout_saved_card', saleArgs);
  assert.match(viaMcp.text, /limited by its owner/);
  assert.equal(viaAsk.toolResult.content, viaMcp.text);
  assert.equal(viaAsk.result.actions[0].status, 'refused');
  assert.equal(calls.length, 0); assert.equal(db.tables.agent_operations.length, 0);
});

test('owner payment-limit refusals are identical on both paths', async () => {
  askGrantSettings({ limits: { max_amount_cents: 5000 } });
  const args = { membership_id: MEMBERSHIP, amount_cents: 9900, note: 'new rate' };
  const viaMcp = await mcpCall(mcpContext('owner', { limits: { max_amount_cents: 5000 } }), 'membership_change_price', args);
  const viaAsk = await askWithCall('owner', 'membership_change_price', args);
  assert.match(viaMcp.text, /\$50\.00/);
  assert.equal(viaAsk.toolResult.content, viaMcp.text);
  assert.equal(calls.length, 0);
});

test('billing-safety lock and handler refusals come back with the same message and status', async () => {
  respond(() => ({ status: 409, body: { error: 'Refunds are locked by billing safety. No refund was issued.' } }));
  const viaMcp = await mcpCall(mcpContext('owner'), 'transaction_refund', { transaction_id: FAMILY, reason: 'duplicate charge', idempotencyKey: 'lock-1' });
  const viaAsk = await askWithCall('owner', 'transaction_refund', { transaction_id: FAMILY, reason: 'duplicate charge', idempotencyKey: 'lock-2' });
  const a = JSON.parse(viaAsk.toolResult.content), m = JSON.parse(viaMcp.text);
  assert.equal(a.status, m.status); assert.notEqual(a.status, 'succeeded');
  assert.equal(a.error, m.error); assert.match(a.error, /locked by billing safety/);
  assert.equal(viaAsk.result.actions[0].status, a.status);
});

test('emergency stop and revocation apply to Ask or jump exactly as to external agents', async () => {
  askGrantSettings({ stopped: true });
  respond(() => { throw new Error('must not dispatch'); });
  const stopped = await askWithCall('owner', 'pos_checkout_saved_card', { ...saleArgs, idempotencyKey: 'stop-1' });
  assert.equal(JSON.parse(stopped.toolResult.content).status, 'blocked');
  db.tables.agent_grants.forEach(g => { g.stopped_at = null; g.revoked_at = new Date().toISOString(); });
  const revoked = await askWithCall('owner', 'pos_checkout_saved_card', { ...saleArgs, idempotencyKey: 'stop-2' });
  assert.equal(JSON.parse(revoked.toolResult.content).status, 'cancelled');
  assert.equal(db.tables.agent_grants.filter(g => g.label === ASK_OR_JUMP_LABEL).length, 1, 'a revoked Ask or jump grant is never silently replaced');
  assert.equal(calls.length, 0);
});

test('payment tools name the sale location when it is not connected to Stripe, on both paths', async () => {
  const args = { ...saleArgs, location_id: UNCONNECTED };
  const viaMcp = await mcpCall(mcpContext('owner'), 'pos_checkout_saved_card', args);
  const viaAsk = await askWithCall('owner', 'pos_checkout_saved_card', args);
  assert.match(viaMcp.text, /Tampa is not connected to Stripe/);
  assert.doesNotMatch(viaMcp.text, /acct_|sk_|pk_/, 'no Stripe keys or account ids');
  assert.equal(viaAsk.toolResult.content, viaMcp.text);
  assert.equal(calls.length, 0);
});

// ── Prompt and dates ──
test('the prompt never forbids payments, uses Central time and demands location + date range', () => {
  const prompt = systemPrompt(ctxFor('owner'), [], new Date('2026-12-17T03:30:00Z'));
  assert.match(prompt, /America\/Chicago/);
  assert.doesNotMatch(prompt, /intentionally not available|propose_ tool|Confirm button/);
  assert.match(prompt, /payments/); assert.match(prompt, /enrolment/); assert.match(prompt, /session packs/);
  assert.match(prompt, /isn\\?'t tracked/);
  assert.match(prompt, /all locations/);
  assert.match(prompt, /ONLY when its status is "succeeded"/);
  // Acceptance run: "how many leads did that marketing bring in" was answered with CRM inquiries from another site.
  assert.match(prompt, /Meta ad leads in report_meta_ads/);
  // Acceptance run: a repeated "sign up X for a pack" created a second pack because the model added notes.
  assert.match(prompt, /Retries never duplicate/);
  assert.match(prompt, /that name is the athlete name/);
});

test('"today" in the shared tool kit is the Central-time calendar day, not UTC', () => {
  const { dayIn, daysAgo, today } = require('../lib/agent/toolKit.ts');
  // 9:30pm Dec 16 in Chicago is already Dec 17 in UTC.
  assert.equal(dayIn(new Date('2026-12-17T03:30:00Z')), '2026-12-16');
  assert.equal(dayIn(new Date('2026-07-01T04:59:00Z')), '2026-06-30', 'daylight time');
  assert.match(today(), /^\d{4}-\d{2}-\d{2}$/);
  const [y, m, d] = today().split('-').map(Number);
  assert.equal(daysAgo(1), new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10));
});

test('list tools that connectors rejected now return objects', async () => {
  respond(({ path: p }) => ({ status: 200, body: p === '/api/owner/membership-plans' ? [{ id: 'plan', name: 'Monthly' }] : [] }));
  const plans = JSON.parse((await mcpCall(mcpContext('owner'), 'list_membership_plans', {})).text);
  assert.ok(!Array.isArray(plans)); assert.equal(plans.plans[0].name, 'Monthly'); assert.equal(plans.count, 1);
  const families = JSON.parse((await mcpCall(mcpContext('owner'), 'list_families', {})).text);
  assert.ok(!Array.isArray(families)); assert.deepEqual(families.families, []);
});

// ── Acceptance A9: "last month" is the previous calendar month ──
test('"last month" is the full previous calendar month and the reply must state the window', () => {
  assert.deepEqual(previousCalendarMonth('2026-12-16'), { from: '2026-11-01', to: '2026-11-30', label: 'November 2026' });
  assert.deepEqual(previousCalendarMonth('2027-01-05'), { from: '2026-12-01', to: '2026-12-31', label: 'December 2026' }, 'January rolls back a year');
  assert.deepEqual(previousCalendarMonth('2028-03-31'), { from: '2028-02-01', to: '2028-02-29', label: 'February 2028' }, 'leap year');
  // 9:30pm Dec 16 Chicago (Dec 17 UTC) still means November.
  const prompt = systemPrompt(ctxFor('owner'), [], new Date('2026-12-17T03:30:00Z'));
  assert.match(prompt, /Today is 2026-12-16/);
  assert.match(prompt, /"Last month" always means the previous calendar month/);
  assert.match(prompt, /November 2026 \(2026-11-01 to 2026-11-30\)/);
  assert.match(prompt, /Never use the last 30 days for it/);
  assert.match(prompt, /state the window in the reply/);
  const january = systemPrompt(ctxFor('owner'), [], new Date('2027-01-10T18:00:00Z'));
  assert.match(january, /December 2026 \(2026-12-01 to 2026-12-31\)/);
});

// ── Acceptance A10: list answers never stop at the intro sentence ──
async function askScripted(script, question = 'What pages can I open for packs?') {
  const requests = [];
  const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    const content = script[requests.length - 1] ?? [{ type: 'tool_use', id: 'fin-x', name: 'final_answer', input: { answer: 'fallback', confident: true } }];
    return { ok: true, status: 200, json: async () => ({ content, stop_reason: 'tool_use' }) };
  };
  try {
    const result = await askAssistant(ctxFor('owner'), question, [], 'https://club.example', { store: { getAll: () => [], set() {} } });
    return { result, requests };
  } finally { global.fetch = realFetch; }
}

test('the prompt requires every list item in the answer text, never ending on a colon', () => {
  const prompt = systemPrompt(ctxFor('owner'), []);
  assert.match(prompt, /put every item the tools returned in the answer text itself/);
  assert.match(prompt, /Links are extra buttons and never replace list items/);
  assert.match(prompt, /Never end an answer on a colon/);
  assert.equal(isCutOffAnswer('There are three pack-related pages you can open:'), true);
  assert.equal(isCutOffAnswer('There are four pages:\n- Packs\n- Assign pack\n- Pack reports\n- Member Directory'), false);
  assert.equal(isCutOffAnswer('Clearwater, Nov 1-30 2026: 3 hours.'), false);
});

test('a cut-off list answer is sent back and the full list is returned', async () => {
  const features = JSON.parse((await mcpCall(mcpContext('owner'), 'list_features', { query: 'pack' })).text).features;
  assert.ok(features.length >= 2, 'list_features returns several pages');
  const full = `There are ${features.length} pack-related pages you can open:\n${features.map(f => `- ${f.label}`).join('\n')}`;
  const { result, requests } = await askScripted([
    [{ type: 'tool_use', id: 'lf', name: 'list_features', input: { query: 'pack' } }],
    [{ type: 'tool_use', id: 'cut', name: 'final_answer', input: { answer: 'There are three pack-related pages you can open:', confident: true } }],
    [{ type: 'tool_use', id: 'fin', name: 'final_answer', input: { answer: full, confident: true } }],
  ]);
  assert.equal(requests.length, 3, 'the model was asked once more for the full list');
  const nudge = requests[2].messages.at(-1).content.find(c => c.tool_use_id === 'cut');
  assert.equal(nudge.is_error, true); assert.match(nudge.content, /every item/);
  for (const feature of features) assert.ok(result.answer.includes(feature.label), `answer lists ${feature.label}`);
  assert.doesNotMatch(result.answer, /:\s*$/);
});

test('a model that stops with text and no final_answer is asked to finish', async () => {
  const { result, requests } = await askScripted([
    [{ type: 'text', text: 'There are four pack-related pages you can open:' }],
    [{ type: 'tool_use', id: 'fin', name: 'final_answer', input: { answer: 'Four pages:\n- A\n- B\n- C\n- D', confident: true } }],
  ]);
  assert.equal(requests.length, 2);
  assert.match(requests[1].messages.at(-1).content, /call final_answer now/i);
  assert.match(result.answer, /- D$/);
});

test('a persistently cut-off answer is still returned after the retry limit (never loops forever)', async () => {
  const cut = id => [{ type: 'tool_use', id, name: 'final_answer', input: { answer: 'Pages:', confident: true } }];
  const { result, requests } = await askScripted([cut('a'), cut('b'), cut('c')]);
  assert.equal(requests.length, 3);
  assert.equal(result.answer, 'Pages:');
});

test('both surfaces execute a tag change immediately and preserve deferred cancellation intent',async()=>{
  for (const [name,args] of [
    ['crm_command',{location_id:LOCATION,area:'contacts',command:{kind:'add_tag',contact_id:`thread:${MEMBERSHIP}`,tag_id:LOCATION}}],
    ['membership_cancel',{membership_id:MEMBERSHIP,immediate:false}],
  ]) {
    const external=await mcpCall(mcpContext('owner'),name,args);
    const ask=await askWithCall('owner',name,args);
    assert.equal(JSON.parse(external.text).status,'succeeded');assert.equal(ask.result.actions[0].status,'succeeded');
    assert.equal(ask.result.actions[0].tool,name);
    for (const call of calls.slice(-2)) {
      if(name==='crm_command') assert.equal(call.body.command.kind,'tag_update');
      else assert.equal(call.body.immediate,false);
    }
  }
  assert.equal(calls.length,4);
});

for (const [role, date, time, savedStart, savedEnd] of [
  ['owner', '2026-12-21', '15:22', '2026-12-21T21:22:00.000Z', '2026-12-21T21:52:00.000Z'],
  ['admin', '2026-12-31', '23:45', '2027-01-01T05:45:00.000Z', '2027-01-01T06:15:00.000Z'],
]) test(`Ask ${role} confirms and links only the saved Central day ${date}`, async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-10T12:00Z') });
  Object.assign(db.tables.locations[0], { name: 'Plano Training Center', timezone: 'America/Chicago' });
  db.tables.kids = [{ id: FAMILY, first_name: 'MCP', last_name: 'Test', 'families.tenant_id': TENANT, families: { primary_location_id: LOCATION } }];
  db.tables.session_types = [{ id: MEMBERSHIP, name: 'Lesson', type_category: 'private', duration_minutes: 30, tenant_id: TENANT, is_active: true }];
  db.tables.scheduling_location_rules = [{ tenant_id: TENANT, location_id: LOCATION, capacity_source: 'manual', lesson_capacity: 1, approved_at: date }];
  const userClient = { ...db.client, rpc: async () => ({ data: true }) };
  const booking = { id: UNCONNECTED, tenant_id: TENANT, location_id: LOCATION, status: 'confirmed', scheduled_start: savedStart, scheduled_end: savedEnd };
  respond(() => ({ status: 200, body: { ok: true, booking } }));
  const args = { kidId: FAMILY, sessionTypeId: MEMBERSHIP, date, time };
  const { result } = await askWithCall(role, 'create_booking', args, { userClient });
  assert.equal(calls.length, 1, JSON.stringify(result.actions));
  assert.equal(calls[0].body.scheduled_start, savedStart);
  assert.equal(calls[0].body.scheduled_end, savedEnd);
  assert.match(result.answer, /Confirmed: Dec .*2026.*CST.*Plano Training Center/);
  if (role === 'owner') assert.match(result.answer, /3:22 PM CST – 3:52 PM CST/);
  assert.deepEqual(result.links, [{ label: 'View booking', href: `/${role}/calendar?view=calendar&span=day&date=${date}&location=${LOCATION}&booking=${UNCONNECTED}` }]);
  const replay = await askWithCall(role, 'create_booking', args, { userClient });
  assert.deepEqual(replay.result.links, result.links);
  assert.equal(calls.length, 1);
  const denied = await askWithCall(role, 'create_booking', args, { userClient: { ...userClient, rpc: async () => ({ data: false }) } });
  assert.deepEqual(denied.result.links, []);
  assert.doesNotMatch(denied.result.answer, /Confirmed:/);
  assert.equal(calls.length, 1);
});
