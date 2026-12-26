import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';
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

const TEN_MINUTES_MS = 10 * 60_000;

async function onGET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { tenantId } = await requireOwnerContext();
    const { id } = await context.params;
    const supabase = createServiceClient();

    const { data: pack, error: packErr } = await supabase
      .from('memberships')
      .select('id, kid_id, plan_name, sessions_remaining, sessions_total, expires_at, created_at')
      .eq('id', id)
      .eq('tenant_id', tenantId)
      .maybeSingle();

    if (packErr || !pack) {
      return NextResponse.json({ error: 'Session pack not found' }, { status: 404 });
    }

    const { data: bookings } = pack.kid_id
      ? await supabase
          .from('bookings')
          .select('id, scheduled_start, status, session_type, notes')
          .eq('tenant_id', tenantId)
          .eq('kid_id', pack.kid_id)
          .order('scheduled_start', { ascending: false })
          .limit(30)
      : { data: [] };

    return NextResponse.json({
      ok: true,
      pack,
      history: (bookings ?? []).map((b) => ({
        id: b.id,
        date: b.scheduled_start,
        status: b.status,
        sessionType: (b as { session_type?: string | null }).session_type ?? 'Training Session',
        notes: (b as { notes?: string | null }).notes ?? null,
      })),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to load usage history' },
      { status: 500 },
    );
  }
}

async function handlePost(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
  hold: IdempotencyHold,
) {
  let scopedIdemKey: string | null = null;
  try {
    const { tenantId, user } = await requireOwnerContext();
    const { id } = await context.params;
    const body = await req.json() as {
      action?: 'log_session' | 'extend_expiry' | 'add_sessions' | 'refund';
      days?: number;
      newExpiresAt?: string;
      sessionsToAdd?: number;
      reason?: string;
      idempotencyKey?: string;
    };

    const action = body.action;
    if (!action || !['log_session', 'extend_expiry', 'add_sessions', 'refund'].includes(action)) {
      return NextResponse.json({ error: 'Invalid pack action' }, { status: 400 });
    }

    const rawIdemKey = readIdempotencyKey(req, body);
    scopedIdemKey = rawIdemKey ? `pack-action:${tenantId}:${id}:${action}:${rawIdemKey}` : null;
    if (scopedIdemKey) {
      const claim = claimIdempotencyKey(scopedIdemKey, TEN_MINUTES_MS);
      if (claim.state === 'in_flight') {
        return NextResponse.json({ error: 'This pack action is already in progress.' }, { status: 409 });
      }
      if (claim.state === 'replay') {
        return NextResponse.json(claim.responseBody, { status: claim.responseStatus });
      }
      hold.key = scopedIdemKey;
    }

    const limit = consumeActionLimit(`pack-action:${tenantId}:${action}`, 30, TEN_MINUTES_MS);
    if (!limit.allowed) {
      if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
      return rateLimitResponse(limit, `Pack ${action.replace('_', ' ')}`);
    }

    const supabase = createServiceClient();
    const { data: pack, error: fetchErr } = await supabase
      .from('memberships')
      .select('id, kid_id, plan_name, sessions_remaining, sessions_total, expires_at, amount_cents, status')
      .eq('id', id)
      .eq('tenant_id', tenantId)
      .maybeSingle();

    if (fetchErr || !pack) {
      if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
      return NextResponse.json({ error: 'Session pack not found' }, { status: 404 });
    }

    if (action === 'log_session') {
      const currentRem = pack.sessions_remaining ?? 0;
      if (currentRem <= 0) {
        if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
        return NextResponse.json({ error: 'No sessions remaining on this pack.' }, { status: 400 });
      }
      const nextRem = Math.max(0, currentRem - 1);
      const { error: updErr } = await supabase
        .from('memberships')
        .update({ sessions_remaining: nextRem })
        .eq('id', id)
        .eq('tenant_id', tenantId);
      if (updErr) throw new Error(updErr.message);

      const payload = { ok: true, sessionsRemaining: nextRem, sessionsTotal: pack.sessions_total ?? 0 };
      if (scopedIdemKey) completeIdempotencyKey(scopedIdemKey, 200, payload, TEN_MINUTES_MS);
      return NextResponse.json(payload);
    }

    if (action === 'extend_expiry') {
      let nextExpiry: string;
      if (body.newExpiresAt && /^\d{4}-\d{2}-\d{2}/.test(body.newExpiresAt)) {
        nextExpiry = body.newExpiresAt.slice(0, 10);
      } else {
        const days = Math.max(1, Math.min(365, Math.floor(body.days ?? 30)));
        const base = pack.expires_at ? new Date(pack.expires_at) : new Date();
        const startMs = Number.isNaN(base.getTime()) || base.getTime() < Date.now() ? Date.now() : base.getTime();
        nextExpiry = new Date(startMs + days * 86_400_000).toISOString().slice(0, 10);
      }
      const { error: updErr } = await supabase
        .from('memberships')
        .update({ expires_at: nextExpiry })
        .eq('id', id)
        .eq('tenant_id', tenantId);
      if (updErr) throw new Error(updErr.message);

      const payload = { ok: true, expiresAt: nextExpiry };
      if (scopedIdemKey) completeIdempotencyKey(scopedIdemKey, 200, payload, TEN_MINUTES_MS);
      return NextResponse.json(payload);
    }

    if (action === 'add_sessions') {
      const add = Math.max(1, Math.min(52, Math.floor(body.sessionsToAdd ?? 1)));
      const nextRem = (pack.sessions_remaining ?? 0) + add;
      const nextTotal = (pack.sessions_total ?? 0) + add;
      const { error: updErr } = await supabase
        .from('memberships')
        .update({ sessions_remaining: nextRem, sessions_total: nextTotal })
        .eq('id', id)
        .eq('tenant_id', tenantId);
      if (updErr) throw new Error(updErr.message);

      const payload = { ok: true, sessionsRemaining: nextRem, sessionsTotal: nextTotal };
      if (scopedIdemKey) completeIdempotencyKey(scopedIdemKey, 200, payload, TEN_MINUTES_MS);
      return NextResponse.json(payload);
    }

    // action === 'refund'
    const { data: latestPaid } = await supabase
      .from('payment_events')
      .select('id, amount_cents, stripe_payment_intent_id')
      .eq('tenant_id', tenantId)
      .eq('membership_id', id)
      .eq('status', 'paid')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!latestPaid) {
      if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
      return NextResponse.json(
        { error: 'No settled Stripe payment found for this pack. Process manual refunds in Stripe Dashboard.' },
        { status: 400 },
      );
    }

    const ceilingRefusal = ceilingDenial(req.headers.get(AGENT_CEILING_HEADER), latestPaid.amount_cents);
    if (ceilingRefusal) {
      if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
      return NextResponse.json({ error: ceilingRefusal.replace('Nothing was charged.', 'Nothing was refunded.') }, { status: 403 });
    }

    const { billingSafetyEnabled, provider, refund } = await import('@/lib/stripe/billingSafety');
    if (!billingSafetyEnabled()) {
      if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
      return NextResponse.json(
        { error: 'Stripe refunds are awaiting Billing Safety activation. No charge was refunded.', notPerformed: true },
        { status: 503 },
      );
    }

    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeKey) {
      if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
      return NextResponse.json({ error: 'Billing provider is unavailable. No charge was refunded.', notPerformed: true }, { status: 503 });
    }

    const refundResult = await refund(supabase, provider(stripeKey), {
      id: rawIdemKey ?? crypto.randomUUID(),
      payment: latestPaid.id,
      amount: latestPaid.amount_cents,
      reason: body.reason?.trim() || `Session pack refund (${pack.plan_name})`,
      tenant: tenantId,
      actor: user.id,
    });

    const payload = { ok: true, result: refundResult };
    if (scopedIdemKey) completeIdempotencyKey(scopedIdemKey, 200, payload, TEN_MINUTES_MS);
    return NextResponse.json(payload);
  } catch (err) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Pack action failed' },
      { status: 500 },
    );
  }
}

async function onPOST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return withIdempotencyHold((hold) => handlePost(req, context, hold));
}

export const GET = ownerRoute(onGET, { ids: { id: 'membership' } });
export const POST = ownerRoute(onPOST, { ids: { id: 'membership' } });
