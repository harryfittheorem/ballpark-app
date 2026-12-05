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
  const k1 = tokens.derivedIdempotencyKey('crm.send_text', { text: 'hi', thread_id: 't' }, now);
  const k2 = tokens.derivedIdempotencyKey('crm.send_text', { thread_id: 't', text: 'hi' }, now + 60_000);
  const k3 = tokens.derivedIdempotencyKey('crm.send_text', { thread_id: 't', text: 'hello' }, now);
  assert.equal(k1, k2, 'key order does not matter'); assert.notEqual(k1, k3);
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
