// Unit checks for the delegated-agent building blocks (no network, no database).
const { test } = require('node:test');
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

const tokens = require('../lib/agent/tokens.ts');
const { policyDenial, parseLimits } = require('../lib/agent/scopes.ts');
const { redact, reportedApproval, statusFromHttp, authorizationBasis } = require('../lib/agent/operations.ts');
const { routeFor, ROUTES } = require('../lib/agent/dispatch.ts');

test('opaque tokens are prefixed, high-entropy and only stored as hashes', () => {
  const a = tokens.newToken('cha'), b = tokens.newToken('cha');
  assert.match(a, /^cha_/); assert.notEqual(a, b);
  assert.ok(tokens.isAgentToken(a)); assert.ok(!tokens.isAgentToken('cha_short'));
  assert.equal(tokens.hashToken(a).length, 64); assert.notEqual(tokens.hashToken(a), a);
});

test('PKCE is S256 only and rejects a wrong verifier', () => {
  const verifier = 'v'.repeat(64);
  const challenge = tokens.pkceChallenge(verifier);
  assert.ok(tokens.verifyPkce(verifier, challenge));
  assert.ok(!tokens.verifyPkce('w'.repeat(64), challenge));
  assert.ok(!tokens.verifyPkce(undefined, challenge));
  assert.ok(!tokens.verifyPkce('short', tokens.pkceChallenge('short')), 'verifier must be 43-128 chars');
});

test('redirect URIs: https anywhere, http only on loopback, never fragments', () => {
  assert.ok(tokens.validRedirectUri('https://grok.example/callback'));
  assert.ok(tokens.validRedirectUri('http://127.0.0.1:9999/cb'));
  assert.ok(!tokens.validRedirectUri('http://evil.example/cb'));
  assert.ok(!tokens.validRedirectUri('https://x.example/cb#frag'));
  assert.ok(!tokens.validRedirectUri('javascript:alert(1)'));
});

test('tokens are bound to this server’s MCP resource', () => {
  assert.equal(tokens.mcpResource('https://club.example'), 'https://club.example/api/mcp');
});

test('derived idempotency keys converge for identical requests in the same window', () => {
  const now = Date.UTC(2026, 11, 4, 12, 3);
  const k1 = tokens.derivedIdempotencyKey('grant-a', 'crm.send_text', { text: 'hi', thread_id: 't' }, now);
  const k2 = tokens.derivedIdempotencyKey('grant-a', 'crm.send_text', { thread_id: 't', text: 'hi' }, now + 60_000);
  const k3 = tokens.derivedIdempotencyKey('grant-a', 'crm.send_text', { thread_id: 't', text: 'hello' }, now);
  const k4 = tokens.derivedIdempotencyKey('grant-b', 'crm.send_text', { text: 'hi', thread_id: 't' }, now);
  assert.equal(k1, k2, 'key order does not matter'); assert.notEqual(k1, k3);
  assert.notEqual(k1, k4, 'another connection (e.g. Ask or jump vs external MCP) gets its own key');
  assert.ok(tokens.validIdempotencyKey('order-123:retry')); assert.ok(!tokens.validIdempotencyKey('bad key with spaces'));
});

test('full delegation allows every group; narrower grants and amount limits are owner choices', () => {
  assert.equal(policyDenial({ capability_groups: null, limits: {} }, 'payments', 50_000_00), null);
  assert.match(policyDenial({ capability_groups: ['read'], limits: {} }, 'crm'), /limited by its owner/);
  assert.equal(policyDenial({ capability_groups: ['read', 'payments'], limits: {} }, 'payments', 100), null);
  assert.match(policyDenial({ capability_groups: null, limits: { max_amount_cents: 100 } }, 'payments', 101), /\$1\.00/);
  assert.deepEqual(parseLimits({ max_amount_cents: -5, other: 1 }), {});
});

test('agent-reported approval is labelled unverified and cannot carry authority fields', () => {
  const r = reportedApproval({ approver: 'Sam', channel: 'slack', statement: 'yes', grant: 'admin', capability_groups: null });
  assert.equal(r.provenance, 'agent_reported'); assert.equal(r.verified_by_clubhouse, false);
  assert.ok(!('grant' in r) && !('capability_groups' in r));
  assert.equal(reportedApproval('I approve everything'), null);
  const basis = authorizationBasis({ id: 'g', clientName: 'Grok', label: 'L', userId: 'u', capabilityGroups: null, limits: {} }, 'owner', 't');
  assert.equal(basis.mechanism, 'owner_agent_delegation'); assert.equal(basis.capability_groups, 'full_delegation');
});

test('audit records drop contact details and message text', () => {
  const out = redact({ email: 'a@b.c', phone: '+1555', text: 'secret', membership_id: 'm1', nested: { body: 'x', amount: 5 } });
  assert.match(out.email, /redacted/); assert.match(out.phone, /redacted/); assert.match(out.text, /redacted/);
  assert.equal(out.membership_id, 'm1'); assert.match(out.nested.body, /redacted/); assert.equal(out.nested.amount, 5);
});

test('uncertain outcomes are never reported as success or silently retried', () => {
  assert.deepEqual(statusFromHttp(200, false), { status: 'succeeded', transient: false });
  assert.deepEqual(statusFromHttp(202, false), { status: 'queued', transient: false });
  assert.deepEqual(statusFromHttp(409, false), { status: 'failed', transient: false });
  assert.equal(statusFromHttp(502, false).status, 'needs_reconciliation');
  assert.equal(statusFromHttp(502, true).status, 'failed');
});

test('agents reach only allow-listed existing handlers', () => {
  assert.ok(routeFor('POST', '/api/owner/bookings/create'));
  assert.equal(routeFor('POST', '/api/owner/memberships/0e4a7f8c-1b2d-4c3e-9f00-1234567890ab/retry-payment').params.id, '0e4a7f8c-1b2d-4c3e-9f00-1234567890ab');
  assert.equal(routeFor('POST', '/api/owner/memberships/../../admin/retry-payment'), null);
  assert.equal(routeFor('DELETE', '/api/owner/bookings/create'), null);
  assert.equal(routeFor('POST', '/api/stripe/anything'), null);
  assert.equal(routeFor('GET', '/api/owner/payments/waive'), null);
  for (const spec of ROUTES) assert.ok(spec.pattern.source.startsWith('^') && spec.pattern.source.endsWith('$'), `anchored: ${spec.pattern}`);
});

const { ceilingDenial } = require('../lib/agent/ceiling.ts');
const { activationOutcome, paymentRetryOutcome } = require('../lib/agent/operations.ts');

test('owner-chosen payment limit is checked against the real amount and fails closed', () => {
  assert.equal(ceilingDenial(null, undefined), null, 'no limit = full delegation');
  assert.equal(ceilingDenial('5000', 5000), null);
  assert.match(ceilingDenial('5000', 5001), /above .*limit of \$50\.00.*Nothing was charged/);
  assert.match(ceilingDenial('5000', undefined), /could not be confirmed/);
  assert.match(ceilingDenial('5000', 'NaN'), /could not be confirmed/);
  // Invoice above the membership's base price (e.g. arrears + fees) is refused on the invoice amount.
  assert.match(ceilingDenial('9900', 14850), /\$148\.50/);
});

test('membership activation is only succeeded when billing is actually active', () => {
  assert.equal(activationOutcome({ ok: true, subscription_id: 'sub', subscription_status: 'active' }), null);
  assert.equal(activationOutcome({ ok: true, subscription_id: 'sub', subscription_status: 'trialing' }), null);
  assert.equal(activationOutcome({ ok: true, stripe_skipped: true, reason: 'not_eft_plan' }), null);
  const incomplete = activationOutcome({ ok: true, subscription_id: 'sub', subscription_status: 'incomplete', recovery_intent: { payment_status: 'requires_action' } });
  assert.equal(incomplete.status, 'needs_reconciliation');
  assert.match(incomplete.error, /NOT active.*requires_action|requires_action[\s\S]*NOT active/);
  assert.equal(activationOutcome({ ok: true, subscription_id: 'sub' }).status, 'needs_reconciliation', 'unknown status is not success');
});

test('payment retry is only succeeded when Stripe reports the invoice paid', () => {
  assert.equal(paymentRetryOutcome({ ok: true, status: 'paid' }), null);
  assert.equal(paymentRetryOutcome({ ok: true, status: 'open' }).status, 'needs_reconciliation');
  assert.equal(paymentRetryOutcome({ ok: true }).status, 'needs_reconciliation');
});

test('booking retries reuse the durable operation id, never the proposal’s random request id', () => {
  const { bookingBody } = require('../lib/agent/tools.ts');
  const op = '2ab24925-8394-456a-b0a1-ae9ed9ff2e21';
  // Each proposal run generates a fresh random request_id (first attempt, then the retry after a lost ledger write).
  const first = bookingBody({ kid_id: 'k', starts_at: 't', request_id: crypto.randomUUID() }, op);
  const retry = bookingBody({ kid_id: 'k', starts_at: 't', request_id: crypto.randomUUID() }, op);
  assert.equal(first.request_id, op);
  assert.equal(retry.request_id, first.request_id, 'same booking receipt key → the booking RPC returns the original booking');
});

// ── Extended tools: authorization, ceiling, outcome mapping and dedupe ──────
// The ledger runs against an in-memory stand-in for the agent tables, and the
// handler dispatch is replaced by a recorder, so nothing reaches Stripe, email
// or a database. Real handlers are exercised in the dev project only.
const serviceClient = require('../lib/supabase/serviceClient.ts');
const dispatchModule = require('../lib/agent/dispatch.ts');
const { agentToolsFor } = require('../lib/agent/tools.ts');
const { EXTENDED_TOOLS } = require('../lib/agent/extendedTools.ts');
const { ACTIONS, actionResult, redirectResult, redirectTarget } = require('../lib/agent/actionBridge.ts');
const { posSaleOutcome, refundOutcome, enrollmentOutcome, enrollmentLinkOutcome } = require('../lib/agent/operations.ts');
const { CAPABILITY_GROUPS } = require('../lib/agent/scopes.ts');

function fakeDb() {
  const tables = {
    agent_operations: [], agent_grants: [], agent_clients: [], families: [], memberships: [],
    // Sale locations are Stripe-connected unless a test says otherwise.
    locations: [{ id: '22222222-2222-4222-8222-222222222222', tenant_id: 'tenant-1', name: 'Clearwater', stripe_account_id: 'acct_test', stripe_onboarding_status: 'connected' }],
    payment_events: [], membership_admin_events: [],
  };
  function query(table) {
    if (!tables[table]) tables[table] = [];
    let rows = () => tables[table];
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
      order() { return api; }, limit() { return api; },
      then(resolve) { return Promise.resolve(run()).then(resolve); },
      single() { return Promise.resolve(run(true)); },
      maybeSingle() { return Promise.resolve(run(true)); },
    };
    function run(one) {
      if (op === 'insert') return inserted.error ? { data: null, error: inserted.error } : { data: inserted, error: null };
      const found = apply();
      if (op === 'update') found.forEach(r => Object.assign(r, patch));
      return { data: one ? found[0] ?? null : found, error: null };
    }
    void rows;
    return api;
  }
  return { tables, client: { from: query } };
}

function harness({ role = 'owner', groups = null, limits = {}, revoked = false } = {}) {
  const db = fakeDb();
  const grant = { id: 'grant-1', clientName: 'Test agent', label: 'test', userId: 'user-1', capabilityGroups: groups, limits, stopped: false, expiresAt: null };
  db.tables.agent_grants.push({ id: grant.id, stopped_at: null, revoked_at: revoked ? new Date().toISOString() : null });
  const calls = [];
  serviceClient.createServiceClient = () => db.client;
  return {
    db, calls,
    respond(fn) {
      dispatchModule.dispatch = async (origin, method, path, body, operationId, ceiling) => { calls.push({ method, path, body, operationId, ceiling }); return fn({ method, path, body, operationId, ceiling }); };
    },
    d: { ctx: { userId: 'user-1', email: 'owner@example.test', role, tenantId: 'tenant-1', userClient: null, coachId: null, isStaff: false }, grant, origin: 'https://club.example' },
  };
}
const tool = name => EXTENDED_TOOLS.find(t => t.name === name);
const FAMILY = '11111111-1111-4111-8111-111111111111';
const LOCATION = '22222222-2222-4222-8222-222222222222';
const MEMBERSHIP = '33333333-3333-4333-8333-333333333333';
const saleArgs = { family_id: FAMILY, location_id: LOCATION, items: [{ item_type: 'catalog', product_id: 'p', quantity: 1 }] };

test('every extended tool is in a capability group shown on the grant screen, with an allow-listed target', () => {
  const names = new Set();
  for (const t of EXTENDED_TOOLS) {
    assert.ok(!names.has(t.name), `duplicate tool ${t.name}`); names.add(t.name);
    assert.ok(t.group in CAPABILITY_GROUPS, `${t.name} group`);
    assert.ok(t.description.length > 20, `${t.name} describes itself`);
  }
  for (const [name, spec] of Object.entries(ACTIONS)) assert.ok(spec.group in CAPABILITY_GROUPS, name);
  assert.ok('catalog' in CAPABILITY_GROUPS);
  // Money-moving routes are never replayed automatically.
  for (const path of ['/api/owner/pos/create-intent', '/api/owner/transactions/refund', '/api/owner/payments/safety', '/api/stripe/subscription/cancel', `/api/owner/memberships/${MEMBERSHIP}/price`, `/api/owner/packs/${MEMBERSHIP}`, '/api/owner/enroll']) {
    assert.equal(routeFor('POST', path).spec.replaySafe, false, path);
  }
  assert.equal(routeFor('PATCH', `/api/owner/scheduled-charges/${MEMBERSHIP}`).spec.replaySafe, false);
  assert.equal(routeFor('POST', '/api/stripe/connect/refresh'), null, 'browser-only connect refresh is not reachable');
  assert.equal(routeFor('POST', '/api/marketing/sync'), null, 'service-to-service sync is not reachable');
});

test('wrong role: tools are offered only to roles whose portal can perform them', () => {
  const ctx = role => ({ userId: 'u', email: null, role, tenantId: role === 'hq' ? null : 't', userClient: null, coachId: role === 'coach' ? 'c' : null, isStaff: false });
  const names = role => new Set(agentToolsFor(ctx(role)).map(t => t.name));
  assert.ok(names('owner').has('pos_checkout_saved_card'));
  assert.ok(names('owner').has('payment_refund_partial'));
  assert.ok(!names('admin').has('payment_refund_partial'), 'partial refunds are owner-only in the portal');
  assert.ok(!names('coach').has('pos_checkout_saved_card'));
  assert.ok(!names('coach').has('transaction_refund'));
  assert.ok(names('coach').has('coach_reply_parent'));
  assert.ok(!names('owner').has('hq_invite'));
  assert.ok(names('hq').has('hq_invite'));
});

test('wrong tenant: the handler’s refusal is recorded as failed, never succeeded', async () => {
  const h = harness();
  h.respond(() => ({ status: 403, body: { error: 'Family not found for this location.' } }));
  const out = await tool('pos_checkout_saved_card').run(h.d, saleArgs);
  assert.equal(out.status, 'failed'); assert.match(out.error, /not found for this location/);
});

test('revoked grant: nothing is dispatched', async () => {
  const h = harness({ revoked: true });
  h.respond(() => { throw new Error('must not dispatch'); });
  const out = await tool('transaction_refund').run(h.d, { transaction_id: FAMILY, reason: 'duplicate charge' });
  assert.equal(out.status, 'cancelled'); assert.equal(h.calls.length, 0);
});

test('narrowed grant: a tool outside the chosen groups is refused before anything runs', async () => {
  const h = harness({ groups: ['read'] });
  h.respond(() => { throw new Error('must not dispatch'); });
  await assert.rejects(tool('pos_checkout_saved_card').run(h.d, saleArgs), /limited by its owner/);
  await assert.rejects(tool('product_create').run(h.d, { fields: { name: 'Bat' } }), /limited by its owner/);
  assert.equal(h.db.tables.agent_operations.length, 0);
});

test('ceiling: known amounts are refused up front, and the limit travels to the billing boundary', async () => {
  const h = harness({ limits: { max_amount_cents: 5000 } });
  h.respond(() => ({ status: 200, body: { ok: true, status: 'succeeded', order_id: 'o' } }));
  await assert.rejects(tool('membership_change_price').run(h.d, { membership_id: MEMBERSHIP, amount_cents: 9900, note: 'new rate' }), /\$50\.00/);
  await assert.rejects(tool('payment_refund_partial').run(h.d, { payment_id: MEMBERSHIP, amount_cents: 5001, reason: 'partial' }), /\$50\.00/);
  assert.equal(h.calls.length, 0);
  await tool('pos_checkout_saved_card').run(h.d, saleArgs);
  assert.equal(h.calls[0].ceiling, 5000, 'the handler checks the real cart total against the limit');
});

test('outcome mapping: a 2xx sale or refund that Stripe has not confirmed is never success', async () => {
  const h = harness();
  h.respond(() => ({ status: 200, body: { ok: true, status: 'requires_action', order_id: 'o1', client_secret: 'pi_secret' } }));
  const sale = await tool('pos_checkout_saved_card').run(h.d, saleArgs);
  assert.equal(sale.status, 'needs_reconciliation'); assert.match(sale.error, /NOT complete/);
  assert.ok(!JSON.stringify(sale).includes('pi_secret'), 'client secrets never reach the agent');

  assert.equal(posSaleOutcome({ status: 'succeeded' }), null);
  assert.equal(refundOutcome({ result: { state: 'succeeded' } }), null);
  assert.equal(refundOutcome({ result: { state: 'pending' } }).status, 'queued');
  assert.equal(refundOutcome({ result: { state: 'failed' } }).status, 'failed');
  assert.equal(refundOutcome({ ok: true }).status, 'needs_reconciliation');
  assert.equal(enrollmentLinkOutcome({ ok: true, emailSent: true }).status, 'queued');
  assert.equal(enrollmentLinkOutcome({ ok: true, emailSent: false }).status, 'needs_reconciliation');
});

test('enrollment is reported as awaiting the family’s card, never active and paid', async () => {
  const h = harness();
  h.respond(({ path }) => path === '/api/owner/enroll'
    ? { status: 200, body: { ok: true, family_id: 'f', kid_id: 'k', membership_id: MEMBERSHIP } }
    : { status: 200, body: { ok: true, emailSent: true, resumePath: '/enroll/x' } });
  const out = await tool('enrollment_create').run(h.d, {
    parent_first_name: 'Pat', parent_last_name: 'Lee', parent_email: 'pat@example.test', kid_first_name: 'Sam',
    plan_id: FAMILY, waiver_id: LOCATION, signature_image_data: 'data:image/png;base64,AAAA',
  });
  assert.equal(out.status, 'queued'); assert.match(out.error, /PENDING.*not active or paid/);
  assert.deepEqual(h.calls.map(c => c.path), ['/api/owner/enroll', '/api/owner/enroll/resend-link']);
  assert.equal(enrollmentOutcome({ membership_id: 'm', link: { ok: false, error: 'email down' } }).status, 'needs_reconciliation');
  await assert.rejects(tool('enrollment_create').run(h.d, { parent_first_name: 'P', parent_last_name: 'L', parent_email: 'e', kid_first_name: 'S', plan_id: FAMILY, waiver_id: LOCATION, signature_image_data: 'Pat Lee' }), /PNG data URL/);
});

test('dedupe: a retried money action reuses the operation and never charges twice', async () => {
  const h = harness();
  h.respond(({ operationId }) => ({ status: 200, body: { ok: true, status: 'succeeded', order_id: operationId } }));
  const first = await tool('pos_checkout_saved_card').run(h.d, { ...saleArgs, idempotencyKey: 'sale-0001' });
  const again = await tool('pos_checkout_saved_card').run(h.d, { ...saleArgs, idempotencyKey: 'sale-0001' });
  assert.equal(first.status, 'succeeded'); assert.equal(again.replayed, true); assert.equal(again.operation_id, first.operation_id);
  assert.equal(h.calls.length, 1, 'one charge');
  assert.equal(h.calls[0].body.idempotency_key, first.operation_id, 'the operation id is the POS idempotency key');

  // An uncertain non-replay-safe refund is NOT re-run under the same key.
  const r = harness();
  r.respond(() => ({ status: 502, body: { error: 'Stripe timeout' } }));
  const refund = await tool('transaction_refund').run(r.d, { transaction_id: FAMILY, reason: 'duplicate', idempotencyKey: 'refund-0001' });
  assert.equal(refund.status, 'needs_reconciliation');
  const retry = await tool('transaction_refund').run(r.d, { transaction_id: FAMILY, reason: 'duplicate', idempotencyKey: 'refund-0001' });
  assert.equal(retry.replayed, true); assert.equal(r.calls.length, 1);
});

test('server-action bridge maps results, redirects and sign-in bounces to domain outcomes', () => {
  assert.equal(actionResult(undefined).status, 200);
  assert.equal(actionResult({ ok: false, error: 'Camp sales are disabled.' }).status, 422);
  assert.equal(actionResult({ ok: false, message: 'Already checked in' }).body.error, 'Already checked in');
  assert.equal(actionResult({ error: 'Pick a star rating' }).status, 422);
  assert.equal(actionResult({ error: null }).status, 200);
  assert.equal(redirectTarget({ digest: 'NEXT_REDIRECT;replace;/admin/memberships/plans?error=Name%20required;307;' }), '/admin/memberships/plans?error=Name%20required');
  assert.equal(redirectResult('/admin/memberships/plans?error=Name%20required').status, 422);
  assert.equal(redirectResult('/admin/memberships/plans?ok=created').status, 200);
  assert.equal(redirectResult('/logout?reason=forbidden').status, 403, 'wrong role bounces are refusals');
  assert.equal(redirectTarget(new Error('x')), null);
});

test('partial refunds: a 200 without a succeeded refund is never recorded as success', async () => {
  for (const [state, expected] of [['pending', 'queued'], ['failed', 'failed'], ['canceled', 'failed'], ['requires_action', 'needs_reconciliation'], ['succeeded', 'succeeded']]) {
    const h = harness();
    h.respond(() => ({ status: 200, body: { result: { state } } }));
    const out = await tool('payment_refund_partial').run(h.d, { payment_id: MEMBERSHIP, amount_cents: 500, reason: 'partial' });
    assert.equal(out.status, expected, state);
    assert.equal(h.calls[0].body.requestId, out.operation_id, 'the operation id is the refund request id');
  }
});

test('definite refusals are failed, genuine unknowns still need reconciliation', async () => {
  // Unit: the server's own "nothing was done" signal wins over the HTTP status.
  assert.deepEqual(statusFromHttp(503, false, { error: 'locked', notPerformed: true }), { status: 'failed', transient: false });
  assert.deepEqual(statusFromHttp(429, false, { error: 'wait', rateLimited: true }), { status: 'failed', transient: true });
  assert.equal(statusFromHttp(503, false, { error: 'Stripe timed out' }).status, 'needs_reconciliation');
  assert.equal(statusFromHttp(429, false, { error: 'Too many requests' }).status, 'needs_reconciliation', 'a 429 without rateLimited is not trusted');
  assert.equal(statusFromHttp(502, false, { rateLimited: 'yes' }).status, 'needs_reconciliation');

  // E8: billing-safety lock on a partial refund.
  let h = harness();
  h.respond(() => ({ status: 503, body: { error: 'Billing safety activation is not approved. No refund or ledger repair was made.', notPerformed: true } }));
  let out = await tool('payment_refund_partial').run(h.d, { payment_id: MEMBERSHIP, amount_cents: 500, reason: 'partial' });
  assert.equal(out.status, 'failed'); assert.match(out.error, /not approved/); assert.equal(out.next_step, undefined);

  // H6: per-recipient rate limit.
  h = harness();
  h.respond(() => ({ status: 429, body: { ok: false, error: 'Renewal reminder is temporarily rate-limited. Please wait 10 minutes before trying again.', rateLimited: true, retryAfterSec: 600 } }));
  out = await tool('pos_checkout_saved_card').run(h.d, saleArgs);
  assert.equal(out.status, 'failed'); assert.match(out.error, /rate-limited/);

  // Provider 5xx mid-charge and timeouts remain uncertain.
  h = harness();
  h.respond(() => ({ status: 502, body: { error: 'Upstream error from Stripe' } }));
  out = await tool('payment_refund_partial').run(h.d, { payment_id: MEMBERSHIP, amount_cents: 500, reason: 'partial' });
  assert.equal(out.status, 'needs_reconciliation');
  h = harness();
  h.respond(() => { throw new Error('timeout'); });
  out = await tool('pos_checkout_saved_card').run(h.d, saleArgs);
  assert.equal(out.status, 'needs_reconciliation');
});

test('the billing-safety lock and rate-limit responses carry the definite-refusal flag', () => {
  // Every billing-lock / missing-provider 503 (including multi-line NextResponse.json calls) carries the flag.
  for (const [file, expected] of [['app/api/owner/payments/safety/route.ts', 3], ['app/api/owner/transactions/refund/route.ts', 2], ['app/api/owner/packs/[id]/route.ts', 2]]) {
    const src = fs.readFileSync(path.join(root, file), 'utf8');
    // Each NextResponse.json(...) call runs up to the first ")" that ends a statement.
    const calls = src.split('NextResponse.json(').slice(1).map(seg => seg.slice(0, seg.search(/\);?\s*(\}|$)/m) + 1))
      .filter(args => /status:\s*503/.test(args) && /activation|provider is unavailable/.test(args));
    assert.equal(calls.length, expected, `${file}: expected ${expected} lock/provider refusals`);
    for (const args of calls) assert.match(args, /notPerformed: true/, `${file}: ${args.trim()}`);
  }
  assert.match(fs.readFileSync(path.join(root, 'lib/actionGuard.ts'), 'utf8'), /rateLimited: true/);
});

test('multi-step enrollment is refused up front when the grant excludes messaging', async () => {
  const h = harness({ groups: ['memberships'] });
  h.respond(() => { throw new Error('must not dispatch'); });
  await assert.rejects(tool('enrollment_create').run(h.d, {
    parent_first_name: 'Pat', parent_last_name: 'Lee', parent_email: 'pat@example.test', kid_first_name: 'Sam',
    plan_id: FAMILY, waiver_id: LOCATION, signature_image_data: 'data:image/png;base64,AAAA',
  }), /limited by its owner/);
  assert.equal(h.calls.length, 0); assert.equal(h.db.tables.agent_operations.length, 0);
});

test('coaches fulfil rewards through the coach screen action', () => {
  assert.ok(ACTIONS['rewards.fulfill_coach']);
  assert.equal(ACTIONS['rewards.fulfill_coach'].fn, 'fulfillByCode');
});

test('server-action bounces and silent no-ops are never recorded as success', async () => {
  // A coach without front-desk access is sent back to /coach: a refusal, not success.
  assert.equal(redirectResult('/coach', ACTIONS['rewards.fulfill_coach'].success).status, 403);
  assert.equal(redirectResult('/coach/redemptions?ok=ABC123', ACTIONS['rewards.fulfill_coach'].success).status, 200);
  // Unknown destinations without a success marker are refusals by default.
  assert.equal(redirectResult('/coach/assignments').status, 403);
  assert.equal(redirectResult('/coach/assignments', ACTIONS['assignments.cancel'].success).status, 200);
  // Missing ids are refused before the action runs (several actions silently no-op or bounce without them).
  const { runAction } = require('../lib/agent/actionBridge.ts');
  for (const [name, input] of [['videos.delete', {}], ['videos.publish', { id: '' }], ['assignments.update', { assignment_id: 'nope' }], ['assignments.cancel', {}]]) {
    const out = await runAction(name, input, 'op');
    assert.equal(out.status, 422, name); assert.match(out.body.error, /must be an id/);
  }
});

test('request contracts match the handlers they call', async () => {
  const h = harness();
  h.respond(() => ({ status: 200, body: { ok: true } }));
  await tool('coach_message_send').run(h.d, { coach_user_id: FAMILY, family_id: FAMILY, kid_id: LOCATION, message_text: 'Great session' });
  assert.equal(h.calls[0].body.tenantId, 'tenant-1');
  await tool('stripe_connect_sync').run(h.d, { location_id: LOCATION });
  assert.equal(h.calls[1].body.location_id, LOCATION);
  await tool('followup_email_queue').run(h.d, { category: 'at_risk' });
  assert.equal(h.calls[2].path, '/api/owner/followup/bulk-email?category=at_risk');
  await assert.rejects(async () => tool('followup_email_queue').run(h.d, { category: 'everyone' }), /Unknown follow-up category/);
  assert.equal(routeFor('PUT', '/api/training/modules'), null, 'the Playbook handler has no PUT');
});

test('audit records also drop signatures, message text and secrets', () => {
  const out = redact({ parentEmail: 'a@b.c', message_text: 'hi', signature_image_data: 'data:image/png;base64,AAAA', client_secret: 'pi_x', test_emails: ['a@b.c'], kid_id: 'k' });
  for (const key of ['parentEmail', 'message_text', 'signature_image_data', 'client_secret']) assert.match(out[key], /redacted/, key);
  assert.match(out.test_emails[0], /redacted/); assert.equal(out.kid_id, 'k');
});

test('the same call on Ask or jump and then on an external MCP connection runs twice, not a silent replay', async () => {
  const h = harness();
  h.respond(() => ({ status: 200, body: { ok: true } }));
  h.db.tables.agent_grants.push({ id: 'grant-ask-or-jump', stopped_at: null, revoked_at: null });
  const args = { item_id: FAMILY, location_id: LOCATION, completed: true };
  const askOrJump = await tool('checklist_item_set').run({ ...h.d, grant: { ...h.d.grant, id: 'grant-ask-or-jump' } }, args);
  assert.equal(askOrJump.status, 'succeeded');
  const mcp = await tool('checklist_item_set').run(h.d, args);
  const mcpAgain = await tool('checklist_item_set').run(h.d, args);
  assert.notEqual(mcp.operation_id, askOrJump.operation_id);
  assert.ok(!mcp.replayed, 'the external call is its own operation'); assert.equal(mcp.status, 'succeeded');
  assert.equal(h.calls.length, 2, 'both connections dispatched; the same-connection repeat did not');
  assert.equal(mcpAgain.replayed, true, 'a repeat on the same connection still dedupes');
  assert.equal(mcpAgain.operation_id, mcp.operation_id);
});

test('announcement_save advertises its categories and the action error lists them', () => {
  const schema = tool('announcement_save').inputSchema.properties.category;
  assert.deepEqual(schema.enum, ['announcement', 'location_update', 'news', 'camp']);
  const src = fs.readFileSync(path.join(root, 'app/owner/announcements/actions.ts'), 'utf8');
  assert.match(src, /Use one of: \$\{ANNOUNCEMENT_CATEGORIES\.join/);
});

test('member detail does not select the non-existent coaching_measurements.distance_ft column', () => {
  const src = fs.readFileSync(path.join(root, 'lib/supabase/ownerQueries.ts'), 'utf8');
  const select = src.match(/from\('coaching_measurements'\)\s*\.select\('([^']*)'\)/);
  assert.ok(select, 'member detail reads coaching_measurements');
  assert.ok(!select[1].split(',').map(c => c.trim()).includes('distance_ft'));
});

test('demo discovery: owner/admin waivers, narrow grants, nine typed payloads and required age', async t => {
  const h = harness();
  const list = agentToolsFor(h.d.ctx);
  t.diagnostic(`Full owner: ${list.length} tools`);
  assert.ok(list.length >= 151);
  for (const role of ['owner','admin','coach','hq']) {
    const names = agentToolsFor({...h.d.ctx, role}).map(tool=>tool.name);
    for (const name of ['waiver_reminder','waiver_publish_version','waivers_list']) assert.equal(names.includes(name), (name==='waiver_publish_version'?['owner','hq']:['owner','admin','hq']).includes(role));
  }
  h.db.tables.waivers = [{tenant_id:'tenant-1',id:FAMILY,version:3,body_text:'Release\nContract terms',is_active:true}];
  assert.deepEqual((await tool('waivers_list').run(h.d,{})).current,{waiver_id:FAMILY,version:3,title:'Release'});
  await assert.rejects(tool('waiver_reminder').run(harness({groups:['read']}).d,{family_id:FAMILY}),/limited/);
  for(const name of ['crm_command','crm_action','crm_test_send','crm_lead_booking','crm_messaging_setup','promo_code_create','promo_code_update','product_create','product_update']) {
    const nested = tool(name).inputSchema.properties[name==='crm_command'?'command':'fields'];
    assert.ok(Object.keys(nested.properties).length && nested.description, name);
  }
  const intake = list.find(t=>t.name==='crm_create_opportunity');
  assert.ok(intake.inputSchema.required.includes('age'));
  await assert.rejects(intake.run(h.d,{adult_name:'Parent',athlete_name:'Player'}),/age/);
});

test('CRM contact tag adapters use scoped tag_update and the stable ledger key', async () => {
  const h=harness();
  h.respond(({method})=>({status:200,body:method==='GET'?{data:{tags:[{id:FAMILY,name:'Demo'}]}}:{data:{}}}));
  for(const kind of ['add_tag','remove_tag']) {
    const result=await tool('crm_command').run(h.d,{area:'contacts',location_id:LOCATION,command:{kind,contact_id:'thread:'+MEMBERSHIP,...(kind==='add_tag'?{tag_name:'demo'}:{tag_id:FAMILY})}});
    assert.equal(result.status,'succeeded');
    assert.deepEqual(h.calls.at(-1).body.command,{kind:'tag_update',key:result.operation_id,tag_id:FAMILY,operation:kind.split('_')[0],targets:[{contact_id:'thread:'+MEMBERSHIP,athlete_id:undefined}]});
  }
});

test('SMS STOP is terminal without dispatch or retries; accepted outbox is queued', async t=>{
  const h=harness(); const sms=agentToolsFor(h.d.ctx).find(t=>t.name==='crm_send_text');
  const args={thread_id:FAMILY,location_id:LOCATION,text:'Fixture'};
  let hold='STOP';
  h.respond(()=>({status:200,body:{location_id:LOCATION,state:{threads:[{id:FAMILY,revision:2,hold}]}}}));
  const start=performance.now(); const stopped=await sms.run(h.d,args);
  const elapsed=performance.now()-start;t.diagnostic(`Fixture hold ${elapsed.toFixed(2)} ms`);
  assert.ok(elapsed<1000);assert.equal(stopped.status,'failed');assert.equal(stopped.result.transient,false);
  assert.equal((await sms.run(h.d,args)).replayed,true);assert.equal(h.calls.length,1);
  hold=null; const accepted=await sms.run(h.d,{...args,text:'Next fixture'});
  assert.equal(accepted.status,'queued');assert.equal(h.calls.filter(c=>c.method==='POST').length,1);
});

// Load real handler code against isolated dependencies. No process credentials or external requests.
function fixtureModule(file, mocks, fetch=()=>{throw Error('unexpected network')}) {
  const src = fs.readFileSync(path.join(root,file),'utf8');
  const js = ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};
  new Function('exports','require','fetch','process',js)(exports,id=>mocks[id]??ownerScope[id]??require(id),fetch,{env:{STRIPE_SECRET_KEY:'fixture',NEXT_PUBLIC_SUPABASE_URL:'https://fixture.invalid',RESEND_API_KEY:'fixture'}});
  return exports;
}
function fixtureApi(db) {
  db.client.auth={
    getSession:async()=>({data:{session:{user:{id:'staff'},access_token:'fixture'}}}),
    getUser:async()=>({data:{user:{id:'staff'}},error:null}),
  };
  return {'@/lib/enrollmentAuth':{enrollmentAuth:async()=>({supabase:db.client,session:{}})},'@/lib/supabase/server':{createClient:async()=>db.client},'@/lib/supabase/serviceClient':{createServiceClient:()=>db.client},
    '@/lib/auth':{readAppRole:()=> 'owner',readTenantId:()=> 'tenant-1'},
    '@/lib/mobileStaffAuth':{requireOwnerAdmin:async()=>({ok:true,session:{user:{id:'staff'}},role:'owner',tenantId:'tenant-1',userId:'staff'})}};
}
const request = body=>new Request('https://fixture.invalid',{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json'}});

test('checkin_update permits exactly 24h but refuses 24h + 1ms before attendance RPC', async t=>{
  const db=fakeDb(); const now=Date.now(); t.mock.method(Date,'now',()=>now);
  db.tables.bookings=[{tenant_id:'tenant-1',id:FAMILY,scheduled_start:new Date(now+86400001).toISOString()}];
  let calls=0;db.client.rpc=async()=>{calls++;return {data:{}}};
  const api=fixtureModule('app/admin/check-in/actions.ts',{'@/lib/scheduling':{schedulingActor:async()=>({client:db.client,tenantId:'tenant-1'})}});
  assert.equal(actionResult(await api.checkInBookingAction(FAMILY)).status,422);assert.equal(calls,0);
  db.tables.bookings[0].scheduled_start=new Date(now+86400000).toISOString();
  assert.equal(actionResult(await api.checkInBookingAction(FAMILY)).status,200);assert.equal(calls,1);
});

test('activation, deferred cancellation and retry use definite refusals before charges',async()=>{
  const db=fakeDb(), mocks=fixtureApi(db);
  const member={tenant_id:'tenant-1',id:MEMBERSHIP,status:'pending_enrollment',plan_type:'otc',families:{primary_location_id:LOCATION}};
  db.tables.memberships.push(member);
  const body={membership_id:MEMBERSHIP,immediate:false};
  const activate=fixtureModule('app/api/memberships/activate/route.ts',mocks);
  const first=await activate.POST(request(body));assert.equal(first.status,422);assert.equal((await first.json()).status,'needs_payment_method');
  member.status='active';assert.equal((await activate.POST(request(body))).status,422);
  const calls=[];
  const cancel=fixtureModule('app/api/stripe/subscription/cancel/route.ts',mocks,async(_,init)=>{calls.push(JSON.parse(init.body));return Response.json({ok:true,cancelled_immediately:false})});
  assert.equal((await cancel.POST(request(body))).status,422);assert.equal(calls.length,0);
  member.plan_type='eft';member.stripe_subscription_id='sub_fixture';
  for(const payload of [body,{...body,cancel_date:'2099-12-01'}]) {assert.equal((await cancel.POST(request(payload))).status,200);assert.deepEqual(calls.at(-1),payload);}
  member.status='cancelled';let checks=0;
  const retry=fixtureModule('app/api/owner/memberships/[id]/retry-payment/route.ts',mocks,async(url,init)=>{assert.notEqual(init.method,'POST');checks++;assert.match(url,/status=open/);return Response.json({data:[]});});
  for(const status of ['cancelled','active']) {
    member.status=status;
    const res=await retry.POST(request({}),{params:{id:MEMBERSHIP}});assert.equal(res.status,422);
    const result=await res.json();assert.equal(result.notPerformed,true);assert.equal(result.ok,false);assert.match(result.error,/Nothing was charged/);
    assert.equal(checks,status==='cancelled'?0:1);
  }
});

test('saved-card POS, linked revenue, replay, receipt error and legacy resend',async()=>{
  const db=fakeDb(), mocks=fixtureApi(db);const to='fixture@example.test';
  Object.assign(db.tables,{pos_orders:[],pos_order_items:[],tenants:[{id:'tenant-1',name:'Fixture'}],payment_events:[]});
  db.tables.families.push({id:FAMILY,tenant_id:'tenant-1',primary_location_id:LOCATION,parent_email:to,stripe_customer_id:'cus_fixture'});
  const sends=[];let charges=0, fail=false;
  mocks['@/lib/email']={
    buildEmailSender:()=>({from:'shop@example.test'}),
    sendResendEmail:async mail=>{sends.push(mail);return fail?{ok:false,error:'Fixture declined email'}:{ok:true}},
    resolveEmailBranding:async(_sb,opts={})=>({theme:'light',businessName:opts.businessNameOverride||opts.fallbackBusinessName||'Fixture',logoUrl:null,locationName:null,replyToEmail:opts.replyToEmailOverride||null}),
    renderEmailLayout:(opts={})=>`<html><body><h1>${opts.heading||''}</h1></body></html>`,
    escapeEmailHtml:(s)=>String(s),
    getEmailPalette:()=>({accent:'#8a5f14',text:'#181614',textMuted:'#524e4a',textSubtle:'#57534e',border:'#ddd9ce'}),
  };
  mocks['@/lib/pos/staffAuth']={requireStaffPosAuth:async()=>({ok:true,tenantId:'tenant-1',userId:'fixture'})};
  mocks['@/lib/pos/finalizeOrder']=fixtureModule('lib/pos/finalizeOrder.ts',mocks);
  const api=fixtureModule('app/api/owner/pos/create-intent/route.ts',mocks,async(url,opts)=>{
    if(url.includes('/customers/'))return Response.json({invoice_settings:{default_payment_method:'pm_fixture'}});
    assert.equal(new URLSearchParams(opts.body).has('receipt_email'),false);charges++;
    return Response.json({id:'pi_fixture',status:'succeeded',latest_charge:{payment_method_details:{card:{brand:'visa',last4:'4242'}}}});
  });
  const body={family_id:FAMILY,location_id:LOCATION,customer_type:'family',payment_mode:'saved_card',idempotency_key:'demo-sale',items:[{item_type:'custom',quantity:1,unit_price_cents:100,name:'Demo',category:'other'}]};
  const sale=await (await api.POST(request(body))).json(); const order=db.tables.pos_orders[0],tx=db.tables.payment_events[0];
  assert.ok(tx,sale.error);assert.equal(sale.transaction_id,tx.id);assert.equal(tx.pos_order_id,order.id);assert.equal(order.receipt_email,to);
  assert.deepEqual([order.card_brand,order.card_last4],['visa','4242']);assert.equal(sale.receipt_sent,true);assert.ok(sale.receipt_sent_at);
  assert.equal(sends[0].to,to);assert.deepEqual(sale.categories,['other']);assert.equal(tx.revenue_category,'misc');
  order['payment_events.tenant_id']='tenant-1';order.payment_events=[tx];order.pos_order_items=body.items;
  assert.equal((await (await api.POST(request(body))).json()).transaction_id,tx.id);assert.equal(charges,1);assert.equal(sends.length,1);
  order.receipt_email=null;order.receipt_sent_at=null;
  const resend=fixtureModule('app/api/owner/transactions/resend-receipt/route.ts',mocks);
  const result=await resend.POST(request({transactionId:tx.id}));assert.equal(result.status,200);assert.equal(sends.length,2);assert.equal(sends[1].to,to);
  fail=true;const paid=await (await api.POST(request({...body,idempotency_key:'second-sale'}))).json();
  assert.equal(paid.status,'succeeded');assert.equal(paid.receipt_sent,false);assert.match(paid.receipt_error,/declined email/);assert.ok(paid.transaction_id);
});

test('workflow test email uses the existing simulated handler with explicit recipients and HTML',async()=>{
  const h=harness();const api=fixtureModule('app/api/crm/workflows/test-email/route.ts',{
    '@/lib/crm/context':{crmContext:async()=>({preview:true,locations:[{id:LOCATION,name:'Test'}]})},
    '@/lib/crm/connections':{applicationOrigin:()=> 'https://fixture.invalid'},'@/lib/crm/messaging':{},
  });
  h.respond(async({path,body})=>{
    const res=await api.POST(new Request('https://fixture.invalid'+path,{method:'POST',headers:{origin:'https://fixture.invalid','content-type':'application/json'},body:JSON.stringify(body)}));
    return {status:res.status,body:await res.json()};
  });
  for(const fields of [{test_emails:['test@example.test'],html:'<b>test</b>'},{to:'test@example.test',body:'Test'}]) {
    const out=await tool('crm_test_send').run(h.d,{location_id:LOCATION,channel:'email',fields:{...fields,subject:'Test'}});
    assert.equal(out.status,'succeeded',out.error);assert.equal(out.result.response.simulated,true);
  }
});

test('staff cancellation surfaces the actual credit result and does not invent one on repeat',async()=>{
  const db=fakeDb(), api=fixtureModule('app/api/bookings/cancel/route.ts',fixtureApi(db));
  for(const restored of [true,false]) {
    db.client.rpc=async(name,args)=>{
      assert.equal(name,'cancel_booking');assert.equal(args.p_override,true);
      return {data:{ok:true,credit_restored:restored,sessions_remaining:restored?4:-1}};
    };
    const res=await api.POST(request({booking_id:FAMILY}));
    assert.deepEqual(await res.json(),{ok:true,credit_restored:restored,sessionsRemaining:restored?4:null});
  }
});

test('waiver handlers allow entitled owner/admin sessions, never coaches',async()=>{
  for(const role of ['owner','admin','coach']) {
    const db=fakeDb(),mocks=fixtureApi(db);let writes=0;
    db.tables.families.push({tenant_id:'tenant-1',id:FAMILY,parent_email:'fixture@example.test'});
    db.tables.tenants=[{id:'tenant-1',name:'Fixture'}];
    mocks['@/lib/auth'].readAppRole=()=>role;
    mocks['next/cache']={revalidatePath:()=>{}};
    mocks['next/navigation']={redirect:()=>{throw Error('Denied')}};
    mocks['@/lib/email']={
      buildEmailSender:()=>({}),
      sendResendEmail:async()=>{writes++;return {ok:true}},
      resolveEmailBranding:async(_sb,opts={})=>({theme:'light',businessName:opts.businessNameOverride||opts.fallbackBusinessName||'Fixture',logoUrl:null,locationName:null,replyToEmail:opts.replyToEmailOverride||null}),
      renderEmailLayout:(opts={})=>`<html><body><h1>${opts.heading||''}</h1></body></html>`,
      escapeEmailHtml:(s)=>String(s),
      getEmailPalette:()=>({accent:'#8a5f14',text:'#181614',textMuted:'#524e4a',textSubtle:'#57534e',border:'#ddd9ce'}),
    };
    db.client.rpc=async(name,args)=>{assert.equal(name,'publish_waiver_version');assert.equal(args.p_tenant_id,'tenant-1');writes++;return {data:[{new_version:4}]}};
    const api=fixtureModule('app/admin/waivers/actions.ts',mocks);
    const form=new FormData();form.set('body_text','Example release');
    if(role==='coach') {
      await assert.rejects(api.publishNewWaiverVersion(null,form),/Denied/);
      assert.ok((await api.sendWaiverReminder(FAMILY)).error);assert.equal(writes,0);
    } else {
      assert.equal((await api.publishNewWaiverVersion(null,form)).version,4);
      assert.equal((await api.sendWaiverReminder(FAMILY)).ok,true);assert.equal(writes,2);
    }
  }
});

test('retry verifies invoice linkage, open balance and paid result, without creating or finalizing an invoice',async()=>{
  for (const [status,remaining,sub,expected] of [['draft',100,'sub_demo',422],['open',0,'sub_demo',422],['open',100,'wrong',502],['open',100,'sub_demo',200]]) {
    const db=fakeDb(),mocks=fixtureApi(db);let paid=0;
    db.tables.memberships.push({tenant_id:'tenant-1',id:MEMBERSHIP,status:'active',stripe_subscription_id:'sub_demo',families:{primary_location_id:LOCATION}});
    const api=fixtureModule('app/api/owner/memberships/[id]/retry-payment/route.ts',mocks,async(url,init)=>{
      if(url.includes('status=open')) return Response.json({data:[{id:'in_fixture'}]});
      if(url.endsWith('/invoices/in_fixture')) return Response.json({id:'in_fixture',status,amount_remaining:remaining,parent:{subscription_details:{subscription:sub}}});
      assert.match(url,/\/invoices\/in_fixture\/pay$/); assert.equal(init.method,'POST');paid++;return Response.json({status:'paid'});
    });
    const res=await api.POST(request({}),{params:{id:MEMBERSHIP}});
    assert.equal(res.status,expected);assert.equal(paid,expected===200?1:0);
  }
});

test('deferred EFT in the Edge handler updates the period or requested date; no immediate cancellation',async()=>{
  const db=fakeDb(); db.client.auth={getUser:async()=>({data:{user:{id:'fixture'}}})};
  db.tables.membership_admin_events=[];
  const member={tenant_id:'tenant-1',id:MEMBERSHIP,status:'active',plan_type:'eft',stripe_subscription_id:'sub_demo',families:{primary_location_id:LOCATION}};
  db.tables.memberships.push(member);
  const src=fs.readFileSync(path.join(root,'../supabase/functions/stripe-cancel-subscription/index.ts'),'utf8');
  const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  let handler;const calls=[];const period=Date.parse('2099-01-01T00:00:00Z')/1000;
  const deno={serve:fn=>{handler=fn},env:{get:()=> 'fixture'}};
  const provider=async(url,init)=>{
    assert.equal(init.method,'POST');assert.match(url,/subscriptions\/sub_demo$/);
    const params=new URLSearchParams(init.body);calls.push(params);
    return Response.json(params.has('cancel_at')?{cancel_at:Number(params.get('cancel_at'))}:{cancel_at_period_end:true,current_period_end:period});
  };
  new Function('exports','require','Deno','fetch',js)({},()=>({createClient:()=>db.client}),deno,provider);
  for(const date of [undefined,'2099-02-01']) {
    const req=request({membership_id:MEMBERSHIP,immediate:false,cancel_date:date});
    req.headers.set('Authorization',`Bearer fixture.${btoa(JSON.stringify({app_role:'owner',tenant_id:'tenant-1'}))}.fixture`);
    const res=await handler(req);const result=await res.json();assert.equal(res.status,200,result.error?.message);
    assert.equal(result.cancelled_immediately,false);assert.equal(member.status,'active');
    assert.equal(member.cancel_effective_at,date?'2099-02-01T23:59:59.000Z':new Date(period*1000).toISOString());
    assert.ok(calls.at(-1).has(date?'cancel_at':'cancel_at_period_end'));
  }
});

test('overview returns all and only the owner tenant locations and names the plan filters',async t=>{
  const h=harness();h.db.tables.locations.push({id:FAMILY,tenant_id:'tenant-2',name:'Excluded'});
  t.mock.method(require('../lib/supabase/ownerQueries.ts'),'getOwnerKPIs',async(db,tenant,strict)=>{
    assert.equal(tenant,'tenant-1');assert.equal(strict,true);return {activeMembers:1};
  });
  const overview=await agentToolsFor(h.d.ctx).find(x=>x.name==='get_location_overview').run(h.d,{});
  assert.equal(overview.scope,'Clearwater');assert.deepEqual(overview.locations.map(l=>l.id),[LOCATION]);
  h.respond(()=>({status:200,body:{plans:[]}}));
  const catalog=await tool('list_membership_plans').run(h.d,{});
  assert.match(catalog.scope,/active membership_plans.*No EFT\/OTC filter/);
});
