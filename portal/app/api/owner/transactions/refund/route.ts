import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
/**
 * POST /api/owner/transactions/refund
 *
 * Initiates a guarded refund for a paid transaction using the platform's
 * billingSafety refund engine, protected by actionGuard rate limits and
 * Idempotency-Key replay/in-flight locking.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { billingSafetyEnabled, provider, refund } from '@/lib/stripe/billingSafety';
import { AGENT_CEILING_HEADER, ceilingDenial } from '@/lib/agent/ceiling';
import {
  claimIdempotencyKey,
  completeIdempotencyKey,
  consumeActionLimit,
  rateLimitResponse,
  readIdempotencyKey,
  releaseIdempotencyKey,
  withIdempotencyHold,
  type IdempotencyHold,
} from '@/lib/actionGuard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handlePost(req: NextRequest, hold: IdempotencyHold) {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && !agentTarget(session?.user?.id)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session);
  if (!tenantId) return NextResponse.json({ error: 'No tenant in session' }, { status: 401 });

  let body: { transactionId?: string; reason?: string; idempotencyKey?: string };
  try {
    body = await req.json() as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const transactionId = body.transactionId?.trim();
  if (!transactionId) {
    return NextResponse.json({ error: 'transactionId is required' }, { status: 422 });
  }

  const rawIdemKey = readIdempotencyKey(req, body);
  const idemKey = rawIdemKey ? `tx-refund:${tenantId}:${rawIdemKey}` : null;
  if (idemKey) {
    const claim = claimIdempotencyKey(idemKey);
    if (claim.state === 'in_flight') {
      return NextResponse.json({ error: 'This refund is already in progress. Please wait.' }, { status: 409 });
    }
    if (claim.state === 'replay') {
      return NextResponse.json(claim.responseBody, { status: claim.responseStatus });
    }
    hold.key = idemKey;
  }

  const tenantLimit = consumeActionLimit(`tx-refund:${tenantId}`, 10, 10 * 60_000);
  if (!tenantLimit.allowed) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return rateLimitResponse(tenantLimit, 'Transaction refund');
  }

  const perTxLimit = consumeActionLimit(`tx-refund:${tenantId}:${transactionId}`, 1, 5 * 60_000);
  if (!perTxLimit.allowed) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return rateLimitResponse(perTxLimit, 'Refund for this transaction');
  }

  const serviceClient = createServiceClient();
  const { data: txRow, error: txErr } = await serviceClient
    .from('payment_events')
    .select('id, amount_cents, status')
    .eq('id', transactionId)
    .eq('tenant_id', tenantId)
    .maybeSingle();

  if (txErr || !txRow) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return NextResponse.json({ error: 'Transaction not found' }, { status: 404 });
  }

  if (txRow.status !== 'paid') {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return NextResponse.json({ error: 'Only paid transactions can be refunded.' }, { status: 409 });
  }

  const ceilingRefusal = ceilingDenial(req.headers.get(AGENT_CEILING_HEADER), txRow.amount_cents);
  if (ceilingRefusal) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return NextResponse.json({ error: ceilingRefusal.replace('Nothing was charged.', 'Nothing was refunded.') }, { status: 403 });
  }

  if (!billingSafetyEnabled()) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return NextResponse.json(
      { error: 'Stripe refunds are awaiting Billing Safety activation. No charge was refunded.', notPerformed: true },
      { status: 503 },
    );
  }

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return NextResponse.json({ error: 'Billing provider is unavailable. No charge was refunded.', notPerformed: true }, { status: 503 });
  }

  try {
    const result = await refund(serviceClient, provider(stripeKey), {
      id: rawIdemKey || crypto.randomUUID(),
      payment: transactionId,
      amount: txRow.amount_cents as number,
      reason: typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'Owner-initiated refund',
      tenant: tenantId,
      actor: session.user.id,
    });
    const responseBody = { ok: true, result };
    if (idemKey) completeIdempotencyKey(idemKey, 200, responseBody);
    return NextResponse.json(responseBody);
  } catch (e) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Refund requires review. Retry only the same request.' },
      { status: 409 },
    );
  }
}

async function onPOST(req: NextRequest) {
  return withIdempotencyHold((hold) => handlePost(req, hold));
}

export const POST = ownerRoute(onPOST);
