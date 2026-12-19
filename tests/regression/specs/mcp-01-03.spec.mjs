/**
 * MCP-01, MCP-02, and MCP-03.
 * Unauthenticated calls are rejected. A portal session can propose and
 * cannot charge. A delegated token is bound to this server, and reusing
 * a refresh token revokes the connection. The payment tool used here is
 * payment_waive, which does not move money, and it is called with an
 * id that is not a real payment. No card is submitted.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { expect, test } from '../fixtures.mjs';
import { assertSafeRegressionEnvironment, regressionReadiness } from '../env-guard.mjs';
import {
  assertFriscoStripeUnchanged,
  chargeToolNames,
  friscoStripeSnapshot,
  serviceAdmin,
} from '../batch-2b.mjs';
import { MEMBER_FAMILY_ID, MEMBER_KID_ID, MEMBER_MEMBERSHIP_ID } from '../member-session.mjs';

const CHARGE_NAMES = ['payment_retry', 'payment_waive', 'payment_change_billing_date', 'payment_reset_failures'];

function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

async function rpc(request, method, params, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await request.post('/api/mcp', {
    headers,
    data: { jsonrpc: '2.0', id: 1, method, params },
  });
  const body = await response.json().catch(() => null);
  return { status: response.status(), headers: response.headers(), body };
}

test.beforeEach(() => {
  assertSafeRegressionEnvironment(process.env);
  const readiness = regressionReadiness(process.env);
  test.skip(!readiness.configured, readiness.notice);
});

test('MCP-01 unauthenticated initialize is rejected and GET is not allowed', async ({ request }) => {
  const posted = await rpc(request, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'e2e-regression', version: '0' },
  });
  expect(posted.status).toBe(401);
  expect(posted.body?.error?.code).toBeTruthy();
  const challenge = posted.headers['www-authenticate'] ?? '';
  expect(challenge).toMatch(/resource_metadata="[^"]*\/\.well-known\/oauth-protected-resource"/);
  const got = await request.get('/api/mcp');
  expect(got.status()).toBe(405);
  expect(got.headers().allow ?? '').toMatch(/POST/);
});

test('MCP-02 a portal session proposes and does not charge', async ({ ownerPage }) => {
  test.setTimeout(90_000);
  const admin = serviceAdmin();
  test.skip(!admin, 'BLOCKED MCP-02: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const stripeBefore = await friscoStripeSnapshot(admin);
  const beforeFamily = await admin.from('families').select('parent_first_name').eq('id', MEMBER_FAMILY_ID).maybeSingle();
  if (beforeFamily.error || !beforeFamily.data) throw new Error(`MCP-02 family: ${beforeFamily.error?.message ?? 'missing'}`);
  const beforeBookings = await admin.from('bookings').select('id').eq('kid_id', MEMBER_KID_ID);
  if (beforeBookings.error) throw new Error(`MCP-02 bookings: ${beforeBookings.error.message}`);
  const beforePayments = await admin.from('payment_events').select('id', { count: 'exact', head: true }).eq('family_id', MEMBER_FAMILY_ID);
  if (beforePayments.error) throw new Error(`MCP-02 payments: ${beforePayments.error.message}`);
  try {
    const opened = await rpc(ownerPage.request, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'e2e-regression', version: '0' },
    });
    expect(opened.status).toBe(200);
    expect(opened.body?.result?.serverInfo?.name).toBe('clubhouse-portal');
    const listed = await rpc(ownerPage.request, 'tools/list', {});
    expect(listed.status).toBe(200);
    const names = (listed.body?.result?.tools ?? []).map((tool) => tool.name);
    expect(names).toContain('propose_update_member_details');
    const charging = chargeToolNames(names);
    if (charging.length) throw new Error(`MCP-02: portal session lists charge tools ${charging.join(', ')}`);
    for (const name of CHARGE_NAMES) {
      if (names.includes(name)) throw new Error(`MCP-02: portal session lists ${name}`);
    }
    const proposed = await rpc(ownerPage.request, 'tools/call', {
      name: 'propose_update_member_details',
      arguments: { membershipId: MEMBER_MEMBERSHIP_ID, parentFirstName: 'e2e-Proposed' },
    });
    expect(proposed.status).toBe(200);
    const data = proposed.body?.result?.structuredContent ?? {};
    const text = JSON.stringify(proposed.body?.result ?? {});
    if (proposed.body?.result?.isError) throw new Error(`MCP-02: propose failed ${text}`);
    if (!/Nothing has been changed/i.test(text)) {
      throw new Error('MCP-02: propose_update_member_details did not return a proposal');
    }
    expect(data.confirmIn || text).toMatch(/Nothing has been changed/i);
    const afterFamily = await admin.from('families').select('parent_first_name').eq('id', MEMBER_FAMILY_ID).maybeSingle();
    if (afterFamily.data?.parent_first_name !== beforeFamily.data.parent_first_name) {
      throw new Error('MCP-02: the proposal changed the parent name');
    }
    const afterBookings = await admin.from('bookings').select('id').eq('kid_id', MEMBER_KID_ID);
    if ((afterBookings.data ?? []).length !== (beforeBookings.data ?? []).length) {
      throw new Error('MCP-02: the proposal changed the booking count');
    }
    const afterPayments = await admin.from('payment_events').select('id', { count: 'exact', head: true }).eq('family_id', MEMBER_FAMILY_ID);
    if ((afterPayments.count ?? 0) !== (beforePayments.count ?? 0)) {
      throw new Error('MCP-02: the proposal created a payment_events row');
    }
  } finally {
    const restore = await admin.from('families').update({ parent_first_name: beforeFamily.data.parent_first_name }).eq('id', MEMBER_FAMILY_ID);
    if (restore.error) throw new Error(`MCP-02 restore: ${restore.error.message}`);
    assertFriscoStripeUnchanged(stripeBefore, await friscoStripeSnapshot(admin));
  }
});

test('MCP-03 delegated token is bound to this server and refresh reuse revokes it', async ({ ownerPage }) => {
  test.setTimeout(120_000);
  const admin = serviceAdmin();
  test.skip(!admin, 'BLOCKED MCP-03: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const stripeBefore = await friscoStripeSnapshot(admin);
  const base = process.env.REGRESSION_BASE_URL.replace(/\/$/, '');
  const resource = `${base}/api/mcp`;
  const stamp = `e2e-mcp-${Date.now().toString(36)}`;
  const redirectUri = 'http://127.0.0.1/e2e-callback';
  let clientId = null;
  let grantId = null;
  const paymentsBefore = await admin.from('payment_events').select('id');
  if (paymentsBefore.error) throw new Error(`MCP-03 payments: ${paymentsBefore.error.message}`);
  const paymentIdsBefore = new Set((paymentsBefore.data ?? []).map((row) => row.id));
  try {
    const registered = await ownerPage.request.post('/api/oauth/register', {
      data: {
        client_name: stamp,
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: 'none',
        software_id: 'e2e-regression',
      },
    });
    expect(registered.status()).toBe(201);
    const client = await registered.json();
    clientId = client.client_id;
    if (!clientId) throw new Error('MCP-03: client registration returned no client_id');

    const foreign = pkce();
    const rejected = await ownerPage.request.post('/api/oauth/authorize', {
      form: {
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        code_challenge: foreign.challenge,
        code_challenge_method: 'S256',
        resource: 'https://e2e-other.example/api/mcp',
        decision: 'approve',
        state: 'e2e-foreign',
      },
      maxRedirects: 0,
    });
    const foreignLocation = rejected.headers().location ?? '';
    if (rejected.status() !== 303 || !/error=invalid_target/.test(foreignLocation)) {
      throw new Error(`MCP-03: a foreign resource was not rejected (${rejected.status()} ${foreignLocation})`);
    }

    const { verifier, challenge } = pkce();
    const approved = await ownerPage.request.post('/api/oauth/authorize', {
      form: {
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        resource,
        decision: 'approve',
        state: 'e2e-ok',
        label: stamp,
      },
      maxRedirects: 0,
    });
    const location = approved.headers().location ?? '';
    const code = new URL(location, redirectUri).searchParams.get('code');
    if (approved.status() !== 303 || !code) {
      throw new Error(`MCP-03: approval did not return a code (${approved.status()})`);
    }
    const traded = await ownerPage.request.post('/api/oauth/token', {
      form: {
        grant_type: 'authorization_code',
        code,
        client_id: clientId,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        resource,
      },
    });
    expect(traded.status()).toBe(200);
    const tokens = await traded.json();
    if (!tokens.access_token?.startsWith('cha_') || !tokens.refresh_token?.startsWith('chr_')) {
      throw new Error('MCP-03: token response did not include cha_ and chr_ tokens');
    }
    const listed = await rpc(ownerPage.request, 'tools/list', {}, tokens.access_token);
    expect(listed.status).toBe(200);
    const names = (listed.body?.result?.tools ?? []).map((tool) => tool.name);
    expect(names).toContain('payment_waive');
    expect(names).toContain('operation_status');

    const audience = await admin.from('agent_tokens')
      .select('audience, kind')
      .eq('token_hash', createHash('sha256').update(tokens.access_token).digest('hex'))
      .maybeSingle();
    if (audience.error) throw new Error(`MCP-03 audience: ${audience.error.message}`);
    if (audience.data?.kind !== 'access' || audience.data.audience !== resource) {
      throw new Error('MCP-03: the access token is not bound to this server\'s /api/mcp');
    }

    const waived = await rpc(ownerPage.request, 'tools/call', {
      name: 'payment_waive',
      arguments: { payment_event_id: randomUUID() },
    }, tokens.access_token);
    const waiveData = waived.body?.result?.structuredContent ?? waived.body?.result ?? {};
    const operationId = waiveData.operation_id ?? waiveData.structuredContent?.operation_id;
    if (!operationId) throw new Error(`MCP-03: payment_waive did not return an operation id (${JSON.stringify(waived.body)})`);
    if (waiveData.status === 'succeeded' && waived.body?.result?.isError !== true) {
      throw new Error('MCP-03: payment_waive was treated as succeeded before operation_status');
    }
    const statusCall = await rpc(ownerPage.request, 'tools/call', {
      name: 'operation_status',
      arguments: { operation_id: operationId },
    }, tokens.access_token);
    const operation = statusCall.body?.result?.structuredContent ?? {};
    if (operation.status === 'succeeded') {
      throw new Error('MCP-03: operation_status said the missing payment was waived');
    }
    if (statusCall.body?.result?.isError !== true && operation.status !== 'failed' && operation.status !== 'blocked' && operation.status !== 'needs_reconciliation') {
      throw new Error(`MCP-03: operation ${operationId} is ${operation.status ?? 'unknown'} and was not marked unsuccessful`);
    }

    const rotated = await ownerPage.request.post('/api/oauth/token', {
      form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId },
    });
    expect(rotated.status()).toBe(200);
    const next = await rotated.json();
    if (!next.refresh_token || next.refresh_token === tokens.refresh_token) {
      throw new Error('MCP-03: refresh did not rotate the refresh token');
    }
    const reused = await ownerPage.request.post('/api/oauth/token', {
      form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId },
    });
    const reusedBody = await reused.json().catch(() => ({}));
    if (reused.status() !== 400 || reusedBody.error !== 'invalid_grant') {
      throw new Error(`MCP-03: refresh reuse returned ${reused.status()} ${reusedBody.error ?? ''}`);
    }
    const afterRevoke = await rpc(ownerPage.request, 'tools/list', {}, next.access_token);
    if (afterRevoke.status !== 401) {
      throw new Error(`MCP-03: the rotated access token still works after refresh reuse (${afterRevoke.status})`);
    }
    const paymentsAfter = await admin.from('payment_events').select('id, family_id, status, created_at');
    if (paymentsAfter.error) throw new Error(`MCP-03 payments: ${paymentsAfter.error.message}`);
    const created = (paymentsAfter.data ?? []).filter((row) => !paymentIdsBefore.has(row.id));
    if (created.length) {
      throw new Error(`MCP-03: the delegated payment tool created a payment_events row: ${JSON.stringify(created)}`);
    }
  } finally {
    if (clientId) {
      const grants = await admin.from('agent_grants').select('id').eq('client_id', clientId);
      for (const grant of grants.data ?? []) {
        grantId = grant.id;
        await admin.from('agent_operations').delete().eq('grant_id', grant.id);
        await admin.from('agent_tokens').delete().eq('grant_id', grant.id);
        await admin.from('agent_auth_codes').delete().eq('grant_id', grant.id);
        await admin.from('agent_grants').delete().eq('id', grant.id);
      }
      await admin.from('agent_clients').delete().eq('id', clientId);
    }
    if (grantId) {
      await admin.from('agent_operations').delete().eq('grant_id', grantId);
    }
    assertFriscoStripeUnchanged(stripeBefore, await friscoStripeSnapshot(admin));
  }
});
