const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { load, fixture } = require('./fixtures/billing-runtime.cjs');

const MIGRATIONS = [
  '../supabase/migrations/20261216020000_scheduled_charges_cancelled_status.sql',
  '../supabase/migrations/20261224220000_scheduled_charges_idempotency_and_retries.sql',
].map(p => path.join(__dirname, p));

test('claim_due_scheduled_charges migration is idempotent, prevents double-claims, reclaims stale processing, and retries eligible failed charges', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-charges-pg-'));
  const bin = path.dirname(execFileSync('which', ['psql'], { encoding: 'utf8' }).trim());
  const args = ['-h', dir, '-U', 'sched_test', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-X', '-Atq'];
  const sql = input => execFileSync(path.join(bin, 'psql'), args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  const rejected = (input, pattern) => assert.throws(() => sql(input), pattern);
  let started = false;
  try {
    execFileSync(path.join(bin, 'initdb'), ['-D', path.join(dir, 'data'), '-U', 'sched_test', '-A', 'trust', '--no-locale'], { stdio: 'pipe' });
    execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), '-l', path.join(dir, 'log'), '-o', `-k ${dir} -c listen_addresses=''`, '-w', 'start'], { stdio: 'pipe' });
    started = true;

    sql(`
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid; $$;
    `);
    sql(fs.readFileSync(path.join(__dirname, 'fixtures/billing-schema.sql'), 'utf8'));
    for (const file of MIGRATIONS) sql(fs.readFileSync(file, 'utf8'));
    // Run the new migration a second time to verify idempotency
    sql(fs.readFileSync(MIGRATIONS[1], 'utf8'));

    const t1 = '00000000-0000-0000-0000-000000000002';
    const f1 = '20000000-0000-0000-0000-000000000002';
    const m1 = '30000000-0000-0000-0000-000000000002';
    const scPending = '70000000-0000-0000-0000-000000000001';
    const scRetryDue = '70000000-0000-0000-0000-000000000002';
    const scRetryExhausted = '70000000-0000-0000-0000-000000000003';
    const scStaleProc = '70000000-0000-0000-0000-000000000004';
    const scFuture = '70000000-0000-0000-0000-000000000005';

    sql(`
      INSERT INTO scheduled_charges (id, tenant_id, family_id, membership_id, amount_cents, charge_date, status, attempt_count, max_attempts, next_retry_at, claimed_at)
      VALUES
        ('${scPending}', '${t1}', '${f1}', '${m1}', 15000, '2026-12-16', 'pending', 0, 4, NULL, NULL),
        ('${scRetryDue}', '${t1}', '${f1}', '${m1}', 12000, '2026-12-14', 'failed', 1, 4, now() - interval '1 hour', NULL),
        ('${scRetryExhausted}', '${t1}', '${f1}', '${m1}', 10000, '2026-12-10', 'failed', 4, 4, now() - interval '1 hour', NULL),
        ('${scStaleProc}', '${t1}', '${f1}', '${m1}', 18000, '2026-12-15', 'processing', 0, 4, NULL, now() - interval '45 minutes'),
        ('${scFuture}', '${t1}', '${f1}', '${m1}', 9000, '2026-12-25', 'pending', 0, 4, NULL, NULL);
    `);

    // First claim should claim pending + retryDue + staleProc (3 rows), skipping exhausted & future
    const claimed = sql(`SELECT id FROM claim_due_scheduled_charges('2026-12-16', 30) ORDER BY id`).split('\n').filter(Boolean);
    assert.deepEqual(claimed, [scPending, scRetryDue, scStaleProc]);

    // Immediate overlapping call claims 0 rows (no double-charge possible!)
    assert.equal(sql(`SELECT count(*) FROM claim_due_scheduled_charges('2026-12-16', 30)`), '0');

    // Authenticated role cannot execute claim_due_scheduled_charges
    rejected(
      `BEGIN; SET LOCAL ROLE authenticated; SELECT count(*) FROM claim_due_scheduled_charges('2026-12-16', 30); COMMIT;`,
      /permission denied/,
    );
  } finally {
    if (started) execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), '-m', 'immediate', '-w', 'stop'], { stdio: 'pipe' });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('collect-scheduled-charges legacy path uses Idempotency-Key, reconciles interrupted charges without double-charging, and retries failed balances', async () => {
  const f = fixture();
  f.data.families[0].parent_email = 'parent@example.com';
  f.data.families[0].parent_first_name = 'Alex';
  f.data.families[0].parent_last_name = 'Rivera';
  f.data.families[0].stripe_connected_customer_id = 'cus_fixture';
  f.data.scheduled_charges = [];

  const scRetryId = randomUUID();
  const scInterruptedId = randomUUID();
  const today = new Date().toISOString().slice(0, 10);

  f.data.scheduled_charges.push(
    {
      id: scRetryId,
      tenant_id: f.a.tenant_id,
      family_id: f.a.family_id,
      membership_id: f.a.membership_id,
      amount_cents: 15000,
      charge_date: today,
      status: 'pending',
      stripe_payment_intent_id: null,
      failure_reason: null,
      attempt_count: 0,
      max_attempts: 4,
      next_retry_at: null,
      claimed_at: null,
      claim_token: null,
    },
    {
      id: scInterruptedId,
      tenant_id: f.a.tenant_id,
      family_id: f.a.family_id,
      membership_id: f.a.membership_id,
      amount_cents: 20000,
      charge_date: today,
      status: 'processing',
      stripe_payment_intent_id: 'pi_already_captured',
      failure_reason: null,
      attempt_count: 0,
      max_attempts: 4,
      next_retry_at: null,
      claimed_at: new Date(Date.now() - 45 * 60_000).toISOString(),
      claim_token: randomUUID(),
    },
  );

  // Add claim_due_scheduled_charges RPC handler to fixture db
  const origRpc = f.db.rpc;
  f.db.rpc = async (name, params) => {
    if (name !== 'claim_due_scheduled_charges') return origRpc(name, params);
    const nowMs = Date.now();
    const staleMs = nowMs - (params.p_stale_minutes ?? 30) * 60_000;
    const claimed = [];
    for (const row of f.data.scheduled_charges) {
      const eligible =
        (row.status === 'pending' && row.charge_date <= params.p_today) ||
        (row.status === 'failed' && row.attempt_count < row.max_attempts && row.next_retry_at && Date.parse(row.next_retry_at) <= nowMs) ||
        (row.status === 'processing' && (!row.claimed_at || Date.parse(row.claimed_at) <= staleMs));
      if (!eligible) continue;
      row.status = 'processing';
      row.claimed_at = new Date(nowMs).toISOString();
      row.claim_token = randomUUID();
      claimed.push({ ...row });
    }
    return { data: claimed, error: null };
  };

  let declineNextCharge = true;
  const piPostCalls = [];
  let handler;
  load('supabase/functions/collect-scheduled-charges/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => f.db },
    __env: { BILLING_SAFETY_ENABLED: 'false' },
    __serve: h => { handler = h; },
    __fetch: async (url, init = {}) => {
      const u = new URL(url);
      if (u.pathname === '/v1/customers/cus_fixture') {
        return Response.json({ id: 'cus_fixture', invoice_settings: { default_payment_method: 'pm_card_1' } });
      }
      if (u.pathname === '/v1/payment_intents/pi_already_captured' && (!init.method || init.method === 'GET')) {
        return Response.json({ id: 'pi_already_captured', status: 'succeeded' });
      }
      if (u.pathname === '/v1/payment_intents/pi_declined_1' && (!init.method || init.method === 'GET')) {
        return Response.json({ id: 'pi_declined_1', status: 'requires_payment_method' });
      }
      if (u.pathname === '/v1/payment_intents' && init.method === 'POST') {
        piPostCalls.push({
          idempotencyKey: init.headers?.['Idempotency-Key'],
          body: Object.fromEntries(new URLSearchParams(init.body)),
        });
        if (declineNextCharge) {
          return Response.json({
            id: 'pi_declined_1',
            status: 'requires_payment_method',
            last_payment_error: { message: 'Your card has insufficient funds.' },
          });
        }
        return Response.json({ id: 'pi_retry_ok_2', status: 'succeeded' });
      }
      throw new Error(`Unexpected fetch: ${init.method ?? 'GET'} ${url}`);
    },
  });

  const runJob = () => handler(new Request('https://fixture.invalid/collect-scheduled-charges', {
    method: 'POST',
    headers: { Authorization: 'Bearer service-fixture' },
  }));

  // Run 1:
  // - scInterruptedId already succeeded at Stripe -> settled as 'paid' WITHOUT creating a second PaymentIntent
  // - scRetryId declines -> marked 'failed', attempt_count=1, next_retry_at set ~24h ahead, Idempotency-Key sent
  const r1 = await (await runJob()).json();
  assert.equal(r1.ok, true);
  assert.equal(r1.collected, 1);
  assert.equal(r1.failed, 1);
  assert.equal(piPostCalls.length, 1);
  assert.equal(piPostCalls[0].idempotencyKey, `scheduled-charge-${scRetryId}-attempt-1`);

  const interruptedRow = f.data.scheduled_charges.find(r => r.id === scInterruptedId);
  assert.equal(interruptedRow.status, 'paid');
  assert.equal(f.data.payment_events.filter(e => e.stripe_payment_intent_id === 'pi_already_captured' && e.status === 'paid').length, 1);

  const retryRow = f.data.scheduled_charges.find(r => r.id === scRetryId);
  assert.equal(retryRow.status, 'failed');
  assert.equal(retryRow.attempt_count, 1);
  assert.ok(retryRow.next_retry_at, 'failed balance should schedule automatic retry');

  // Run 2 (before next_retry_at): nothing eligible -> 0 Stripe calls
  const r2 = await (await runJob()).json();
  assert.equal(r2.collected, 0);
  assert.equal(r2.failed, 0);
  assert.equal(piPostCalls.length, 1);

  // Run 3 (after next_retry_at elapses and parent updates card): retries with attempt-2 key and succeeds!
  retryRow.next_retry_at = new Date(Date.now() - 60_000).toISOString();
  declineNextCharge = false;
  const r3 = await (await runJob()).json();
  assert.equal(r3.collected, 1);
  assert.equal(r3.failed, 0);
  assert.equal(piPostCalls.length, 2);
  assert.equal(piPostCalls[1].idempotencyKey, `scheduled-charge-${scRetryId}-attempt-2`);
  assert.equal(retryRow.status, 'paid');
  assert.equal(retryRow.attempt_count, 2);
  assert.equal(retryRow.next_retry_at, null);
  assert.equal(retryRow.failure_reason, null);
  assert.equal(f.data.memberships[0].status, 'active');
});
