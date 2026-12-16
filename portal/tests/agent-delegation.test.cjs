// Unit checks for the delegated-agent building blocks (no network, no database).
const { test } = require('node:test');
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
  };
  function query(table) {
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
