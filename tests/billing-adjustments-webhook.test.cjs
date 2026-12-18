const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { load, fixture } = require('./fixtures/billing-runtime.cjs');

const MIGRATION_PATH = path.join(
  __dirname,
  '../supabase/migrations/20261224210000_billing_adjustments_and_provider_inputs.sql',
);

function signEvent(body, secret = 'whsec_fixture') {
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return `t=${t},v1=${sig}`;
}

function loadWebhookHandler(f, { billingSafetyEnabled = false } = {}) {
  let handler;
  load('supabase/functions/stripe-webhook/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => f.db },
    __env: { BILLING_SAFETY_ENABLED: billingSafetyEnabled ? 'true' : 'false' },
    __serve: h => { handler = h; },
    __fetch: async (url, init = {}) => {
      const u = new URL(url);
      const stripePath = u.pathname.replace('/v1/', '') + u.search;
      const bodyObj = init.body ? Object.fromEntries(new URLSearchParams(init.body)) : undefined;
      return Response.json(
        await f.stripe(stripePath, init.headers?.['Stripe-Account'], bodyObj, init.headers?.['Idempotency-Key']),
      );
    },
  });
  return async (event) => {
    const body = JSON.stringify(event);
    return await handler(
      new Request('https://fixture.invalid/stripe-webhook', {
        method: 'POST',
        body,
        headers: { 'stripe-signature': signEvent(body) },
      }),
    );
  };
}

test('signed synthetic webhooks record full refund, partial refund, and dispute lifecycle with BILLING_SAFETY_ENABLED=false', async () => {
  const f = fixture();
  // Remove billing_reconciliation and billing_agreements to simulate Billing Safety OFF
  delete f.data.billing_reconciliation;
  delete f.data.billing_agreements;
  // Mirror real locations schema which includes tenant_id
  f.data.locations[0].tenant_id = f.a.tenant_id;

  const tenantId = f.a.tenant_id;
  const accountId = f.a.stripe_account_id;
  // Seed two paid payment_events:
  // 1) A legacy/pre-safety payment with stripe_account_id = null (matched via locations)
  // 2) A payment with stripe_account_id populated
  const p1 = {
    id: randomUUID(),
    tenant_id: tenantId,
    family_id: f.a.family_id,
    membership_id: f.a.membership_id,
    amount_cents: 10000,
    status: 'paid',
    payment_method: 'card',
    stripe_payment_intent_id: 'pi_full_refund',
    stripe_account_id: null,
    created_at: '2026-12-01T12:00:00.000Z',
  };
  const p2 = {
    id: randomUUID(),
    tenant_id: tenantId,
    family_id: f.a.family_id,
    membership_id: f.a.membership_id,
    amount_cents: 25000,
    status: 'paid',
    payment_method: 'card',
    stripe_payment_intent_id: 'pi_partial_and_dispute',
    stripe_account_id: accountId,
    created_at: '2026-12-02T12:00:00.000Z',
  };
  f.data.payment_events.push(p1, p2);

  // Provider objects for full refund on p1
  f.objects.set('ch_full', {
    id: 'ch_full',
    payment_intent: 'pi_full_refund',
    amount: 10000,
    amount_refunded: 10000,
    currency: 'usd',
    balance_transaction: { id: 'txn_full', fee: 320, net: 9680 },
  });
  f.objects.set('re_full_1', {
    id: 're_full_1',
    amount: 10000,
    status: 'succeeded',
    reason: 'requested_by_customer',
    payment_intent: 'pi_full_refund',
    charge: 'ch_full',
    metadata: {},
  });

  // Provider objects for partial refund + dispute lifecycle on p2
  f.objects.set('ch_part', {
    id: 'ch_part',
    payment_intent: 'pi_partial_and_dispute',
    amount: 25000,
    amount_refunded: 5000,
    currency: 'usd',
    balance_transaction: { id: 'txn_part', fee: 755, net: 24245 },
  });
  f.objects.set('re_part_1', {
    id: 're_part_1',
    amount: 5000,
    status: 'succeeded',
    reason: 'duplicate',
    payment_intent: 'pi_partial_and_dispute',
    charge: 'ch_part',
    metadata: {},
  });
  f.objects.set('dp_1', {
    id: 'dp_1',
    amount: 20000,
    status: 'needs_response',
    reason: 'fraudulent',
    payment_intent: 'pi_partial_and_dispute',
    charge: 'ch_part',
  });

  const send = loadWebhookHandler(f, { billingSafetyEnabled: false });

  // 1. Full refund via refund.created + duplicate + charge.refunded -> exactly 1 row, original payment untouched
  assert.equal((await send({ type: 'refund.created', account: accountId, data: { object: { id: 're_full_1', status: 'pending' } } })).status, 200);
  assert.equal((await send({ type: 'refund.updated', account: accountId, data: { object: { id: 're_full_1', status: 'pending' } } })).status, 200);
  assert.equal((await send({ type: 'charge.refunded', account: accountId, data: { object: { id: 'ch_full' } } })).status, 200);

  const fullRefundRows = f.data.billing_adjustments.filter(a => a.payment_event_id === p1.id);
  assert.equal(fullRefundRows.length, 1);
  assert.equal(fullRefundRows[0].amount_cents, 10000);
  assert.equal(fullRefundRows[0].state, 'succeeded');
  assert.equal(fullRefundRows[0].reason, 'Stripe refund: requested_by_customer');
  assert.equal(p1.status, 'paid');
  assert.equal(p1.amount_cents, 10000);

  // 2. Partial refund on p2
  assert.equal((await send({ type: 'refund.created', account: accountId, data: { object: { id: 're_part_1' } } })).status, 200);
  const partRefundRows = f.data.billing_adjustments.filter(a => a.payment_event_id === p2.id && a.kind === 'refund');
  assert.equal(partRefundRows.length, 1);
  assert.equal(partRefundRows[0].amount_cents, 5000);
  assert.equal(partRefundRows[0].reason, 'Stripe refund: duplicate');

  // 3. Dispute lifecycle: needs_response -> under_review -> won -> lost + out-of-order stale payload
  assert.equal((await send({ type: 'charge.dispute.created', account: accountId, data: { object: { id: 'dp_1', status: 'needs_response' } } })).status, 200);
  assert.equal(f.data.billing_adjustments.find(a => a.stripe_object_id === 'dp_1').state, 'needs_response');

  f.objects.get('dp_1').status = 'under_review';
  assert.equal((await send({ type: 'charge.dispute.updated', account: accountId, data: { object: { id: 'dp_1', status: 'under_review' } } })).status, 200);
  assert.equal(f.data.billing_adjustments.find(a => a.stripe_object_id === 'dp_1').state, 'under_review');

  f.objects.get('dp_1').status = 'won';
  assert.equal((await send({ type: 'charge.dispute.closed', account: accountId, data: { object: { id: 'dp_1', status: 'won' } } })).status, 200);
  assert.equal(f.data.billing_adjustments.find(a => a.stripe_object_id === 'dp_1').state, 'won');

  // Out-of-order stale event after lost: provider is 'lost', stale event says 'needs_response' -> current state 'lost' wins, no duplicates
  f.objects.get('dp_1').status = 'lost';
  assert.equal((await send({ type: 'charge.dispute.updated', account: accountId, data: { object: { id: 'dp_1', status: 'needs_response' } } })).status, 200);
  assert.equal((await send({ type: 'charge.dispute.closed', account: accountId, data: { object: { id: 'dp_1', status: 'lost' } } })).status, 200);
  const disputeRows = f.data.billing_adjustments.filter(a => a.payment_event_id === p2.id && a.kind === 'dispute');
  assert.equal(disputeRows.length, 1);
  assert.equal(disputeRows[0].state, 'lost');
  assert.equal(disputeRows[0].amount_cents, 20000);
  assert.equal(p2.status, 'paid');

  // 4. Wrong connected account fails closed with 503 (retryable, no cross-tenant leak)
  f.objects.set('re_wrong_acct', {
    id: 're_wrong_acct',
    amount: 1000,
    status: 'succeeded',
    payment_intent: 'pi_full_refund',
    charge: 'ch_full',
    metadata: {},
  });
  const wrongAcctRes = await send({
    type: 'refund.created',
    account: 'acct_other_tenant',
    data: { object: { id: 're_wrong_acct' } },
  });
  assert.equal(wrongAcctRes.status, 503);
  assert.equal(f.data.billing_adjustments.filter(a => a.stripe_object_id === 're_wrong_acct').length, 0);
});

test('standalone adjustment migration is idempotent, enforces immutability guard, and scopes RLS to owner/admin reads', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'billing-adj-pg-'));
  const bin = path.dirname(execFileSync('which', ['psql'], { encoding: 'utf8' }).trim());
  const args = ['-h', dir, '-U', 'billing_test', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-X', '-Atq'];
  const sql = input => execFileSync(path.join(bin, 'psql'), args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  const rejected = (input, pattern) => assert.throws(() => sql(input), pattern);
  let started = false;
  try {
    execFileSync(path.join(bin, 'initdb'), ['-D', path.join(dir, 'data'), '-U', 'billing_test', '-A', 'trust', '--no-locale'], { stdio: 'pipe' });
    execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), '-l', path.join(dir, 'log'), '-o', `-k ${dir} -c listen_addresses=''`, '-w', 'start'], { stdio: 'pipe' });
    started = true;

    // Minimal auth.jwt() shim + base schema
    sql(`
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
        SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
      $$;
    `);
    sql(fs.readFileSync(path.join(__dirname, 'fixtures/billing-schema.sql'), 'utf8'));

    const migrationSql = fs.readFileSync(MIGRATION_PATH, 'utf8');
    // Run migration TWICE to verify idempotency
    sql(migrationSql);
    sql(migrationSql);

    // Ensure other Billing Safety tables were NOT created
    assert.equal(sql(`SELECT to_regclass('public.billing_agreements') IS NULL`), 't');
    assert.equal(sql(`SELECT to_regclass('public.billing_obligations') IS NULL`), 't');
    assert.equal(sql(`SELECT to_regclass('public.billing_reconciliation') IS NULL`), 't');

    const t1 = '00000000-0000-0000-0000-000000000001';
    const t2 = '00000000-0000-0000-0000-000000000002';
    const f1 = '20000000-0000-0000-0000-000000000001';
    const f2 = '20000000-0000-0000-0000-000000000002';
    const pe1 = '50000000-0000-0000-0000-000000000001';
    const pe2 = '50000000-0000-0000-0000-000000000002';
    const adj1 = '60000000-0000-0000-0000-000000000001';
    const adj2 = '60000000-0000-0000-0000-000000000002';

    sql(`
      INSERT INTO payment_events(id, tenant_id, family_id, amount_cents, status, payment_method, stripe_payment_intent_id)
      VALUES ('${pe1}', '${t1}', '${f1}', 10000, 'paid', 'card', 'pi_t1'),
             ('${pe2}', '${t2}', '${f2}', 15000, 'paid', 'card', 'pi_t2');
      INSERT INTO billing_adjustments(id, tenant_id, payment_event_id, stripe_account_id, kind, amount_cents, reason, stripe_object_id, state)
      VALUES ('${adj1}', '${t1}', '${pe1}', 'acct_one', 'refund', 4000, 'Stripe refund: requested_by_customer', 're_t1', 'succeeded'),
             ('${adj2}', '${t2}', '${pe2}', 'acct_two', 'dispute', 15000, 'Stripe dispute: fraudulent', 'dp_t2', 'needs_response');
    `);

    // Immutability guard: DELETE blocked, identity/amount update blocked, settled refund state regression blocked
    rejected(`DELETE FROM billing_adjustments WHERE id='${adj1}'`, /cannot be deleted/);
    rejected(`UPDATE billing_adjustments SET amount_cents=5000 WHERE id='${adj1}'`, /immutable/);
    sql(`UPDATE billing_adjustments SET state='pending' WHERE id='${adj1}'`);
    assert.equal(sql(`SELECT state FROM billing_adjustments WHERE id='${adj1}'`), 'succeeded');

    // Dispute state progression allowed
    sql(`UPDATE billing_adjustments SET state='won' WHERE id='${adj2}'`);
    assert.equal(sql(`SELECT state FROM billing_adjustments WHERE id='${adj2}'`), 'won');

    // Tenant-scoped RLS: owner/admin of t1 see only t1; parent sees 0; authenticated cannot write
    assert.equal(
      sql(`BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '{"tenant_id":"${t1}","app_role":"owner"}'; SELECT count(*) FROM billing_adjustments; COMMIT;`),
      '1',
    );
    assert.equal(
      sql(`BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '{"tenant_id":"${t1}","app_role":"admin"}'; SELECT count(*) FROM billing_adjustments; COMMIT;`),
      '1',
    );
    assert.equal(
      sql(`BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '{"tenant_id":"${t1}","app_role":"parent"}'; SELECT count(*) FROM billing_adjustments; COMMIT;`),
      '0',
    );
    rejected(
      `BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '{"tenant_id":"${t1}","app_role":"owner"}'; INSERT INTO billing_adjustments(id,tenant_id,payment_event_id,stripe_account_id,kind,amount_cents,reason) VALUES('60000000-0000-0000-0000-000000000099','${t1}','${pe1}','acct_one','refund',100,'Hack'); COMMIT;`,
      /permission denied/,
    );
  } finally {
    if (started) execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), '-m', 'immediate', '-w', 'stop'], { stdio: 'pipe' });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
