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
const { loadConfirmation } = require('../lib/agent/confirmations.ts');
const { describeAgentTools, callAgentTool, agentCallReply, decideConfirmation } = require('../lib/agent/tools.ts');
const { EXTENDED_TOOLS } = require('../lib/agent/extendedTools.ts');
const { askAssistant, asAssistant, modelToolsFor, systemPrompt, MAX_STEPS, previousCalendarMonth, isCutOffAnswer } = require('../lib/assistant/agent.ts');
const { ASK_OR_JUMP_LABEL, ASK_OR_JUMP_SOFTWARE_ID } = require('../lib/agent/askOrJumpPrincipal.ts');

const TENANT = 'tenant-1';
const FAMILY = '11111111-1111-4111-8111-111111111111';
const LOCATION = '22222222-2222-4222-8222-222222222222';
const UNCONNECTED = '44444444-4444-4444-8444-444444444444';
const MEMBERSHIP = '33333333-3333-4333-8333-333333333333';
const saleArgs = { family_id: FAMILY, location_id: LOCATION, items: [{ item_type: 'catalog', product_id: 'p', quantity: 1 }] };

function fakeDb() {
  const tables = {
    families:[{id:FAMILY,tenant_id:TENANT,primary_location_id:LOCATION,parent_first_name:'Test',parent_last_name:'Family',stripe_customer_id:'cus_test',card_last4:'4242'}],products:[{id:'p',tenant_id:TENANT,name:'Bat',dollar_price_cents:5000,is_active:true,is_purchasable:true}],
    memberships:[{id:MEMBERSHIP,tenant_id:TENANT,family_id:FAMILY,plan_name:'Monthly',plan_type:'eft',status:'active',amount_cents:14900,stripe_subscription_id:'sub_test',next_billing_at:'2027-01-05T12:00:00Z'}],payment_events:[{id:FAMILY,tenant_id:TENANT,family_id:FAMILY,amount_cents:5000,status:'paid',created_at:'2026-12-01T12:00:00Z'}],
    crm_threads:[{id:MEMBERSHIP,tenant_id:TENANT,location_id:LOCATION}],crm_suite_records:[{id:LOCATION,tenant_id:TENANT,location_id:LOCATION}],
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
        if(Array.isArray(row)){tables[table].push(...row);inserted=row;return api;}
        const dup = table === 'agent_operations' && tables[table].some(r => r.actor_user_id === row.actor_user_id && r.idempotency_key === row.idempotency_key);
        if (!dup) { inserted = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...row }; tables[table].push(inserted); }
        else inserted = { error: { code: '23505' } };
        return api;
      },
      update(values) { op = 'update'; patch = values; return api; },
      eq(k, v) { filters.push(r => r[k] === v); return api; },
      neq(k, v) { filters.push(r => r[k] !== v); return api; },
      gt(k, v) { filters.push(r => r[k] != null && r[k] > v); return api; },
      lte(k, v) { filters.push(r => r[k] != null && r[k] <= v); return api; },
      in(k, vs) { filters.push(r => vs.includes(r[k])); return api; },
      is(k, v) { filters.push(r => (r[k] ?? null) === v); return api; },
      or() { return api; },
      order() { return api; }, limit() { return api; },
      then(resolve) { resolve(run()); },
      single() { return Promise.resolve(run(true)); },
      maybeSingle() { return Promise.resolve(run(true)); },
    };
    function run(one) {
      if (op === 'insert') return inserted.error?.code ? { data: null, error: inserted.error } : { data: inserted, error: null };
      const found = apply();
      if (op === 'update') found.forEach(r => Object.assign(r, patch));
      return { data: one ? found[0] ?? null : found, error: null };
    }
    return api;
  }
  return { tables, client: { from: query } };
}

const ctxFor = (role, extra = {}) => ({ userId: 'user-1', email: `${role}@example.test`, role, tenantId: role === 'hq' ? null : TENANT, userClient: null, coachId: role === 'coach' ? 'coach-1' : null, isStaff:false,effectiveRole:role==='hq'?'super_admin':role==='coach'?extra.isStaff?'staff':'instructor':role,network:role==='hq',tenantWide:role==='owner',effectiveLocationIds:[LOCATION],allowedLocations:[{id:LOCATION,name:'Clearwater',tenantId:TENANT}],...extra });

let db, calls;
beforeEach(() => {
  db = fakeDb();
  db.client.rpc=async()=>({data:{effectiveRole:'owner',tenantId:TENANT,coachId:null,tenantWide:true,locations:[{id:LOCATION,tenantId:TENANT}]}});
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
  db.tables.agent_grants.push({ id: grant.id, client_id: 'external-client', user_id: 'user-1', tenant_id: TENANT, label: grant.label, capability_groups: groups, limits, stopped_at: null, revoked_at: null, expires_at: null });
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

/** The button under an Ask or jump card. */
const tap = (role, id, decision = 'confirm') => asAssistant(ctxFor(role), 'https://club.example', { store: { getAll: () => [], set() {} } }, async d => decideConfirmation(d, await loadConfirmation(id), decision));
/** An external agent's two calls. */
async function mcpConfirmed(d, name, args) {
  const first = JSON.parse((await mcpCall(d, name, args)).text);
  assert.equal(first.status, 'confirmation_required', JSON.stringify(first));
  return mcpCall(d, name, { ...args, confirmation_id: first.confirmation_id });
}
async function askConfirmed(role, name, args) {
  const asked = await askWithCall(role, name, args);
  assert.equal(asked.result.confirmations.length, 1, asked.toolResult.content); assert.deepEqual(asked.result.actions, []);
  return agentCallReply((await tap(role, asked.result.confirmations[0].id)).result);
}

const strip = rows => rows.map(({ source,id, grant_id, client_label, created_at, updated_at, completed_at, lease_until, idempotency_key, authorization_basis, ...rest }) => ({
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
  assert.match(route, /agentCallReply\(await callAgentTool\(d, name, params\.arguments\), d\.origin\)/);
  const agent = fs.readFileSync(path.join(root, 'lib/assistant/agent.ts'), 'utf8');
  assert.deepEqual(agent.match(/fetch\(/g), ['fetch('], 'the only HTTP call is the model request');
  assert.match(agent, /fetch\(API,/); assert.doesNotMatch(agent, /const API = '[^']*\/api\/mcp/, 'Ask or jump never calls /api/mcp over HTTP');
  assert.doesNotMatch(agent, /toolsFor\(|callTool\(|proposals|continueWith/, 'no assistant-only engine or confirm cards');
  assert.ok(!fs.existsSync(path.join(root, 'lib/assistant/confirmable.ts')), 'browser confirmation allow-list is gone');
  assert.ok(MAX_STEPS >= 16, 'multi-step tasks such as enrolment can finish');
});

test('unmapped tools are denied on both surfaces', () => {
  const extra = { name: 'parity_probe_tool', title: 'Parity probe', kind: 'read', group: 'read', description: 'Probe tool registered only by this test.', inputSchema: { type: 'object', properties: { q: { type: 'string' } } }, run: async () => ({ probe: true }) };
  EXTENDED_TOOLS.push(extra);
  try {
    for (const role of ['owner', 'admin', 'coach', 'hq']) {
      assert.ok(!describeAgentTools(ctxFor(role)).some(t => t.name === extra.name), `MCP ${role}`);
      const model = modelToolsFor(ctxFor(role)).find(t => t.name === extra.name);
      assert.equal(model, undefined, `Ask or jump ${role}`);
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
  const viaMcp = await mcpConfirmed(mcpContext('owner'), 'pos_checkout_saved_card', args);
  const viaAsk = await askConfirmed('owner', 'pos_checkout_saved_card', { ...args, idempotencyKey: 'parity-sale-2' });
  const mcpOut = JSON.parse(viaMcp.text), askOut = JSON.parse(viaAsk.text);
  assert.equal(askOut.status, 'succeeded'); assert.equal(askOut.status, mcpOut.status);
  assert.equal(viaAsk.isError, viaMcp.isError);
  const [mcpRow, askRow] = db.tables.agent_operations.filter(o => o.error !== 'confirmation_required');
  assert.deepEqual(strip([askRow]), strip([mcpRow]), 'same command, request, summary, status and result');
  assert.equal(askRow.client_label, ASK_OR_JUMP_LABEL, 'recent operations show it came from Ask or jump');
  const askGrant = db.tables.agent_grants.find(g => g.id === askRow.grant_id);
  assert.equal(askGrant.label, ASK_OR_JUMP_LABEL, 'ledger points at a real grant row');
  assert.equal(askGrant.user_id, 'user-1'); assert.equal(askGrant.tenant_id, TENANT, 'role, tenant and location come from the session');
  assert.equal(calls[0].origin, calls[1].origin, 'same in-process dispatch');
});

test('a write that is not confirmed by Stripe is reported with the same non-success status on both paths', async () => {
  respond(() => ({ status: 200, body: { ok: true, status: 'requires_action', order_id: 'o1' } }));
  const viaMcp = await mcpConfirmed(mcpContext('owner'), 'pos_checkout_saved_card', saleArgs);
  const viaAsk = await askConfirmed('owner', 'pos_checkout_saved_card', saleArgs);
  assert.equal(JSON.parse(viaAsk.text).status, 'needs_reconciliation');
  assert.equal(JSON.parse(viaAsk.text).error, JSON.parse(viaMcp.text).error);
  assert.equal(viaAsk.isError, true); assert.equal(viaMcp.isError, true);
  assert.equal(viaAsk.data.user_message.code, 'payment_auth_needed', 'never shown as done');
});

// ── Refusals ──
test('role refusals are identical on both paths', async () => {
  const viaMcp = await mcpCall({ ...mcpContext('coach'), ctx: ctxFor('coach') }, 'pos_checkout_saved_card', saleArgs);
  const viaAsk = await askWithCall('coach', 'pos_checkout_saved_card', saleArgs);
  assert.equal(viaAsk.toolResult.content, viaMcp.text); assert.equal(viaAsk.toolResult.is_error, true);
  assert.match(viaMcp.text, /role or connection/);
  assert.equal(calls.length, 0);
});

test('scope refusals (a narrowed connection) are identical on both paths', async () => {
  askGrantSettings({ groups: ['read'] });
  const viaMcp = await mcpCall(mcpContext('owner', { groups: ['read'] }), 'pos_checkout_saved_card', saleArgs);
  const viaAsk = await askWithCall('owner', 'pos_checkout_saved_card', saleArgs);
  assert.match(viaMcp.text, /role or connection/);
  assert.equal(viaAsk.toolResult.content, viaMcp.text);
  assert.equal(viaAsk.toolResult.is_error,true);
  assert.equal(calls.length, 0); assert.deepEqual(db.tables.agent_operations.map(o=>o.status),['blocked','blocked']);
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
  const viaMcp = await mcpCall(mcpContext('owner'), 'transaction_refund', { transaction_id: FAMILY, reason: 'duplicate charge', idempotencyKey: 'lock-1' });
  const viaAsk = await askWithCall('owner', 'transaction_refund', { transaction_id: FAMILY, reason: 'duplicate charge', idempotencyKey: 'lock-2' });
  assert.equal(viaAsk.toolResult.content, viaMcp.text); assert.match(viaMcp.text, /locked by Billing Safety/);
  assert.equal(viaAsk.result.actions[0].status, 'refused'); assert.equal(viaMcp.data.user_message.code, 'billing_safety_locked');
  assert.equal(viaAsk.result.notices[0].title, 'Refunds are locked'); assert.deepEqual(viaAsk.result.confirmations, [], 'never asked to approve a locked refund');
  assert.equal(calls.length, 0);
});

test('emergency stop and revocation apply to Ask or jump exactly as to external agents', async () => {
  askGrantSettings({ stopped: true });
  respond(() => { throw new Error('must not dispatch'); });
  const stopped = await askWithCall('owner', 'pos_checkout_saved_card', { ...saleArgs, idempotencyKey: 'stop-1' });
  assert.equal(stopped.toolResult.is_error,true);assert.equal(db.tables.agent_operations.at(-1).status,'blocked');
  db.tables.agent_grants.forEach(g => { g.stopped_at = null; g.revoked_at = new Date().toISOString(); });
  const revoked = await askWithCall('owner', 'pos_checkout_saved_card', { ...saleArgs, idempotencyKey: 'stop-2' });
  assert.equal(revoked.toolResult.is_error,true);assert.equal(db.tables.agent_operations.at(-1).status,'blocked');
  assert.equal(db.tables.agent_grants.filter(g => g.label === ASK_OR_JUMP_LABEL).length, 1, 'a revoked Ask or jump grant is never silently replaced');
  assert.equal(calls.length, 0);
});

test('payment tools name the sale location when it is not connected to Stripe, on both paths', async () => {
  Object.assign(db.tables.locations[0],{name:'Tampa',stripe_account_id:null,stripe_onboarding_status:null});
  const args = { ...saleArgs };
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

test('both surfaces execute a tag change immediately, and a cancellation after one confirmation, preserving deferred cancellation intent',async()=>{
  for (const [name,args] of [
    ['crm_command',{location_id:LOCATION,area:'contacts',command:{kind:'add_tag',contact_id:`thread:${MEMBERSHIP}`,tag_id:LOCATION}}],
    ['membership_cancel',{membership_id:MEMBERSHIP,immediate:false}],
  ]) {
    const once=name==='crm_command';
    const external=once?await mcpCall(mcpContext('owner'),name,args):await mcpConfirmed(mcpContext('owner'),name,args);
    const ask=once?await askWithCall('owner',name,args):await askConfirmed('owner',name,args);
    assert.equal(JSON.parse(external.text).status,'succeeded');
    if(once){assert.equal(ask.result.actions[0].status,'succeeded');assert.equal(ask.result.actions[0].tool,name);assert.deepEqual(ask.result.confirmations,[]);}
    else assert.equal(JSON.parse(ask.text).status,'succeeded');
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
  db.tables.kids = [{ id: FAMILY,family_id:FAMILY, first_name: 'MCP', last_name: 'Test', 'families.tenant_id': TENANT, families: { primary_location_id: LOCATION } }];
  db.tables.session_types = [{ id: MEMBERSHIP, name: 'Lesson', type_category: 'private', duration_minutes: 30, tenant_id: TENANT, is_active: true }];
  db.tables.scheduling_location_rules = [{ tenant_id: TENANT, location_id: LOCATION, capacity_source: 'manual', lesson_capacity: 1, approved_at: date }];
  db.client.rpc=async()=>({data:{effectiveRole:role,tenantId:TENANT,coachId:null,tenantWide:role==='owner',locations:[{id:LOCATION,tenantId:TENANT}]}});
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
  assert.deepEqual(denied.result.links, [{ label: 'Open calendar', href: `/${role}/calendar?view=calendar` }], 'no record link that was not verified');
  assert.doesNotMatch(denied.result.answer, /Confirmed:/);
  assert.equal(calls.length, 1);
});

const {resolveAccessContext}=require('@/lib/agent/accessContext');
const {tiers,ranks}=require('@/lib/agent/policy');
const {issuance,authority,permittedGroups}=require('@/lib/agent/connectors');
const {jump}=require('@/lib/assistant/jump');
const {scopedUrl}=require('@/lib/agent/scopedFetch');
const A={id:LOCATION,name:'Plano',tenantId:TENANT};
const B={id:UNCONNECTED,name:'Dallas',tenantId:TENANT};
const C={id:'55555555-5555-4555-8555-555555555555',name:'North',tenantId:'tenant-2'};
function principal(effectiveRole,locations=[A],bounds=null,settings={}){
  const role=['staff','instructor'].includes(effectiveRole)?'coach':effectiveRole;
  const tenantId=role==='super_admin'?null:TENANT;
  const live={effectiveRole,tenantId,locations,coachId:role==='coach'?'coach-1':null,tenantWide:false};
  db.client.rpc=async()=>({data:live});
  const d=mcpContext(role);
  Object.assign(d.grant,{tenantId,locationIds:bounds,tokenPrefix:'cha_12345678',...settings});
  d.ctx=resolveAccessContext(d.grant.userId,db.client,role,tenantId,live,d.grant);
  return d;
}
test('all five principals have exact named tiers and matching schemas; narrow HQ cannot run network operations',()=>{
  assert.equal(new Set(tiers.flat()).size,164);
  for(const role of Object.keys(ranks)){
    const {ctx}=principal(role);
    const list=describeAgentTools(ctx);
    assert.deepEqual(list.map(t=>t.name).sort(),tiers.slice(0,ranks[role]+1).flat().filter(n=>n!=='get_my_sessions'||ctx.role==='coach').sort());
    assert.deepEqual(modelToolsFor(ctx).slice(0,-1).map(t=>[t.name,t.input_schema]),list.map(t=>[t.name,t.inputSchema]));
    assert.equal(permittedGroups(ctx).includes('admin'),ranks[role]>=2);
    assert.equal(permittedGroups(ctx).includes('payments'),ranks[role]>=2);
  }
  const {ctx}=principal('super_admin',[A,B,C],[C.id]);
  assert.ok(!describeAgentTools(ctx).some(t=>tiers[4].includes(t.name)));
  assert.deepEqual(ctx.effectiveLocationIds,[C.id]);
  assert.throws(()=>principal('owner',[],null),/authorized locations/);
  assert.throws(()=>principal('owner',[B],[A.id]),/authorized locations/);
  assert.deepEqual(principal('owner',[B],[A.id,B.id]).ctx.effectiveLocationIds,[B.id]);
});
test('sibling and nested targets are blocked before dispatch; read-only and live removal apply immediately',async()=>{
  const d=principal('owner');
  db.tables.families.push({id:B.id,tenant_id:TENANT,primary_location_id:B.id});
  db.tables.kids=[{id:B.id,family_id:B.id}];
  db.tables.memberships.push({id:B.id,family_id:B.id,tenant_id:TENANT});
  db.tables.bookings=[{id:B.id,location_id:B.id,tenant_id:TENANT}];
  for(const input of [{locationId:B.id},{kid_id:B.id},{bookingId:B.id},{membership_id:B.id},{fields:{recipients:[{family_id:B.id}]}},{location_id:C.id},{kid_id:'missing'}]){
    const r=await mcpCall(d,'get_location_overview',input);
    assert.equal(r.data.code,'location_scope_denied');assert.equal(r.data.status,403);assert.equal(r.data.transient,false);
  }
  d.grant.readOnly=true;
  assert.ok(describeAgentTools(d.ctx).every(t=>t.annotations.readOnlyHint||['connection_info','operation_status','operation_list'].includes(t.name)));
  for(const name of ['create_booking','operation_cancel','operation_reconcile','emergency_stop','connection_revoke'])assert.equal((await mcpCall(d,name,{})).data.code,'forbidden');
  const info=(await mcpCall(d,'connection_info',{})).data;
  assert.equal(info.read_only,true);assert.deepEqual(info.allowed_location_ids,[A.id]);
  db.client.rpc=async()=>({data:{effectiveRole:'owner',tenantId:TENANT,coachId:null,locations:[]}});
  assert.equal((await mcpCall(d,'connection_info',{})).data.code,'location_scope_denied');
  assert.equal(calls.length,0);
  assert.ok(db.tables.agent_operations.every(o=>o.actor_user_id===d.ctx.userId&&o.token_prefix===d.grant.tokenPrefix&&o.effective_role==='owner'&&o.location_id===A.id&&o.source==='mcp'));
});
test('staff cannot call destructive tools via either principal and denials are audited',async()=>{
  const d=principal('staff');
  for(const name of ['announcement_delete','transaction_refund','crm_bulk_message']){
    for(const source of ['mcp','ask_or_jump']){
      const r=await mcpCall({...d,source},name,{});assert.equal(r.data.code,'forbidden');
      const o=db.tables.agent_operations.at(-1);assert.equal(o.source,source);assert.equal(o.status,'blocked');assert.equal(o.effective_role,'staff');
    }
  }
  assert.equal(calls.length,0);
});
test('creation limits and management distinguish visibility from control',()=>{
  const {ctx}=principal('admin');
  const input={location_ids:[A.id],capability_groups:['read'],expires_days:7,read_only:true};
  assert.ok(issuance(ctx,input));
  for(const p of [{location_ids:[]},{location_ids:'x'},{location_ids:[1]},{read_only:1},{max_amount:-1},{capability_groups:['unsupported']},
    ...[undefined,null,'',0,-1,180,NaN,'30','Never',true,[]].map(expires_days=>({expires_days}))])assert.equal(issuance(ctx,{...input,...p}),null,JSON.stringify(p));
  for(const location_ids of [null,[B.id],[A.id,B.id],[crypto.randomUUID()]])assert.throws(()=>issuance(ctx,{...input,location_ids}),e=>e.status===403&&e.code==='location_scope_denied');
  assert.equal(issuance(ctx,{...input,expires_days:'never'}).expiresInDays,null);
  assert.equal(issuance(ctx,{...input,expires_days:30}).expiresInDays,30);
  const g={user_id:'peer',tenant_id:TENANT,location_ids:null};
  const peer={tenantId:TENANT,effectiveRole:'admin',locations:[A,B]};
  assert.deepEqual(authority(ctx,g,peer),{show:true,canManage:false,overlap:[A.id]});
  assert.ok(authority(ctx,{...g,location_ids:[A.id]},peer).canManage);
  assert.ok(!authority(ctx,g,{...peer,locations:[A],effectiveRole:'owner'}).canManage);
  assert.ok(!authority(ctx,g,{...peer,tenantId:C.tenantId}).show);
  assert.ok(!issuance(principal('staff').ctx,{...input,max_amount:10}));
});
test('Jump filters members, pages and suggestions using live scope; report predicates precede pagination',async()=>{
  db.tables.families=[A,B,C].map(l=>({id:l.id,primary_location_id:l.id,tenant_id:l.tenantId,parent_first_name:'Pat',kids:[{id:l.id,first_name:'Athlete',last_name:l.name}]}));
  const old=db.client.from;
  db.client.from=t=>{const q=old(t);q.range=()=>q;return q};
  for(const role of Object.keys(ranks)){
    const {ctx}=principal(role,role==='super_admin'?[A,B,C]:[A]);
    const results=await jump(ctx,'athlete');
    assert.equal(results.members.length,role==='instructor'?0:role==='super_admin'?3:1);
    if(role!=='super_admin')assert.equal((await jump(ctx,'Dallas')).members.length,0);
    assert.ok(results.pages.some(p=>p.href===`/${ctx.role}/agents`));
    if(role==='admin'||ctx.role==='coach')assert.ok(!results.pages.some(p=>p.href.startsWith('/owner')||p.href.startsWith('/hq')));
    if(role==='super_admin')assert.equal(results.pages.filter(p=>p.section==='Locations').length,3);
  }
  for(const [table,field] of [['families','primary_location_id'],['bookings','location_id'],['memberships','agent_home.primary_location_id'],['locations','id']]){
    const url=scopedUrl(new URL(`https://fixture.invalid/rest/v1/${table}?limit=1&select=id`),[A.id]);
    assert.equal(url.searchParams.get(field),`in.(${A.id})`);
  }
});
test('HQ omitted and explicit locations route each report to its own tenant',async()=>{
 const d=principal('super_admin',[A,B,C]);
 const q=require('@/lib/supabase/ownerQueries');
 const scope=require('@/lib/agent/requestScope').execution;
 const old=q.getOwnerKPIs;
 q.getOwnerKPIs=async (_,tenant)=>({tenant,id:scope.getStore().ctx.effectiveLocationIds[0]});
 try{
  const results=(await mcpCall(d,'get_location_overview',{})).data.results;
  assert.deepEqual(results.map(r=>r.kpis),[A,B,C].map(l=>({tenant:l.tenantId,id:l.id})));
  for(const l of [A,B,C])assert.equal((await mcpCall(d,'get_location_overview',{location_id:l.id})).data.scope,l.name);
 } finally{q.getOwnerKPIs=old}
});

test('header creation stores no raw token; stop, resume, revocation and OAuth consent persist bounds',async()=>{
 const {createHeaderTokenConnection,resolveAccessToken,revokeGrant,setStopped,createGrantWithCode}=require('@/lib/agent/grants');
 const {ctx}=principal('admin');
 const input={...issuance(ctx,{location_ids:[A.id],read_only:true,expires_days:30}),userId:ctx.userId,tenantId:ctx.tenantId,label:'Test',clientName:'Test',origin:'https://fixture.invalid'};
 const {accessToken,grantId}=await createHeaderTokenConnection(input);
 const resolve=()=>resolveAccessToken(accessToken,input.origin);
 assert.equal(JSON.stringify(db.tables).includes(accessToken),false);
 assert.equal(db.tables.agent_tokens[0].token_prefix,accessToken.slice(0,12));
 assert.equal((await resolve()).readOnly,true);
 await setStopped(grantId,ctx.userId,true);assert.equal((await resolve()).stopped,true);
 await setStopped(grantId,ctx.userId,false);assert.equal((await resolve()).stopped,false);
 await revokeGrant(grantId,ctx.userId,'fixture');await assert.rejects(resolve,e=>e.status===401);
 const verifier='s'.repeat(52);
 const oauth=await createGrantWithCode({...input,clientId:'fixture',redirectUri:'https://fixture.invalid',codeChallenge:require('@/lib/agent/tokens').pkceChallenge(verifier),resource:'https://fixture.invalid/api/mcp'});
 const row=db.tables.agent_grants.find(g=>g.id===oauth.grantId);
 assert.deepEqual(row.location_ids,[A.id]);assert.equal(row.role_at_creation,'admin');
 const {exchangeCode,rotateRefresh}=require('@/lib/agent/grants');
 const pair=await exchangeCode({code:oauth.code,clientId:'fixture',redirectUri:input.origin,origin:input.origin,verifier});
 assert.deepEqual((await resolveAccessToken(pair.access_token,input.origin)).locationIds,[A.id]);
 const rotated=await rotateRefresh({refreshToken:pair.refresh_token,clientId:'fixture',origin:input.origin});
 assert.deepEqual((await resolveAccessToken(rotated.access_token,input.origin)).locationIds,[A.id]);
 row.location_ids=null;
 const legacy=await resolveAccessToken(rotated.access_token,input.origin);
 assert.equal(legacy.locationIds,null);
 assert.deepEqual(resolveAccessContext(ctx.userId,db.client,'admin',TENANT,{effectiveRole:'admin',tenantId:TENANT,locations:[B]},legacy).effectiveLocationIds,[B.id]);
});

const grantsLib=require('@/lib/agent/grants');
const tokensLib=require('@/lib/agent/tokens');
const contextLib=require('@/lib/assistant/context');
const delegatedLib=require('@/lib/agent/delegatedSession');
const ORIGIN='https://fixture.invalid';
/** The real /api/mcp handler; only the minted session is replaced. */
async function mcpPost(token,method='tools/list',params){
  const {POST}=require('@/app/api/mcp/route');
  const res=await POST(new Request(ORIGIN+'/api/mcp',{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:7,method,params})}));
  return {status:res.status,retry:res.headers.get('retry-after'),body:await res.json()};
}
function session(t,ctx){
  t.mock.method(delegatedLib,'delegatedStoreFor',async()=>({store:{getAll:()=>[],set(){}},accessToken:'fixture'}));
  t.mock.method(contextLib,'assistantContextFromBearer',async(_,grant)=>resolveAccessContext(ctx.userId,db.client,ctx.role==='hq'?'super_admin':ctx.role,ctx.tenantId,await require('@/lib/agent/accessContext').liveAccess(ctx.userId),grant));
}
/** Make queries on one table fail from now on. */
function breakTable(name,op,code){
  const from=db.client.from;
  db.client.from=table=>{
    const q=from(table);
    if(table!==name)return q;
    const fail=()=>{for(const end of ['single','maybeSingle'])q[end]=async()=>({data:null,error:{code,message:'secret detail'}});q.then=r=>r({data:null,error:{code,message:'secret detail'}});};
    if(op==='select')fail();else{const real=q[op];q[op]=(...a)=>{real(...a);fail();return q};}
    return q;
  };
  return ()=>{db.client.from=from};
}

test('Never header token for all five roles: works far in the future until stopped, revoked or access is lost',async t=>{
  for(const role of Object.keys(ranks)){
    const {ctx}=principal(role);
    session(t,ctx);
    const input={...issuance(ctx,{location_ids:[A.id],expires_days:'never'}),userId:ctx.userId,tenantId:ctx.tenantId,label:'Never',clientName:'Never',origin:ORIGIN};
    const made=await grantsLib.createHeaderTokenConnection(input);
    assert.equal(made.expiresAt,null);
    const grant=db.tables.agent_grants.find(g=>g.id===made.grantId);
    assert.equal(grant.expires_at,null);
    t.mock.timers.enable({apis:['Date'],now:Date.parse('2060-01-01T00:00Z')});
    assert.equal((await mcpPost(made.accessToken)).status,200,role);
    const call=(name)=>mcpPost(made.accessToken,'tools/call',{name,arguments:{}});
    const info=(await call('connection_info')).body.result.structuredContent;
    assert.equal(info.expires_at,null);assert.equal(info.never_expires,true);assert.equal(info.effective_role,role);
    await grantsLib.setStopped(made.grantId,ctx.userId,true);
    assert.equal((await call('connection_info')).body.result.structuredContent.emergency_stopped,true);
    await grantsLib.setStopped(made.grantId,ctx.userId,false);
    const live=(await db.client.rpc()).data;
    db.client.rpc=async()=>({data:{...live,locations:[B]}});
    const lost=await mcpPost(made.accessToken);
    assert.equal(lost.status,403);assert.equal(lost.body.error,'location_scope_denied');
    db.client.rpc=async()=>({data:null});
    assert.equal((await mcpPost(made.accessToken)).status,403,'no longer staff');
    db.client.rpc=async()=>({data:live});
    assert.equal((await mcpPost(made.accessToken)).status,200);
    await grantsLib.revokeGrant(made.grantId,ctx.userId,'fixture');
    assert.equal((await mcpPost(made.accessToken)).status,401);
    t.mock.timers.reset();t.mock.restoreAll();
  }
});

test('Never changes role immediately and stops writes on a live connection',async()=>{
  const d=principal('owner');
  const row=db.tables.agent_grants.at(-1);
  assert.equal(row.expires_at,null);
  row.stopped_at=new Date().toISOString();
  assert.equal((await mcpCall(d,'create_booking',{location_id:A.id})).data.code,'forbidden');
  row.stopped_at=null;
  db.client.rpc=async()=>({data:{effectiveRole:'admin',tenantId:TENANT,coachId:null,tenantWide:false,locations:[A]}});
  assert.equal((await mcpCall(d,'connection_info',{})).data.code,'forbidden');
  assert.equal(calls.length,0);
});

test('only an explicit null means Never; missing and malformed expiries are refused everywhere',async t=>{
  assert.equal(tokensLib.isExpired(null),false);
  for(const bad of [undefined,'','never','infinity',0,{},'2020-01-01'])assert.equal(tokensLib.isExpired(bad),true,String(bad));
  assert.equal(tokensLib.isExpired(new Date(Date.now()+1000).toISOString()),false);
  const {ctx}=principal('owner');session(t,ctx);
  const base={...issuance(ctx,{location_ids:[A.id],expires_days:7}),userId:ctx.userId,tenantId:ctx.tenantId,label:'x',clientName:'x',origin:ORIGIN};
  for(const expiresInDays of [undefined,NaN,0,-1])await assert.rejects(grantsLib.createHeaderTokenConnection({...base,expiresInDays}),/lifetime/);
  const made=await grantsLib.createHeaderTokenConnection(base);
  const token=db.tables.agent_tokens.at(-1),grant=db.tables.agent_grants.at(-1);
  for(const row of [token,grant])for(const bad of [undefined,'garbage','2020-01-01']){
    const keep=row.expires_at;row.expires_at=bad;
    assert.equal((await mcpPost(made.accessToken)).status,401);row.expires_at=keep;
  }
  const d=principal('owner');db.tables.agent_grants.at(-1).expires_at=undefined;
  assert.equal((await mcpCall(d,'connection_info',{})).data.code,'forbidden');
});

async function oauthPair(ctx,expires_days){
  const verifier='s'.repeat(52);
  const {code,grantId}=await grantsLib.createGrantWithCode({...issuance(ctx,{location_ids:[A.id],expires_days}),userId:ctx.userId,tenantId:ctx.tenantId,label:'x',clientId:'c',redirectUri:ORIGIN,codeChallenge:tokensLib.pkceChallenge(verifier),resource:ORIGIN+'/api/mcp'});
  const exchange=()=>grantsLib.exchangeCode({code,clientId:'c',redirectUri:ORIGIN,origin:ORIGIN,verifier});
  return {grantId,exchange};
}
test('OAuth Never: access tokens still expire hourly and the refresh token survives long inactivity; dated ones still lapse',async t=>{
  const {ctx}=principal('owner');
  const never=await oauthPair(ctx,'never'),dated=await oauthPair(ctx,90);
  const a=await never.exchange(),b=await dated.exchange();
  assert.equal(a.expires_in,3600);
  const row=raw=>db.tables.agent_tokens.find(x=>x.token_hash===tokensLib.hashToken(raw));
  assert.equal(row(a.refresh_token).expires_at,null);
  assert.ok(row(a.access_token).expires_at&&row(b.refresh_token).expires_at);
  const refresh=refreshToken=>grantsLib.rotateRefresh({refreshToken,clientId:'c',origin:ORIGIN});
  t.mock.timers.enable({apis:['Date'],now:Date.now()+400*86_400_000});
  await assert.rejects(grantsLib.resolveAccessToken(a.access_token,ORIGIN),/expired/);
  await assert.rejects(refresh(b.refresh_token),e=>e.code==='invalid_grant');
  const next=await refresh(a.refresh_token);
  assert.equal(row(next.refresh_token).expires_at,null);
  assert.equal((await grantsLib.resolveAccessToken(next.access_token,ORIGIN)).expiresAt,null);
  await assert.rejects(refresh(a.refresh_token),/revoked for safety/);
  await assert.rejects(refresh(next.refresh_token),e=>e.code==='invalid_grant');
});

test('token and OAuth approval routes: out-of-scope is 403, malformed is 400, Never is accepted by name',async t=>{
  const {ctx}=principal('admin');
  t.mock.method(contextLib,'assistantContextFromCookies',async()=>ctx);
  const {POST}=require('@/app/api/agents/tokens/route');
  const good={action:'create_header_token',label:'x',location_ids:[A.id],capability_groups:['read'],read_only:true,expires_days:30};
  const create=async body=>{const r=await POST(new Request(ORIGIN+'/api/agents/tokens',{method:'POST',body:JSON.stringify({...good,...body})}));return {status:r.status,body:await r.json()}};
  const answers=[];
  for(const location_ids of [[B.id],[C.id],[crypto.randomUUID()],[A.id,B.id],null]){const r=await create({location_ids});assert.equal(r.status,403);answers.push(r.body.error);}
  assert.equal(new Set(answers).size,1,'unknown and existing locations look the same');assert.match(answers[0],/outside your assigned location/);
  for(const bad of [{label:''},{label:'x'.repeat(121)},{max_amount:-1},{capability_groups:['nope']},{location_ids:[]},{expires_days:null},{expires_days:undefined},{expires_days:'30'},{expires_days:31}])assert.equal((await create(bad)).status,400,JSON.stringify(bad));
  const never=await create({expires_days:'never'});
  assert.equal(never.status,200);assert.equal(never.body.expiresAt,null);
  assert.ok((await create({})).body.expiresAt);

  t.mock.method(require('@/lib/agent/consent'),'checkConsentRequest',async()=>({ok:true,request:{clientId:'c',clientName:'Agent',redirectUri:'https://agent.example/cb',codeChallenge:'x',state:null,resource:ORIGIN+'/api/mcp'}}));
  const {POST:approve}=require('@/app/api/oauth/authorize/route');
  const consent=async over=>{const f=new FormData();for(const [k,v] of Object.entries({decision:'approve',access:'read',location_ids:A.id,expires_days:'90',...over}))if(v!==undefined)f.set(k,v);return approve(new Request(ORIGIN+'/api/oauth/authorize',{method:'POST',body:f}))};
  for(const over of [{location_ids:B.id},{location_ids:crypto.randomUUID()},{all:'yes'}]){const r=await consent(over);assert.equal(r.status,403);assert.match(await r.text(),/outside your assigned location/);}
  for(const over of [{expires_days:undefined},{expires_days:''},{expires_days:'Never'},{expires_days:'365'},{access:'x'},{max_amount:'-1'}])assert.equal((await consent(over)).status,400,JSON.stringify(over));
  assert.equal((await consent({expires_days:'never'})).status,303);assert.equal(db.tables.agent_grants.at(-1).expires_at,null);
  assert.equal((await consent({})).status,303);assert.ok(db.tables.agent_grants.at(-1).expires_at);
});

test('injected backend failures at each MCP stage are a retryable 503, never 401, 403 or 500, and logs stay clean',async t=>{
  const {ctx}=principal('owner');
  const made=await grantsLib.createHeaderTokenConnection({...issuance(ctx,{location_ids:[A.id],expires_days:'never'}),userId:ctx.userId,tenantId:ctx.tenantId,label:'x',clientName:'x',origin:ORIGIN});
  const logs=[];t.mock.method(console,'error',(...a)=>logs.push(a.join(' ')));
  const expect503=async(label,...args)=>{
    const r=await mcpPost(made.accessToken,...args);
    assert.equal(r.status,503,label);assert.equal(r.retry,'5');assert.equal(r.body.error.data.transient,true);assert.equal(r.body.error.code,-32003);
    return r;
  };
  for(const table of ['agent_tokens','agent_grants']){const fix=breakTable(table,'select','57014');await expect503(table);fix();}
  t.mock.method(delegatedLib,'delegatedStoreFor',async()=>{throw new delegatedLib.DelegationError(503,'x')});await expect503('session');
  t.mock.method(delegatedLib,'delegatedStoreFor',async()=>{throw new TypeError('fetch failed '+made.accessToken)});await expect503('unexpected');
  t.mock.method(delegatedLib,'delegatedStoreFor',async()=>{throw new delegatedLib.DelegationError(401,'suspended')});assert.equal((await mcpPost(made.accessToken)).status,401);
  session(t,ctx);
  const live=db.client.rpc;
  t.mock.method(contextLib,'assistantContextFromBearer',async()=>{throw new (require('@/lib/agent/unavailable').AgentUnavailableError)('auth_verify')});await expect503('auth');
  session(t,ctx);
  const call=['tools/call',{name:'connection_info',arguments:{}}];
  t.mock.method(contextLib,'assistantContextFromBearer',async(_,grant)=>resolveAccessContext(ctx.userId,db.client,'owner',TENANT,(await live()).data,grant));
  for(const code of ['','PGRST003','53300','57P01']){db.client.rpc=async()=>({data:null,error:{code}});const r=await expect503('live '+code,...call);assert.equal(r.body.id,7);}
  db.client.rpc=async()=>({data:null,error:{code:'P0002'}});
  assert.equal((await mcpPost(made.accessToken,...call)).status,403,'a definite refusal is still a refusal');
  db.client.rpc=live;
  let fix=breakTable('agent_operations','insert','');await expect503('activity log',...call);fix();
  fix=breakTable('kids','select','');await expect503('location guard','tools/call',{name:'get_location_overview',arguments:{kid_id:FAMILY}});fix();
  assert.equal((await mcpPost(made.accessToken)).status,200,'recovers');
  assert.ok(logs.length);
  for(const line of logs){assert.ok(!line.includes(made.accessToken)&&!line.includes('secret detail')&&!line.includes(ctx.email),line);}
  assert.match(logs.join('\n'),/token_lookup[^]*connection_lookup[^]*delegated_session[^]*unexpected[^]*auth_verify[^]*live_access[^]*activity_log[^]*location_guard/);
});

test('auth-server outages are told apart from rejected sessions',()=>{
  const {authUnreachable}=require('@/lib/agent/unavailable');
  for(const e of [{},{status:0},{status:500},{status:503},{status:429}])assert.equal(authUnreachable(e),true);
  for(const e of [null,undefined,{status:400},{status:401},{status:403},{status:404}])assert.equal(authUnreachable(e),false);
});

test('a failed token write releases the code or refresh token, so the retry works instead of revoking the connection',async()=>{
  const {ctx}=principal('owner');
  const {exchange,grantId}=await oauthPair(ctx,'never');
  let fix=breakTable('agent_tokens','insert','57014');
  await assert.rejects(exchange(),e=>e.status===503);fix();
  const pair=await exchange();
  const refresh=()=>grantsLib.rotateRefresh({refreshToken:pair.refresh_token,clientId:'c',origin:ORIGIN});
  fix=breakTable('agent_tokens','insert','57014');
  await assert.rejects(refresh(),e=>e.status===503);fix();
  assert.ok((await refresh()).access_token);
  assert.equal(db.tables.agent_grants.find(g=>g.id===grantId).revoked_at??null,null);
  fix=breakTable('agent_tokens','select','');
  const {POST}=require('@/app/api/oauth/token/route');
  const r=await POST(new Request(ORIGIN+'/api/oauth/token',{method:'POST',body:new URLSearchParams({grant_type:'refresh_token',refresh_token:'chr_x',client_id:'c'})}));
  assert.equal(r.status,503);fix();
});

test('Ask or jump lists Agent Connectors once, under Settings, for every role',()=>{
  const {featuresFor}=require('@/lib/assistant/catalogue');
  for(const role of Object.keys(ranks)){
    const {ctx}=principal(role);
    const hits=featuresFor(ctx).filter(p=>p.label==='Agent Connectors');
    assert.deepEqual(hits.map(p=>[p.section,p.href]),[['Settings',`/${ctx.role}/agents`]]);
  }
});

test('staff Ask dispatches booking immediately and reports forbidden actions plainly',async t=>{
  const date='2026-12-21',time='15:22',savedStart='2026-12-21T21:22:00.000Z',savedEnd='2026-12-21T21:52:00.000Z';
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-10T12:00Z') });
  Object.assign(db.tables.locations[0], { name: 'Plano Training Center', timezone: 'America/Chicago' });
  db.tables.kids = [{ id: FAMILY,family_id:FAMILY, first_name: 'MCP', last_name: 'Test', 'families.tenant_id': TENANT, families: { primary_location_id: LOCATION } }];
  db.tables.session_types = [{ id: MEMBERSHIP, name: 'Lesson', type_category: 'private', duration_minutes: 30, tenant_id: TENANT, is_active: true }];
  db.tables.scheduling_location_rules = [{ tenant_id: TENANT, location_id: LOCATION, capacity_source: 'manual', lesson_capacity: 1, approved_at: date }];
  db.client.rpc=async()=>({data:{effectiveRole:"staff",tenantId:TENANT,coachId:"coach-1",tenantWide:false,locations:[{id:LOCATION,tenantId:TENANT}]}});
  const userClient = { ...db.client, rpc: async () => ({ data: true }) };
  const booking = { id: UNCONNECTED, tenant_id: TENANT, location_id: LOCATION, status: 'confirmed', scheduled_start: savedStart, scheduled_end: savedEnd };
  respond(() => ({ status: 200, body: { ok: true, booking } }));
  const args = { kidId: FAMILY, sessionTypeId: MEMBERSHIP, date, time };
  const { result } = await askWithCall('coach', 'create_booking', args, { userClient,isStaff:true });
  assert.equal(calls.length, 1, JSON.stringify(result.actions));
  assert.equal(calls[0].body.scheduled_start, savedStart);
  assert.equal(calls[0].body.scheduled_end, savedEnd);
  assert.equal(result.actions[0].status,'succeeded');
  const op=db.tables.agent_operations[0];
  assert.deepEqual([op.source,op.effective_role,op.location_id],['ask_or_jump','staff',LOCATION]);
  for(const name of ['announcement_delete','transaction_refund']){
    const blocked=await askWithCall('coach',name,{}, {userClient,isStaff:true});
    assert.match(blocked.result.answer,/^Your role \(Staff\) can't .*\. Nothing was changed\./);assert.equal(blocked.result.notices[0].code,'role_denied');assert.equal(db.tables.agent_operations.at(-1).status,'blocked');
  }
  assert.equal(calls.length,1);
});

test('owner/admin omitted site: real query builders filter schedule, family and KPI sources before pagination',async t=>{
 const {createClient}=require('@supabase/supabase-js');
 const {execution}=require('@/lib/agent/requestScope');
 const {scopedTransport}=require('@/lib/agent/scopedFetch');
 const original=serviceClient.createServiceClient;
 serviceClient.createServiceClient=()=>execution.getStore()?createClient('https://fixture.invalid','fixture',{...scopedTransport(),auth:{persistSession:false},realtime:{transport:require('ws')}}):original();
 const calls=[];
 t.mock.method(global,'fetch',async input=>{
   const url=new URL(input),table=url.pathname.split('/').pop();
   calls.push({table,q:url.searchParams});
   const records={families:[{id:FAMILY,parent_first_name:'Pat'}],kids:[{id:FAMILY,family_id:FAMILY,first_name:'Sam'}],bookings:[{id:FAMILY,kids:{first_name:'Sam',family_id:FAMILY}}],locations:[A],memberships:[{id:FAMILY,kid_id:FAMILY,status:'active',amount_cents:100}]};
   return Response.json(records[table]||[]);
 });
 for(const role of ['owner','admin']){
  const d=principal(role);
  for(const [name,args] of [['get_schedule',{}],['find_members',{name:'Sam'}],['get_location_overview',{}]]){
    const r=await mcpCall(d,name,args);
    assert.equal(r.isError,false,r.text);assert.equal(r.data.scope,'Plano');
    if(name==='get_schedule')assert.equal(r.data.schedule.bookings.length,1);
    if(name==='find_members')assert.equal(r.data.matches.length,1);
    if(name==='get_location_overview')assert.equal(r.data.kpis.activeMembers,1);
  }
 }
 for(const [table,column] of Object.entries({families:'primary_location_id',kids:'agent_home.primary_location_id',memberships:'agent_home.primary_location_id',bookings:'location_id',payment_events:'agent_home.primary_location_id'})){
   const reads=calls.filter(c=>c.table===table);assert.ok(reads.length,table);
   for(const {q} of reads)assert.equal(q.get(column),`in.(${A.id})`);
 }
});

// ── Team tokens: a superadmin's shared token limited to a role and locations ──
const {isTeamRole,TEAM_ROLES}=require('@/lib/agent/scopes');
const {dashboard}=require('@/lib/agent/connectors');
const execScope=require('@/lib/agent/requestScope');
const COACH_ONLY=['get_my_sessions','coach_reply_parent','homework_assignment'];
const HQ_LIVE={effectiveRole:'super_admin',tenantId:null,coachId:null,email:'issuer@example.test',tenantWide:false,locations:[A,B,C]};
/** Signed in as an active superadmin; returns the real create route and MCP endpoint. */
function hqSession(t){
  const live={...HQ_LIVE};
  db.client.rpc=async()=>({data:live.gone?null:live});
  const from=db.client.from;
  db.client.from=table=>{const q=from(table);q.range=()=>q;q.containedBy=()=>q;return q;};
  const ctx=resolveAccessContext('user-1',db.client,'super_admin',null,live);
  t.mock.method(contextLib,'assistantContextFromCookies',async()=>ctx);
  session(t,ctx);
  const {POST}=require('@/app/api/agents/tokens/route');
  const post=async body=>{const r=await POST(new Request(ORIGIN+'/api/agents/tokens',{method:'POST',body:JSON.stringify(body)}));return {status:r.status,body:await r.json()}};
  const create=(team_role,extra={})=>post({action:'create_header_token',team_role,label:'Plano desk – Sarah',location_ids:[A.id],expires_days:30,...extra});
  return {ctx,live,post,create};
}
const toolCall=async(token,name,args={})=>{const r=await mcpPost(token,'tools/call',{name,arguments:args});return {status:r.status,...r.body.result?.structuredContent};};

test('team tokens: each role lists exactly what a real account of that role lists at the same locations',async t=>{
  const lists={};
  for(const role of TEAM_ROLES)lists[role]=describeAgentTools(principal(role,[A],role==='super_admin'?[A.id]:null).ctx).map(x=>x.name);
  const hq=hqSession(t);
  for(const role of TEAM_ROLES){
    const made=await hq.create(role);
    assert.equal(made.status,200,JSON.stringify(made.body));
    const names=(await mcpPost(made.body.accessToken)).body.result.tools.map(x=>x.name);
    // Documented difference: a role label is not a coach account.
    assert.deepEqual(names,lists[role].filter(n=>role!=='staff'||!COACH_ONLY.includes(n)),role);
    assert.ok(!names.some(n=>tiers[4].includes(n)),role);
    assert.equal(names.includes('get_revenue'),['owner','super_admin'].includes(role));
    assert.equal(names.includes('crm_send_text'),role!=='staff');
  }
});

test('team tokens: only an active superadmin can issue one, judged against the chosen role',async t=>{
  for(const role of ['owner','admin','staff','instructor']){
    const {ctx}=principal(role);
    t.mock.method(contextLib,'assistantContextFromCookies',async()=>ctx);
    const {POST}=require('@/app/api/agents/tokens/route');
    for(const team_role of ['staff','owner','super_admin',null,'root']){
      const before=db.tables.agent_grants.length;
      const r=await POST(new Request(ORIGIN+'/api/agents/tokens',{method:'POST',body:JSON.stringify({action:'create_header_token',team_role,label:'x',location_ids:[A.id],read_only:true,expires_days:30})}));
      assert.equal(r.status,403,`${role} asking for ${team_role}`);assert.equal(db.tables.agent_grants.length,before);
    }
    t.mock.restoreAll();
  }
  const hq=hqSession(t);
  for(const bad of [{team_role:null},{team_role:''},{team_role:'instructor'},{team_role:'coach'},{team_role:['owner']},{location_ids:undefined},{location_ids:null},{location_ids:[]},{label:''},{label:'  '},{expires_days:31},
    {capability_groups:['nope']},{capability_groups:[]}])assert.equal((await hq.create('owner',bad)).status,400,JSON.stringify(bad));
  assert.equal((await hq.create('owner',{location_ids:[A.id,crypto.randomUUID()]})).status,403);
  assert.equal((await hq.create('staff',{capability_groups:['payments']})).status,400);
  assert.equal((await hq.create('staff',{max_amount:5})).status,400);
  assert.equal((await hq.create('admin',{capability_groups:['payments'],max_amount:5})).status,200);
  const made=await hq.create('admin',{location_ids:[A.id,B.id]});
  assert.deepEqual([made.body.effectiveRole,made.body.label,made.body.locationNames],['admin','Plano desk – Sarah',['Plano','Dallas']]);
  const row=db.tables.agent_grants.find(g=>g.id===made.body.grantId),token=db.tables.agent_tokens.find(x=>x.grant_id===row.id);
  assert.deepEqual([row.team_role,row.role_at_creation,row.tenant_id,row.location_ids],['admin','super_admin',null,[A.id,B.id]]);
  assert.ok(!JSON.stringify(db.tables).includes(made.body.accessToken));
  // Portal versions without role limits compare this with the plain audience and refuse it.
  assert.equal(token.audience,ORIGIN+'/api/mcp#team');assert.equal(made.body.mcpUrl,ORIGIN+'/api/mcp');
});

test('team tokens: direct calls stay inside the role and locations, and the issuer is never exposed',async t=>{
  const hq=hqSession(t);
  for(const role of TEAM_ROLES){
    const {body}=await hq.create(role),token=body.accessToken;
    const info=await toolCall(token,'connection_info');
    assert.equal(info.effective_role,role);assert.deepEqual(info.allowed_location_ids,[A.id]);
    assert.equal(info.acting_for.team_token,'Plano desk – Sarah');
    assert.ok(!JSON.stringify(info).includes('issuer@example.test'));if(role!=='super_admin')assert.ok(!/super/i.test(JSON.stringify(info)));
    for(const name of [...tiers[4],...(role==='super_admin'?[]:role==='owner'?[]:['get_revenue','transaction_refund']),...(role==='staff'?[...tiers[2].slice(0,5),...COACH_ONLY]:[])]){
      const r=await toolCall(token,name);assert.equal(r.status,403,`${role} ${name}`);assert.equal(r.code,'forbidden');
    }
    for(const location of [B.id,C.id,crypto.randomUUID()])for(const key of ['location_id','locationId']){
      const r=await toolCall(token,'checkin_roster',{[key]:location});assert.equal(r.code,'location_scope_denied',role);
    }
    const log=db.tables.agent_operations.filter(o=>o.grant_id===body.grantId);
    assert.ok(log.length&&log.every(o=>o.effective_role===role&&o.client_label==='Plano desk – Sarah'&&o.covered_location_ids.every(id=>id===A.id)));
    const init=await mcpPost(token,'initialize',{});assert.match(init.body.result.instructions,/shared Clubhouse team token named “Plano desk – Sarah”/);
  }
  assert.equal(calls.length,0);
});

test('team tokens: stop, revoke, forged roles and issuer loss take effect on the next request',async t=>{
  const hq=hqSession(t);
  const {body}=await hq.create('admin'),token=body.accessToken,row=db.tables.agent_grants.find(g=>g.id===body.grantId);
  db.tables.agent_clients.forEach(c=>c.client_name??='x');row.agent_clients={client_name:'x'};row.agent_tokens=[];
  const works=async()=>assert.equal((await mcpPost(token)).status,200);
  const act=action=>hq.post({action,grant_id:body.grantId});
  await works();
  assert.equal((await act('stop')).status,200);assert.equal((await toolCall(token,'announcement_delete',{id:A.id})).status,403);
  assert.equal((await act('resume')).status,200);await works();
  // A limit that is unknown, removed or added where it does not belong is refused, never ignored.
  for(const forged of ['root','','instructor',null,undefined]){row.team_role=forged;assert.ok([401,403].includes((await mcpPost(token)).status),String(forged));}
  row.team_role='admin';
  for(const ids of [null,[]]){row.location_ids=ids;assert.equal((await mcpPost(token)).status,403);}
  row.location_ids=[A.id];await works();
  const stale=await grantsLib.resolveAccessToken(token,ORIGIN);
  const d={ctx:resolveAccessContext('user-1',db.client,'super_admin',null,hq.live,stale),grant:stale,origin:ORIGIN};
  row.team_role='staff';assert.equal((await mcpCall(d,'connection_info',{})).data.code,'forbidden','role changed mid-request');row.team_role='admin';
  const personal=await hq.post({action:'create_header_token',label:'mine',location_ids:[A.id],expires_days:30});
  assert.equal(personal.status,200);assert.equal('team_role' in db.tables.agent_grants.at(-1),false);
  assert.equal((await mcpPost(personal.body.accessToken)).status,200);
  db.tables.agent_grants.at(-1).team_role='super_admin';assert.equal((await mcpPost(personal.body.accessToken)).status,401);
  for(const loss of [{effectiveRole:'owner',tenantId:TENANT},{effectiveRole:'admin',tenantId:TENANT},{gone:true}]){
    Object.assign(hq.live,loss);
    assert.equal((await mcpPost(token)).status,403,JSON.stringify(loss));assert.equal((await mcpCall(d,'connection_info',{})).isError,true);
    delete hq.live.gone;Object.assign(hq.live,HQ_LIVE);
  }
  // A holder's emergency stop reaches only this token, not the issuer's other connections.
  assert.equal((await toolCall(token,'emergency_stop',{scope:'all'})).code,'forbidden');
  assert.equal((await toolCall(token,'emergency_stop')).stopped_connections,1);
  assert.ok(row.stopped_at&&db.tables.agent_grants.filter(g=>g.stopped_at).length===1);
  assert.equal((await act('resume')).status,200);await works();
  assert.equal((await act('revoke')).status,200);assert.equal((await mcpPost(token)).status,401);
});

test('team tokens: portal handlers see the token role and business, never the issuer’s; other callers are unchanged',async()=>{
  const {readAppRole,readTenantId,getCoachCapabilities}=require('@/lib/auth');
  const jwt=claims=>({access_token:['x',Buffer.from(JSON.stringify(claims)).toString('base64url'),'x'].join('.')});
  const issuer=jwt({app_role:'super_admin',tenant_id:'issuer-tenant'});
  const read=()=>[readAppRole(issuer),readTenantId(issuer)];
  const run=(teamRole,fn)=>{
    const grant={id:'g',userId:'user-1',tenantId:null,locationIds:[A.id],capabilityGroups:null,limits:{},teamRole};
    const ctx=resolveAccessContext('user-1',db.client,'super_admin',null,HQ_LIVE,grant);
    return execScope.execution.run({ctx:{...ctx,tenantId:TENANT},grant,name:'x',source:'mcp'},fn);
  };
  assert.deepEqual(read(),['super_admin','issuer-tenant']);
  for(const [role,app] of [['owner','owner'],['admin','admin'],['staff','coach']]){
    assert.deepEqual(run(role,read),[app,TENANT]);
    assert.equal(run(role,()=>readAppRole(jwt({app_role:'parent'}))),'parent','never raises another login');
  }
  assert.deepEqual(run('super_admin',read),['super_admin','issuer-tenant']);
  assert.deepEqual(run(null,()=>null)??read(),['super_admin','issuer-tenant']);
  assert.equal((await run('staff',()=>getCoachCapabilities(null,'user-1'))).preset,'staff');

  // Handlers whose database function would otherwise see the issuer's superadmin login.
  const scheduling=require('@/lib/scheduling'),rpcs=[];
  const old=scheduling.schedulingActor;
  const client={rpc:async name=>{rpcs.push(name);return {data:name==='get_staff_checkin_roster'?[{id:'1',location_id:A.id,can_correct_instructor:true},{id:'2',location_id:B.id,can_correct_instructor:true}]:{},error:null}}};
  scheduling.schedulingActor=async()=>({client,tenantId:TENANT,role:readAppRole(issuer),userId:'user-1'});
  try{
    const {correctInstructorAction,fetchCheckInRoster}=require('@/app/admin/check-in/actions');
    const {assignCageAction}=require('@/app/owner/schedule/actions');
    assert.equal((await run('staff',()=>correctInstructorAction('b','c','r'))).ok,false);
    assert.deepEqual(await run('staff',()=>assignCageAction('b','1')),{error:'PERMISSION_DENIED'});assert.deepEqual(rpcs,[]);
    assert.equal((await run('admin',()=>correctInstructorAction('b','c','r'))).ok,true);assert.deepEqual(await run('admin',()=>assignCageAction('b','1')),{});
    assert.deepEqual((await run('staff',()=>fetchCheckInRoster('a','b'))).map(r=>[r.id,r.can_correct_instructor]),[['1',false]]);
    assert.deepEqual((await run('admin',()=>fetchCheckInRoster('a','b'))).map(r=>[r.id,r.can_correct_instructor]),[['1',true]]);
  }finally{scheduling.schedulingActor=old}
});

test('team tokens: both superadmins track them apart from personal connections; owners see no form and no issuer',async t=>{
  const hq=hqSession(t);
  const {body}=await hq.create('staff');
  const base={client_id:'c',capability_groups:null,location_ids:[A.id],limits:{},read_only:false,created_at:'2026-12-22T00:00:00Z',expires_at:null};
  db.tables.agent_grants=[db.tables.agent_grants.find(g=>g.id===body.grantId),{...base,id:'mine',user_id:'user-1',tenant_id:null,label:'Mine'},{...base,id:'theirs',user_id:'user-2',tenant_id:TENANT,label:'Theirs'}];
  db.tables.agent_grants.forEach(g=>{g.agent_clients={client_name:'Agent'};g.agent_tokens=[];});
  db.tables.agent_operations=[{id:'op',grant_id:body.grantId,actor_user_id:'user-1',tenant_id:TENANT,effective_role:'staff',client_label:'Plano desk – Sarah',covered_location_ids:[A.id],status:'succeeded',command:'attendance'}];
  for(const userId of ['user-1','user-9']){
    const d=await dashboard({...hq.ctx,userId});
    assert.deepEqual(d.teamConnections.map(c=>[c.label,c.teamRole,c.effectiveRole,c.email,c.locationNames,c.canManage]),[['Plano desk – Sarah','staff','staff','issuer@example.test',['Plano'],true]]);
    assert.deepEqual(d.myConnections.map(c=>c.id),userId==='user-1'?['mine']:[]);
    assert.deepEqual(d.managedConnections.map(c=>c.id),userId==='user-1'?['theirs']:['mine','theirs']);
    assert.ok(d.teamRoles.owner.includes('payments')&&!d.teamRoles.staff.includes('payments')&&!d.teamRoles.staff.includes('crm'));
    assert.deepEqual([d.operations[0].team,d.operations[0].actor],[true,'issuer@example.test']);
  }
  for(const role of ['owner','admin']){
    const {ctx}=principal(role);
    db.tables.agent_grants.pop(); // principal() adds its own bare fixture row
    const d=await dashboard({...ctx,userId:'user-3'});
    assert.equal(d.teamRoles,null);assert.deepEqual(d.teamConnections,[]);assert.equal(d.operations[0].actor,'HQ');
    assert.ok(!JSON.stringify(d).includes('issuer@example.test'));
    t.mock.method(contextLib,'assistantContextFromCookies',async()=>({...ctx,userId:'user-3'}));
    for(const action of ['stop','resume','revoke'])assert.equal((await hq.post({action,grant_id:body.grantId})).status,403);
  }
});

test('team tokens: the same request key on two shared tokens is two requests',()=>{
  const {ledgerKey}=require('@/lib/agent/operations');
  assert.notEqual(ledgerKey('booking-1',{id:'a',teamRole:'staff'}),ledgerKey('booking-1',{id:'b',teamRole:'staff'}));
  assert.equal(ledgerKey('booking-1',{id:'a',teamRole:null}),'agent:booking-1');
  assert.equal(ledgerKey('confirm:1',{id:'a',teamRole:'staff'}),'agent:confirm:1');
  assert.ok(!isTeamRole('instructor')&&!isTeamRole(undefined));
});

test('compact CRM reads retain authorized paged workflow details', async () => {
  const workflows=Array.from({length:112},(_,i)=>({id:String(i),name:`Workflow ${i}`,steps:[{body:'x'.repeat(2000)}]}));
  const threads=workflows.map(({id})=>({id,parent:'Test',athlete:'Sample',revision:1,verified:true}));
  respond(({path})=>({status:200,body:path.startsWith('/api/crm/suite')?{suite:{workflows,records:workflows.map(({id})=>({id,kind:'run',data:{}}))}}:{state:{threads}}}));
  const d=mcpContext('owner');
  for(let i=0;i<4;i++) {
    const start=performance.now();
    const response=await mcpCall(d,'crm_overview',{location_id:LOCATION});
    assert(!response.isError,response.text);
    const data=JSON.parse(response.text);
    assert.equal(data.conversations_total,112);
    assert.equal(data.suite.workflows_total,112);
    assert.equal(data.suite.workflows[0].draft_steps,undefined);
    assert(Buffer.byteLength(response.text)<50000);
    console.log('Synthetic CRM read',Buffer.byteLength(response.text),Math.round(performance.now()-start),db.tables.agent_operations.at(-1)?.id);
  }
  const page=JSON.parse((await mcpCall(d,'crm_overview',{detail:true,offset:102,limit:3})).text);
  assert.equal(page.conversations[0].id,'102');
  assert.equal(page.suite.workflows.length,3);
  assert.equal(page.suite.workflow_runs[0].id,'102');
  assert.deepEqual(page.suite.workflows[0].draft_steps,workflows[102].steps);
});

test('30 scripted turns use live MCP reads and never announce a write', async()=>{
  respond(()=>({status:200,body:[{id:FAMILY,kids:[]}]}));
  const samples=[];
  for(let i=0;i<30;i++) {
    const start=performance.now();
    const {result,toolResult}=await askWithCall('owner','list_families',{});
    samples.push(performance.now()-start);
    assert.equal(result.answer,'ok');assert.equal(result.actions.length,0);
    assert.equal(JSON.parse(toolResult.content).families[0].id,FAMILY);
  }
  assert.equal(calls.length,30);
  samples.sort((a,b)=>a-b);
  console.log('Scripted model only (not connector or provider latency)',samples[15],samples[28]);
});

test('connector samples: four sequential reads per fixture and role-safe location', async t=>{
  const {createClient}=require('@supabase/supabase-js');
  const {execution}=require('@/lib/agent/requestScope');
  const {scopedTransport}=require('@/lib/agent/scopedFetch');
  const original=serviceClient.createServiceClient;
  serviceClient.createServiceClient=()=>execution.getStore()?createClient('https://fixture.invalid','fixture',{...scopedTransport(),auth:{persistSession:false},realtime:{transport:require('ws')}}):original();
  t.mock.method(global,'fetch',async ()=>Response.json([]));
  respond(({path})=>({status:200,body:path.includes('families')?[]:path.startsWith('/api/crm/suite')?{suite:{workflows:[]}}:{state:{threads:[]}}}));
  const d=principal('owner',[A,{...B,name:'Frisco'}]);
  for(const name of ['connection_info','get_location_overview','get_today','get_schedule','list_families','find_members','get_failed_payments','get_revenue','get_retention_followup','report_billing','crm_overview']) {
    for(const location_id of name==='get_location_overview'?[A.id,B.id]:[A.id]) {
      const times=[];
      for(let i=0;i<4;i++) {
        const start=performance.now();
        const r=await mcpCall(d,name,name==='connection_info'?{}:{location_id,...(name==='find_members'?{name:'Test'}:{})});
        assert.equal(r.isError,false,name+': '+r.text);
        times.push(+(performance.now()-start).toFixed(2));
      }
      console.log('Mock connector',name,times);
    }
  }
});
